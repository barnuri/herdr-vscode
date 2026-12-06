import { test } from "node:test";
import assert from "node:assert/strict";
import { scanIsStale, SCAN_STALE_GRACE_MS, headerText, emptyTextOf, scanSettingsOf, markersOf, relativeTo, parseAudit, summaryText, syncKindOf } from "../shared/pending-web-core.js";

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
  assert.equal(headerText({ result: null, error: null, root: null }), "Scanning ~/code…");
  assert.equal(headerText({ result: null, error: "boom", root: "/r" }), "Scan failed");
  assert.equal(headerText({ result: { repos: [{}], scanned: 3 }, error: "boom", root: "/r" }), "1 of 3 repos pending");
});
