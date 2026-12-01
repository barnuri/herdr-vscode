import { test } from "node:test";
import assert from "node:assert/strict";
import { relativePath, folderEntry, editFolders, stringifyWorkspace, newWorkspace, rootsFromWorkspace } from "../shared/ws-core.js";
import { accessibleDiffText, conflictChoice, mergeProblemChecks } from "../shared/explorer-core.js";
import { recoverableBuffer, recoveryFile } from "../shared/buffer-recovery-core.js";
import { markdownDiffFor, markdownDiffVersions } from "../shared/markdown-diff-core.js";

test("relative paths", () => {
  assert.equal(relativePath("/w", "/w/srv"), "srv");
  assert.equal(relativePath("/w/a", "/w/b/c"), "../b/c");
  assert.equal(relativePath("/w", "/w"), ".");
  assert.deepEqual(folderEntry("/w", "/w/srv"), { path: "srv" });
  assert.deepEqual(folderEntry("/w", "/w/srv", "Server"), { path: "srv", name: "Server" });
  assert.deepEqual(folderEntry("/a/b/c/d", "/x/y"), { path: "/x/y" });
});

test("add, remove, rename, move keep everything else", () => {
  const json = { folders: [{ path: "web" }, { path: "srv", name: "S" }], settings: { a: 1 } };
  const added = editFolders(json, "/w", { type: "add", paths: ["/w/infra", "/w/web"] });
  assert.deepEqual(added.folders.map((folder) => folder.path), ["web", "srv", "infra"]);
  assert.deepEqual(added.settings, { a: 1 });
  assert.equal(json.folders.length, 2);
  const removed = editFolders(added, "/w", { type: "remove", path: "/w/web" });
  assert.deepEqual(removed.folders.map((folder) => folder.path), ["srv", "infra"]);
  const renamed = editFolders(removed, "/w", { type: "rename", path: "/w/srv", name: "srv" });
  assert.deepEqual(renamed.folders[0], { path: "srv" });
  const moved = editFolders(added, "/w", { type: "move", path: "/w/infra", to: 0 });
  assert.deepEqual(moved.folders.map((folder) => folder.path), ["infra", "web", "srv"]);
  assert.match(stringifyWorkspace(moved), /^\{\n\t"folders"/);
});

test("new workspace round-trips", () => {
  const json = newWorkspace("/w", ["/w/a", "/w/b"]);
  assert.deepEqual(rootsFromWorkspace("/w/x.code-workspace", json).map((root) => root.path), ["/w/a", "/w/b"]);
});

test("Explorer merges check and LSP problem items without changing sources", () => {
  const checks = { "/r": { items: [{ rel: "a.js", level: "error" }] } };
  const lsp = { "/r": { "a.js": [{ rel: "a.js", level: "warning" }] }, "/x": { "x.js": [{ rel: "x.js" }] } };
  const merged = mergeProblemChecks(checks, lsp);
  assert.deepEqual(merged["/r"].items.map((item) => item.level), ["error", "warning"]);
  assert.deepEqual(merged["/x"].items, [{ rel: "x.js" }]);
  assert.equal(checks["/r"].items.length, 1);
});

test("save conflicts classify clear, retry and choose states", () => {
  assert.deepEqual(conflictChoice("disk", "mine", "disk"), { kind: "clear" });
  assert.deepEqual(conflictChoice("mine", "mine", "old"), { kind: "retry" });
  assert.deepEqual(conflictChoice("other", "mine", "old"), { kind: "choose" });
});

test("markdown diffs reconstruct before and after content", () => {
  assert.equal(markdownDiffFor("docs/readme.md"), true);
  assert.equal(markdownDiffFor("docs/readme.txt"), false);
  const rows = [
    { kind: " ", text: "# Title" },
    { kind: "-", text: "Old" },
    { kind: "+", text: "New" },
    { kind: "@@", text: "@@ -4 +4 @@" },
  ];
  assert.deepEqual(markdownDiffVersions(rows), { old: "# Title\nOld", next: "# Title\nNew" });
});

test("accessible diff text labels removed and added text", () => {
  const rows = [{ kind: " ", text: "same" }, { kind: "-", text: "old" }, { kind: "+", text: "new" }, { kind: "pair", left: { text: "left" }, right: { text: "right" } }];
  assert.equal(accessibleDiffText(rows), "  same\n- old\n+ new\n- left\n+ right");
});

test("buffer recovery accepts recent dirty buffers and detects disk changes", () => {
  const record = { path: "/r/a.js", saved: "old", text: "mine", at: 1000 };
  assert.deepEqual(recoverableBuffer(record, "old", 2000), { ...record, diskChanged: false });
  assert.deepEqual(recoverableBuffer(record, "other", 2000), { ...record, diskChanged: true });
  assert.equal(recoverableBuffer(record, "old", 1000 + 8 * 24 * 60 * 60 * 1000), null);
  assert.match(recoveryFile("/r/a.js"), /a\.js/);
});
