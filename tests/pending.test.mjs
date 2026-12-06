import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { scanIsStale, SCAN_STALE_GRACE_MS, headerText, emptyTextOf, scanSettingsOf, markersOf, relativeTo, parseAudit, summaryText, syncKindOf, selectPendingRoot, pendingRootCandidates, expandHomeOnce, probeOutcomeOf, resolvePendingRoot, nextPendingBadge, NO_DEFAULT_ROOT_ERROR } from "../shared/pending-web-core.js";

const status = (overrides) => ({ branch: "master", upstream: true, behind: 0, ahead: 0, new: 0, untracked: 0, modify: 0, deleted: 0, merges: 0, ...overrides });

test("emptyTextOf claims all committed only after an audit ran and found nothing", () => {
  const idle = { busy: false, error: null, ran: false, repoCount: 0 };
  assert.equal(emptyTextOf({ ...idle }), "Not scanned yet");
  assert.equal(emptyTextOf({ ...idle, error: "Set pending.auditScript to the repo audit script." }), null);
  assert.equal(emptyTextOf({ ...idle, busy: true }), "Auditing repositories…");
  assert.equal(emptyTextOf({ ...idle, ran: true }), "Every repo is committed and pushed.");
  assert.equal(emptyTextOf({ ...idle, ran: true, repoCount: 2 }), null);
});

test("emptyTextOf says no repos were found when the audit scanned none", () => {
  const ran = { busy: false, error: null, ran: true, repoCount: 0 };
  assert.equal(emptyTextOf({ ...ran, scanned: 0, root: "/code" }), "No git repos found under /code.");
  assert.equal(emptyTextOf({ ...ran, scanned: 0 }), "No git repos found under the root folder.");
  assert.equal(emptyTextOf({ ...ran, scanned: 3, root: "/code" }), "Every repo is committed and pushed.");
});

test("scanSettingsOf falls back to the bundled script and ~/code like the app view", () => {
  const appCwd = "/work/herdr-vscode/";
  assert.deepEqual(scanSettingsOf({ script: "", root: "", home: "/home/me", appCwd }), { script: "/work/herdr-vscode/mods/herdr-vscode-pending/repo_pending_audit.py", root: "~/code" });
  assert.deepEqual(scanSettingsOf({ appCwd, home: "/home/me" }), { script: "/work/herdr-vscode/mods/herdr-vscode-pending/repo_pending_audit.py", root: "~/code" });
  assert.deepEqual(scanSettingsOf({ script: "~/audit.py", root: "/r", home: "/home/me/", appCwd }), { script: "/home/me/audit.py", root: "/r" });
  assert.equal(scanSettingsOf({ script: "/abs/audit.py", root: " ", appCwd }).script, "/abs/audit.py");
  assert.throws(() => scanSettingsOf({ script: "", home: "/home/me" }), /bundled audit script is not found/u);
});

test("markersOf prints the skill's markers in its order, never behind", () => {
  const markers = markersOf(status({ behind: 145, ahead: 8, new: 1, untracked: 27, modify: 78, deleted: 2, merges: 3 }), false);
  assert.deepEqual(markers.map((marker) => marker.text), ["↑8", "+1", "?27", "±78", "-2", "!3"]);
  assert.deepEqual(markers.map((marker) => marker.kind), ["ahead", "added", "untracked", "modified", "deleted", "conflict"]);
  assert.deepEqual(markersOf(status({}), true), [{ kind: "noUpstream", text: "no upstream" }]);
  assert.deepEqual(markersOf(null, false), []);
});

test("relativeTo strips the scan root only", () => {
  assert.equal(relativeTo("/h/code/private/x", "/h/code/"), "private/x");
  assert.equal(relativeTo("/elsewhere/x", "/h/code"), "/elsewhere/x");
});

test("parseAudit reads the --json output and reports bad output", () => {
  const out = JSON.stringify({
    root: "/h/code", scanned: 70,
    pending: [
      { repo: "/h/code/work/app", has_remote: true, status: status({ modify: 2 }), head_never_pushed: false },
      { repo: "/h/code/private/new", has_remote: false, status: status({ branch: null, untracked: 1 }), head_never_pushed: true },
      { nope: true },
    ],
  });
  const result = parseAudit(out);
  assert.equal(result.scanned, 70);
  assert.deepEqual(result.repos.map((repo) => [repo.rel, repo.branch, repo.markers.map((marker) => marker.text).join(" ")]),
    [["work/app", "master", "±2"], ["private/new", "no branch", "?1 no upstream"]]);
  assert.equal(summaryText(result), "2 of 70 repos pending");
  assert.match(parseAudit("Traceback").error, /no JSON/);
  assert.match(parseAudit("{}").error, /pending/);
});

test("syncKindOf: push or pull only when commits are the only pending work", () => {
  const base = { has_remote: true, head_never_pushed: false, status: { upstream: true, ahead: 2, behind: 0 } };
  assert.equal(syncKindOf(base), "push");
  assert.equal(syncKindOf({ ...base, status: { ...base.status, behind: 1 } }), "pull");
  assert.equal(syncKindOf({ ...base, status: { ...base.status, modify: 1 } }), null);
  assert.equal(syncKindOf({ ...base, status: { ...base.status, untracked: 3 } }), null);
  assert.equal(syncKindOf({ ...base, status: { ...base.status, ahead: 0 } }), null);
  assert.equal(syncKindOf({ ...base, has_remote: false }), null);
  assert.equal(syncKindOf({ ...base, head_never_pushed: true }), null);
  assert.equal(syncKindOf({ ...base, status: { ...base.status, upstream: false } }), null);
});

test("scanIsStale drops a scan only after the exec timeout plus the grace period", () => {
  const base = { scanning: true, startedAt: 1000, timeoutMs: 60000 };
  assert.equal(scanIsStale({ ...base, now: 1000 + 60000 + SCAN_STALE_GRACE_MS }), false);
  assert.equal(scanIsStale({ ...base, now: 1000 + 60000 + SCAN_STALE_GRACE_MS + 1 }), true);
  assert.equal(scanIsStale({ ...base, scanning: false, now: 10 ** 9 }), false);
  assert.equal(scanIsStale({ ...base, startedAt: null, now: 10 ** 9 }), false);
});

test("headerText shows Scanning only while no audit failed", () => {
  assert.equal(headerText({ result: null, error: null, root: "/r" }), "Scanning /r…");
  assert.equal(headerText({ result: null, error: null, root: null }), "Scanning…");
  assert.equal(headerText({ result: null, error: "boom", root: "/r" }), "Scan failed");
  assert.equal(headerText({ result: { repos: [{}], scanned: 3 }, error: "boom", root: "/r" }), "1 of 3 repos pending");
});

const HOME = "/home/me";

test("selectPendingRoot: the user setting beats the mod fallback beats the defaults", () => {
  const all = [`${HOME}/u`, `${HOME}/m`, `${HOME}/code`, `${HOME}/sandbox`];
  assert.deepEqual(selectPendingRoot({ userRoot: "~/u", modRoot: "~/m", home: HOME, availableDirs: all }), { ok: true, audit: true, root: `${HOME}/u`, source: "user" });
  assert.deepEqual(selectPendingRoot({ userRoot: "  ", modRoot: " ~/m ", home: HOME, availableDirs: all }), { ok: true, audit: true, root: `${HOME}/m`, source: "mod" });
  assert.equal(selectPendingRoot({ userRoot: "", modRoot: "", home: HOME, availableDirs: all }).root, `${HOME}/code`);
  assert.equal(selectPendingRoot({ home: HOME, availableDirs: [`${HOME}/sandbox`] }).root, `${HOME}/sandbox`);
  assert.equal(selectPendingRoot({ userRoot: null, modRoot: undefined, home: HOME, availableDirs: [`${HOME}/sandbox`, `${HOME}/code`] }).root, `${HOME}/code`);
});

test("selectPendingRoot never replaces an explicit missing path with a default", () => {
  const defaults = [`${HOME}/code`, `${HOME}/sandbox`];
  const user = selectPendingRoot({ userRoot: "~/gone", modRoot: "~/m", home: HOME, availableDirs: [...defaults, `${HOME}/m`] });
  assert.deepEqual([user.ok, user.audit, user.kind, user.root, user.transient], [false, false, "missing", `${HOME}/gone`, false]);
  assert.match(user.error, /pending\.root \/home\/me\/gone is not a folder.*Set pending\.root/u);
  const mod = selectPendingRoot({ userRoot: "", modRoot: "/nope/", home: HOME, availableDirs: defaults });
  assert.deepEqual([mod.ok, mod.kind, mod.source, mod.root], [false, "missing", "mod", "/nope"]);
});

test("selectPendingRoot with no default folder returns a no-default result and runs no audit", () => {
  for (const input of [{}, { userRoot: "", modRoot: " " }, { availableDirs: [] }, { availableDirs: ["/", HOME, process.cwd(), "/work/projects"] }]) {
    const result = selectPendingRoot({ home: HOME, ...input });
    assert.deepEqual([result.ok, result.audit, result.kind, result.root, result.transient, result.error], [false, false, "no-default", null, false, NO_DEFAULT_ROOT_ERROR]);
  }
  assert.match(NO_DEFAULT_ROOT_ERROR, /Set pending\.root/u);
});

test("selectPendingRoot keeps a probe error apart from a missing folder", () => {
  const result = selectPendingRoot({ userRoot: "~/r", home: HOME, availableDirs: [], probeErrors: { [`${HOME}/r`]: "timed out" } });
  assert.deepEqual([result.ok, result.kind, result.transient, result.root], [false, "probe-error", true, `${HOME}/r`]);
  assert.match(result.error, /Could not check pending\.root \/home\/me\/r: timed out/u);
});

test("selectPendingRoot rejects ~ without a home and a relative path", () => {
  assert.equal(selectPendingRoot({ userRoot: "~/r", home: "", availableDirs: ["~/r"] }).kind, "invalid");
  assert.equal(selectPendingRoot({ home: " ", availableDirs: [] }).kind, "invalid");
  const relative = selectPendingRoot({ userRoot: "repos/here", home: HOME, availableDirs: ["repos/here"] });
  assert.deepEqual([relative.ok, relative.kind, relative.root], [false, "invalid", null]);
  assert.equal(selectPendingRoot({ userRoot: "~bob/x", home: HOME, availableDirs: [] }).kind, "invalid");
  assert.equal(selectPendingRoot({ userRoot: "/abs", home: "", availableDirs: ["/abs"] }).ok, true);
});

test("expandHomeOnce expands a leading ~ once and keeps spaces", () => {
  assert.equal(expandHomeOnce("~/my repos/a b", "/Users/Jo Doe/"), "/Users/Jo Doe/my repos/a b");
  assert.equal(expandHomeOnce("~", HOME), HOME);
  assert.equal(expandHomeOnce("~/~/x", HOME), `${HOME}/~/x`);
  assert.equal(expandHomeOnce("/x/~", HOME), "/x/~");
  const result = selectPendingRoot({ userRoot: "~/my repos/", home: "/Users/Jo Doe", availableDirs: ["/Users/Jo Doe/my repos"] });
  assert.deepEqual([result.ok, result.root], [true, "/Users/Jo Doe/my repos"]);
});

test("pendingRootCandidates lists only what the host must probe", () => {
  assert.deepEqual(pendingRootCandidates({ home: HOME }), { source: "default", paths: [`${HOME}/code`, `${HOME}/sandbox`] });
  assert.deepEqual(pendingRootCandidates({ userRoot: "/a b", modRoot: "~/m", home: HOME }), { source: "user", paths: ["/a b"] });
});

test("probeOutcomeOf: exit 0 is a folder, exit 1 missing, anything else an error", () => {
  assert.deepEqual(probeOutcomeOf({ code: 0 }), { state: "dir" });
  assert.deepEqual(probeOutcomeOf({ code: 1, stderr: "" }), { state: "missing" });
  assert.deepEqual(probeOutcomeOf({ code: 2, stderr: " denied \n" }), { state: "error", message: "denied" });
  assert.deepEqual(probeOutcomeOf({ code: null }), { state: "error", message: "test -d exited without a code" });
  assert.equal(probeOutcomeOf(null).state, "error");
});

test("resolvePendingRoot probes with argv paths, at most two, and stops at the first default folder", async () => {
  const calls = [];
  const probeWith = (dirs) => async (path) => { calls.push(path); return { code: dirs.includes(path) ? 0 : 1, stderr: "" }; };
  const both = await resolvePendingRoot({ home: HOME, probe: probeWith([`${HOME}/code`, `${HOME}/sandbox`]) });
  assert.equal(both.root, `${HOME}/code`);
  assert.deepEqual(calls.splice(0), [`${HOME}/code`]);
  const second = await resolvePendingRoot({ home: HOME, probe: probeWith([`${HOME}/sandbox`]) });
  assert.equal(second.root, `${HOME}/sandbox`);
  assert.deepEqual(calls.splice(0), [`${HOME}/code`, `${HOME}/sandbox`]);
  const none = await resolvePendingRoot({ home: HOME, probe: probeWith([]) });
  assert.equal(none.kind, "no-default");
  assert.equal(calls.splice(0).length, 2);
  const spaced = await resolvePendingRoot({ userRoot: "~/my repos", modRoot: "~/m", home: HOME, probe: probeWith([`${HOME}/my repos`]) });
  assert.deepEqual([spaced.ok, spaced.root], [true, `${HOME}/my repos`]);
  assert.deepEqual(calls.splice(0), [`${HOME}/my repos`]);
  const invalid = await resolvePendingRoot({ userRoot: "rel", home: HOME, probe: probeWith([]) });
  assert.equal(invalid.kind, "invalid");
  assert.deepEqual(calls, []);
});

test("resolvePendingRoot reports a probe that fails or rejects as a probe error, not missing", async () => {
  const rejected = await resolvePendingRoot({ userRoot: "/r", home: HOME, probe: async () => { throw new Error("spawn test ENOENT"); } });
  assert.deepEqual([rejected.kind, rejected.transient, rejected.root], ["probe-error", true, "/r"]);
  assert.match(rejected.error, /spawn test ENOENT/u);
  const failed = await resolvePendingRoot({ userRoot: "/r", home: HOME, probe: async () => ({ code: null, stderr: "" }) });
  assert.equal(failed.kind, "probe-error");
  const defaults = await resolvePendingRoot({ home: HOME, probe: async (path) => path.endsWith("code") ? { code: 3, stderr: "io error" } : { code: 1, stderr: "" } });
  assert.equal(defaults.kind, "no-default");
});

test("resolvePendingRoot preserves candidate errors without probing", async () => {
  const calls = [];
  const missingHome = await resolvePendingRoot({ home: "", probe: async (path) => { calls.push(path); return { code: 1 }; } });
  assert.deepEqual([missingHome.kind, missingHome.transient, missingHome.root], ["invalid", false, null]);
  assert.match(missingHome.error, /host home folder is unknown/u);
  const relative = await resolvePendingRoot({ userRoot: "relative", home: HOME, probe: async (path) => { calls.push(path); return { code: 0 }; } });
  assert.equal(relative.kind, "invalid");
  assert.deepEqual(calls, []);
});

test("nextPendingBadge counts pending repos, resets on a changed root, keeps the same-root count on a transient error", () => {
  const same = { root: "/r", count: 3 };
  assert.deepEqual(nextPendingBadge({ last: null, root: "/r", ok: true, repoCount: 4 }), { root: "/r", count: 4, stale: false, keepResult: false });
  assert.equal(nextPendingBadge({ last: same, root: "/r", ok: true, repoCount: 0 }).count, null);
  assert.deepEqual(nextPendingBadge({ last: same, root: "/other", ok: true, repoCount: 2 }), { root: "/other", count: 2, stale: false, keepResult: false });
  assert.deepEqual(nextPendingBadge({ last: same, root: "/r", ok: false, transient: true }), { root: "/r", count: 3, stale: true, keepResult: true });
  assert.deepEqual(nextPendingBadge({ last: same, root: "/other", ok: false, transient: true }), { root: "/other", count: null, stale: false, keepResult: false });
  assert.equal(nextPendingBadge({ last: same, root: "/r", ok: false, transient: false }).count, null);
  assert.deepEqual(nextPendingBadge({ last: { root: null, count: 2 }, root: null, ok: false, transient: true }), { root: null, count: null, stale: false, keepResult: false });
  assert.equal(nextPendingBadge({ last: null, root: "/r", ok: false, transient: true }).count, null);
});

test("the native Pending view selects its root with the shared selector and keeps no ~/code default", () => {
  const main = fs.readFileSync(new URL("../mods/herdr-vscode-pending/main.js", import.meta.url), "utf8");
  assert.match(main, /resolvePendingRoot\(\{ userRoot, modRoot, home: home\(\), probe: HerdrVscodePending\.probeDir \}\)/u);
  assert.match(main, /exec\("test", \["-d", path\]/u);
  assert.match(main, /nextPendingBadge\(/u);
  assert.doesNotMatch(main, /~\/code/u);
  const mod = JSON.parse(fs.readFileSync(new URL("../mods/herdr-vscode-pending/mod.json", import.meta.url), "utf8"));
  assert.equal(mod.settings.root, "");
});
