import { test } from "node:test";
import assert from "node:assert/strict";
import { groupRunning, rollupStatus, sortFolders, planClose, buildTree, displayTitle, isOrchPane, filterRunningPanes, mergeRunningPanes, findShownPane, markAttachCopies, duplicateCopies, resolveAttachRow, withOriginalTitles, attachTargetOf, liveTerminalAddresses, folderInSpace } from "../shared/running-web-core.js";
import { pruneEntries } from "../shared/perf-core.js";
import { pickPrefs, DEFAULT_PREFS } from "../shared/running-web-core.js";

const spaces = [{ id: "s1", name: "work", tabs: [{ id: "t1", name: "fix" }, { id: "t2", name: "" }] }];
const pane = (overrides) => ({ pane: "p", terminal: "t9", tab: "t1", cwd: "/r/a", title: "", status: null, program: { name: "zsh" }, focused: false, branch: null, ...overrides });

test("rollupStatus picks the most urgent agent status", () => {
  assert.equal(rollupStatus(["idle", "blocked", "working"]), "blocked");
  assert.equal(rollupStatus(["idle", "done"]), "done");
  assert.equal(rollupStatus([]), null);
});

test("folderInSpace marks the folder whose rows sit in the active space", () => {
  const folder = { path: "/r/one", name: "one", rows: [{ space: "s1" }, { space: "s2" }] };
  assert.equal(folderInSpace(folder, "s1"), true);
  assert.equal(folderInSpace(folder, "s3"), false);
  assert.equal(folderInSpace(folder, null), false);
  assert.equal(folderInSpace({ path: "/r/empty", name: "empty", rows: [] }, "s1"), false);
});

test("mergeRunningPanes adds live hc terminals without duplicating pane addresses", () => {
  const panes = [pane({ pane: "p1", terminal: "host/t1" })];
  const hcTerminals = [
    { address: "t1", state: "live", cwd: "/r/a", status: "working", agent: "opencode", title: "fix h1" },
    { address: "t2", state: "live", cwd: "/r/a", status: { state: "idle", app: "opencode" }, agent: "opencode", title: "agent task" },
    { address: "t3", state: "finished", cwd: "/r/a" },
  ];
  const merged = mergeRunningPanes(panes, hcTerminals);
  assert.deepEqual(merged.map((row) => row.terminal), ["host/t1", "t2"]);
  assert.equal(merged[1].attachOnly, true);
  assert.equal(merged[1].status, "idle");
  assert.equal(merged[1].title, "agent task");
});

test("findShownPane finds the pane that shows a terminal, with or without its host prefix", () => {
  const panes = [pane({ pane: "p1", terminal: "host/t1", tab: "t1" }), pane({ pane: "p2", terminal: "t2", tab: "t2" })];
  assert.equal(findShownPane(panes, "t1").pane, "p1");
  assert.equal(findShownPane(panes, "host/t2").pane, "p2");
  assert.equal(findShownPane(panes, "t3"), null);
  assert.equal(findShownPane(undefined, "t1"), null);
});

test("markAttachCopies prefixes copies only when the original terminal is listed too", () => {
  const original = { terminal: "t1", title: "orig", labels: {} };
  const copy1 = { terminal: "t2", title: "a", labels: { attach: "t1" } };
  const copy2 = { terminal: "t3", title: "b", labels: { attach: "t1" } };
  const marked = markAttachCopies([original, copy1, copy2]);
  assert.equal(marked[0].title, "orig");
  assert.equal(marked[1].title, "↳ t1 · a");
  assert.equal(marked[2].title, "↳ t1 · b");
  assert.equal(markAttachCopies([original, copy1])[1].title, "↳ t1 · a");
  assert.equal(markAttachCopies([copy1, copy2])[0].title, "a");
  assert.equal(markAttachCopies([copy1])[0].title, "a");
  assert.equal(markAttachCopies([original])[0].title, "orig");
});

test("duplicateCopies lists copies only when their original is listed", () => {
  const rows = [
    { pane: "p0", terminal: "t1", labels: {} },
    { pane: "p1", terminal: "t2", labels: { attach: "t1" } },
    { pane: "p2", terminal: "t3", labels: { attach: "t1" } },
    { pane: "p3", terminal: "t9", labels: { attach: "t8" } },
    { pane: "p4", terminal: "t4", labels: {} },
  ];
  assert.deepEqual(duplicateCopies(rows).map((row) => row.pane), ["p1", "p2"]);
  assert.deepEqual(duplicateCopies(rows.slice(2, 4)), []);
});

test("resolveAttachRow focuses a listed copy instead of attaching again", () => {
  const original = { attachOnly: true, terminal: "t1", pane: "t1" };
  const copy = { pane: "p2", terminal: "t2", labels: { attach: "t1" } };
  assert.equal(resolveAttachRow(original, [original, copy]), copy);
  assert.equal(resolveAttachRow(original, [original]), original);
  assert.equal(resolveAttachRow(copy, [original, copy]), copy);
});

test("withOriginalTitles gives the original the copies' title, also after the copies close", () => {
  const known = new Map();
  const original = { terminal: "t1", title: "", labels: {} };
  const copy = { terminal: "t2", title: "OC | Prod tenant", labels: { attach: "t1" } };
  assert.equal(withOriginalTitles([original, copy], known)[0].title, "OC | Prod tenant");
  assert.equal(withOriginalTitles([original], known)[0].title, "OC | Prod tenant");
  assert.equal(withOriginalTitles([{ terminal: "t9", title: "", labels: {} }], known)[0].title, "");
});

test("attachTargetOf reads the terminal from an hc attach command line", () => {
  assert.equal(attachTargetOf(["/bin/zsh", "-lic", "exec", "/bin/zsh", "hc", "attach", "t1bg"]), "t1bg");
  assert.equal(attachTargetOf(["hc", "attach", "--observe", "host/t2"]), "t2");
  assert.equal(attachTargetOf(["/bin/zsh", "-l"]), null);
  assert.equal(attachTargetOf(null), null);
});

test("groupRunning groups panes by repo root, else cwd", () => {
  const folders = groupRunning({
    panes: [
      pane({ pane: "p1", cwd: "/r/a/src" }),
      pane({ pane: "p2", cwd: "/r/a", status: "working", program: { name: "Claude Code" } }),
      pane({ pane: "p3", cwd: "/tmp/x", tab: "t2" }),
    ],
    spaces,
    roots: { "/r/a/src": "/r/a", "/r/a": "/r/a" },
  });
  assert.deepEqual(folders.map((folder) => folder.path), ["/r/a", "/tmp/x"]);
  assert.equal(folders[0].agentCount, 1);
  assert.equal(folders[0].terminalCount, 1);
  assert.equal(folders[0].status, "working");
  assert.equal(folders[0].isRepo, true);
  assert.equal(folders[1].isRepo, false);
  assert.equal(folders[0].rows[0].spaceName, "work");
  assert.equal(folders[0].rows[0].tabName, "fix");
});

test("groupRunning skips mod panes and keeps opened order; sortFolders reorders", () => {
  const folders = groupRunning({
    panes: [
      pane({ pane: "m1", terminal: null, cwd: null, mod: "herdr-vscode-files" }),
      pane({ pane: "p1", cwd: "/a", status: "idle" }),
      pane({ pane: "p2", cwd: "/c", status: "blocked" }),
      pane({ pane: "p3", cwd: "/b" }),
    ],
    spaces,
  });
  assert.deepEqual(folders.map((folder) => folder.name), ["a", "c", "b"]);
  assert.deepEqual(sortFolders(folders, "status").map((folder) => folder.name), ["c", "a", "b"]);
  assert.deepEqual(sortFolders(folders, "name").map((folder) => folder.name), ["a", "b", "c"]);
  assert.deepEqual(sortFolders(folders, "opened").map((folder) => folder.name), ["a", "c", "b"]);
});

test("planClose picks panes by mode", () => {
  const folders = groupRunning({
    panes: [
      pane({ pane: "idle-shell", cwd: "/a", program: { name: "zsh", shell: true } }),
      pane({ pane: "busy", cwd: "/b", program: { name: "vim", shell: false } }),
      pane({ pane: "idle-agent", cwd: "/b", status: "idle" }),
      pane({ pane: "working", cwd: "/c", status: "working" }),
    ],
    spaces,
  });
  const ids = (mode) => planClose(folders, mode).map((row) => row.pane).sort();
  assert.deepEqual(ids("empty-folders"), ["idle-shell"]);
  assert.deepEqual(ids("idle-agents-and-empty-folders"), ["idle-agent", "idle-shell"]);
  assert.deepEqual(ids("terminals"), ["busy", "idle-shell"]);
  assert.equal(ids("all").length, 4);
  assert.throws(() => planClose(folders, "nope"));
});

test("buildTree merges single-child dirs and skips shared ancestors", () => {
  const folders = groupRunning({ panes: [pane({ pane: "1", cwd: "/u/s/x/a" }), pane({ pane: "2", cwd: "/u/s/y" })], spaces });
  const tree = buildTree(folders);
  assert.deepEqual(tree.map((node) => [node.type, node.name]), [["dir", "s"]]);
  assert.deepEqual(tree[0].children.map((node) => [node.type, node.name]), [["dir", "x"], ["folder", "y"]]);
  assert.equal(tree[0].children[0].children[0].name, "a");
});

test("displayTitle drops shell and agent-name titles", () => {
  assert.equal(displayTitle("Current Folder: ~/x", "zsh"), "");
  assert.equal(displayTitle("OC | fix login", "OpenCode"), "fix login");
  assert.equal(displayTitle("Claude Code", "Claude Code"), "");
});

test("pickPrefs keeps typed keys and fills defaults", () => {
  assert.deepEqual(pickPrefs(null), DEFAULT_PREFS);
  const prefs = pickPrefs({ sort: "name", confirmKill: "yes", collapsed: { "/a": true }, width: 19 });
  assert.equal(prefs.sort, "name");
  assert.equal(prefs.confirmKill, false);
  assert.deepEqual(prefs.collapsed, { "/a": true });
  assert.equal(prefs.width, undefined);
});

test("formatGitLine counts like the minimal-git prompt", async () => {
  const { gitCounts, formatGitLine } = await import("../shared/running-web-core.js");
  const { parseStatus } = await import("../mods/herdr-vscode-running/git-core.js");
  const clean = parseStatus("## main...origin/main\0");
  assert.equal(formatGitLine(gitCounts(clean)), "main =");
  const dirty = parseStatus(["## dev...origin/dev [ahead 2, behind 1]", "A  new.js", "?? x.txt", " M a.js", "MM b.js", " D c.js", "UU d.js", ""].join("\0"));
  assert.equal(formatGitLine(gitCounts(dirty)), "dev ↓1 ↑2 +1 ?1 ±2 -1 !1");
  assert.equal(formatGitLine({ branch: null, behind: 0, ahead: 0, added: 0, untracked: 0, modified: 0, deleted: 0, conflicts: 0 }), "detached =");
});

test("parseOrchJobs groups only live labeled children in arrays and envelopes", async () => {
  const { parseOrchJobs } = await import("../shared/running-web-core.js");
  const job = (parent) => ({ state: "live", parent, labels: { orch: "1" } });
  const terminals = [job("t5"), job("t5"), job("t6"), job(null), job(""),
    { ...job("t5"), state: "finished" }, { state: "live", parent: "t6" },
    { ...job("t7"), labels: { orch: "0" } }];
  for (const input of [terminals, { terminals }, JSON.stringify(terminals), JSON.stringify({ terminals })]) {
    assert.deepEqual([...parseOrchJobs(input)], [["t5", 2], ["t6", 1]]);
  }
  assert.deepEqual([...parseOrchJobs("{bad")], []);
});

test("formatStatusAge uses only a valid timestamp for the displayed native status", async () => {
  const { formatStatusAge } = await import("../shared/running-web-core.js");
  const now = 1_000_000_000;
  const agent = { status: "working", since: now - 2500 };
  assert.equal(formatStatusAge("working", agent, now), "2s");
  assert.equal(formatStatusAge("working", { ...agent, since: now - 60_000 }, now), "1m");
  assert.equal(formatStatusAge("working", { ...agent, since: now - 3_600_000 }, now), "1h");
  assert.equal(formatStatusAge("working", { ...agent, since: now - 86_400_000 }, now), "1d");
  assert.equal(formatStatusAge("working", undefined, now), "");
  for (const since of [null, undefined, 0, NaN, now + 1]) {
    assert.equal(formatStatusAge("working", { ...agent, since }, now), "");
  }
  assert.equal(formatStatusAge("orch", { ...agent, status: "idle" }, now), "");
});

test("orch: an idle agent with fresh orch activity or live child jobs shows as orch", async () => {
  const { parseActivity, parseOrchJobs, orchLookup } = await import("../shared/running-web-core.js");
  const now = 1_000_000_000;
  const activity = parseActivity([
    JSON.stringify({ active: true, updated_at: now / 1000 - 10, summary: "2 of 5 nodes", pane: "p1" }),
    JSON.stringify({ active: true, updated_at: now / 1000 - 500, summary: "stale", pane: "p2" }),
    JSON.stringify({ active: false, updated_at: now / 1000, pane: "p3" }),
    "not json",
  ].join("\n"), now);
  assert.deepEqual([...activity], [["p1", "2 of 5 nodes"]]);
  const jobs = parseOrchJobs(Array.from({ length: 2 }, () => ({ state: "live", parent: "t5", labels: { orch: "1" } })));
  const orchOf = orchLookup({ activity, jobs });
  const folders = groupRunning({
    panes: [
      pane({ pane: "p1", terminal: "t1", status: "idle" }),
      pane({ pane: "p4", terminal: "mac/t5", status: "done" }),
      pane({ pane: "p5", terminal: "t5", status: "working" }),
      pane({ pane: "p6", terminal: "t7", status: "idle" }),
    ],
    spaces,
    orchOf,
  });
  const rows = folders[0].rows;
  assert.deepEqual(rows.map((row) => row.status), ["orch", "orch", "working", "idle"]);
  assert.equal(rows[0].orchSummary, "2 of 5 nodes");
  assert.equal(rows[1].orchSummary, "2 orch jobs running");
  assert.equal(folders[0].status, "working");
  assert.deepEqual(planClose(folders, "idle-agents-and-empty-folders").map((row) => row.pane), ["p6"]);
});

test("pickPrefs reads cardBackgrounds", () => {
  assert.equal(pickPrefs({}).cardBackgrounds, true);
  assert.equal(pickPrefs({ cardBackgrounds: false }).cardBackgrounds, false);
});

test("filterRunningPanes hides orch markers and keeps normal panes", () => {
  const normal = pane({ pane: "normal", title: "editor" });
  const orchByLabel = pane({ pane: "label", labels: { "orch": "1" } });
  const orchByRun = pane({ pane: "run", labels: { "run": "fix-login" } });
  const orchByNode = pane({ pane: "node", labels: { "node": "a1" } });
  const orchBySpace = pane({ pane: "space", labels: { "herdr.space": "orch" } });
  const orchByName = pane({ pane: "name", title: "orch node" });

  assert.equal(isOrchPane(normal), false);
  assert.equal(isOrchPane(orchByLabel), true);
  assert.equal(isOrchPane(orchByRun), true);
  assert.equal(isOrchPane(orchByNode), true);
  assert.equal(isOrchPane(orchBySpace), true);
  assert.equal(isOrchPane(orchByName), true);
  assert.deepEqual(filterRunningPanes([normal, orchByLabel, orchByRun, orchByNode, orchBySpace, orchByName], true).map((item) => item.pane), ["normal"]);
  assert.equal(filterRunningPanes([normal, orchByLabel], false).length, 2);
  assert.equal(pickPrefs({ hideOrchTerminals: true }).hideOrchTerminals, true);
  assert.equal(pickPrefs({}).hideOrchTerminals, false);
});

test("liveTerminalAddresses joins Herdr and hc terminals, and is null until both list some", () => {
  assert.deepEqual(liveTerminalAddresses([{ address: "w1:t1" }], [{ address: "s/w1:t2" }]), ["w1:t1", "w1:t2"]);
  assert.equal(liveTerminalAddresses([], [{ address: "w1:t2" }]), null);
  assert.equal(liveTerminalAddresses([{ address: "w1:t1" }], []), null);
  // C-F13: the titles of a closed terminal leave the shared map.
  const titles = { "w1:t1": "build", "w1:t9": "gone" };
  assert.deepEqual(pruneEntries(titles, liveTerminalAddresses([{ address: "w1:t1" }], [{ address: "w1:t2" }])), { "w1:t1": "build" });
});
