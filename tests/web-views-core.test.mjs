import assert from "node:assert/strict";
import test from "node:test";
import { autoSaveOnBlur, autoSaveTimerDelay, createEditorGroupsVm, createFilesVm, createQuickOpenVm, createSearchVm, replacementLines, createTabsVm, createWorkspaceVm, diffTab, fileEditorText, fileViewKey, imageMimeType } from "../shared/web-views-core.js";
import { createFakeHost } from "./fake-host.mjs";

const root = { name: "repo", path: "/repo", on: null };
const seed = { shared: { "herdr-vscode.workspace": { roots: [root] } }, files: { "/repo/src/a.js": "one\ntwo", "/repo/src/b.md": "beta" } };

test("image files map to their MIME type; other files map to null (BUG-006)", () => {
  assert.equal(imageMimeType("/repo/a.png"), "image/png");
  assert.equal(imageMimeType("/repo/a.JPG"), "image/jpeg");
  assert.equal(imageMimeType("/repo/a.jpeg"), "image/jpeg");
  assert.equal(imageMimeType("/repo/a.gif"), "image/gif");
  assert.equal(imageMimeType("/repo/a.webp"), "image/webp");
  assert.equal(imageMimeType("/repo/image.svg"), "image/svg+xml");
  assert.equal(imageMimeType("/repo/a.js"), null);
  assert.equal(imageMimeType("/repo/constructor"), null);
  assert.equal(imageMimeType(""), null);
});

test("files vm opens an image without reading it as text (BUG-006)", async () => {
  const host = createFakeHost({ ...seed, files: { "/repo/image.svg": "<svg></svg>" } });
  let reads = 0;
  const read = host.fs.read;
  host.fs.read = async (...args) => {
    reads += 1;
    return read(...args);
  };
  const vm = createFilesVm(host);
  await vm.open({ root, rel: "image.svg" });
  assert.equal(reads, 0);
  assert.equal(vm.state.loading, false);
  assert.equal(vm.state.error, "");
  assert.equal(vm.state.text, "");
  assert.equal(vm.state.file.path, "/repo/image.svg");
});

test("workspace vm loads and expands folders through the host", async () => {
  const vm = createWorkspaceVm(createFakeHost(seed));
  await vm.refresh();
  assert.deepEqual(vm.state.entries.get("/repo:"), [{ name: "src", dir: true }]);
  await vm.toggle(root, "src");
  assert.deepEqual(vm.state.entries.get("/repo:src"), [{ name: "a.js", dir: false }, { name: "b.md", dir: false }]);
  assert.equal(vm.select(root, "src/a.js", false).path, "/repo/src/a.js");
});

test("files vm opens, edits, saves and reports missing files", async () => {
  const host = createFakeHost(seed);
  const vm = createFilesVm(host);
  await vm.open({ root, rel: "src/a.js" });
  assert.equal(vm.state.text, "one\ntwo");
  vm.edit("one\ntwo\nthree");
  assert.equal(vm.state.dirty, true);
  assert.equal(await vm.save(), true);
  assert.equal(host.files.get("/repo/src/a.js"), "one\ntwo\nthree");
  assert.equal(vm.state.dirty, false);
  host.files.set("/repo/src/a.js", "external");
  vm.edit("local");
  assert.equal(await vm.save(), false);
  assert.match(vm.state.error, /changed since it was read/u);
  assert.equal(vm.state.text, "local");
  assert.equal(vm.state.dirty, true);
  await vm.open({ root, rel: "missing.js" });
  assert.match(vm.state.error, /File not found/u);
});

test("file view key stays the same while typing so the textarea is not remounted", async () => {
  const host = createFakeHost(seed);
  const vm = createFilesVm(host);
  assert.equal(fileViewKey(vm.state), "empty");
  const opening = vm.open({ root, rel: "src/a.js" });
  const loadingKey = fileViewKey(vm.state);
  assert.equal(fileEditorText(vm.state), "Loading…");
  await opening;
  const readyKey = fileViewKey(vm.state);
  assert.notEqual(readyKey, loadingKey);
  for (let index = 1; index <= 20; index += 1) {
    vm.edit(`one\ntwo${"x".repeat(index)}`);
    assert.equal(fileViewKey(vm.state), readyKey);
  }
  assert.equal(fileEditorText(vm.state), `one\ntwo${"x".repeat(20)}`);
  assert.equal(await vm.save(), true);
  assert.equal(fileViewKey(vm.state), readyKey);
  assert.equal(host.files.get("/repo/src/a.js"), `one\ntwo${"x".repeat(20)}`);
  await vm.open({ root, rel: "missing.js" });
  assert.match(fileViewKey(vm.state), /blocked/u);
});

test("files vm ignores a stale read from an earlier file", async () => {
  const host = createFakeHost(seed);
  const read = host.fs.read;
  host.fs.read = async (path) => {
    if (path.endsWith("a.js")) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return read(path);
  };
  const vm = createFilesVm(host);
  const first = vm.open({ root, rel: "src/a.js" });
  await vm.open({ root, rel: "src/b.md" });
  await first;
  assert.equal(vm.state.file.rel, "src/b.md");
  assert.equal(vm.state.text, "beta");
});

test("search vm uses the server app root when no workspace is shared", async () => {
  const host = createFakeHost({ app: { cwd: "/repo" }, terminals: [{ address: "t1", name: null, cwd: "/other", status: null, live: true, agent: false }], exec: () => ({ stdout: "src/a.js:2:1:two\nsrc/b.md:1:1:beta\n" }) });
  const vm = createSearchVm(host);
  await vm.search("t");
  assert.equal(host.calls.at(0).args[2].cwd, "/repo");
  assert.equal(vm.state.results.length, 2);
  assert.deepEqual(vm.state.files.map((file) => file.rel), ["src/a.js", "src/b.md"]);
});

test("search vm reports a failed exec as an error, not as no results", async () => {
  const host = createFakeHost({ app: { cwd: "/repo" }, exec: () => ({ code: 128, stdout: "", stderr: "fatal: not a git repository" }) });
  const vm = createSearchVm(host);
  await vm.search("t");
  assert.equal(vm.state.error, "fatal: not a git repository");
  assert.equal(vm.state.busy, false);
  assert.deepEqual(vm.state.results, []);
});

test("search vm treats git grep exit 1 as no matches, without an error", async () => {
  const host = createFakeHost({ app: { cwd: "/repo" }, exec: () => ({ code: 1, stdout: "", stderr: "" }) });
  const vm = createSearchVm(host);
  await vm.search("zzz");
  assert.equal(vm.state.error, "");
  assert.deepEqual(vm.state.files, []);
});

test("search vm passes case, word, regex, include and exclude to git grep", async () => {
  const host = createFakeHost({ app: { cwd: "/repo" }, exec: () => ({ code: 1 }) });
  const vm = createSearchVm(host);
  await vm.search("a.b", { caseSensitive: true, word: true, regex: true, include: "src", exclude: "*.md" });
  const args = host.calls.at(0).args[1];
  assert.ok(!args.includes("-i"));
  assert.ok(args.includes("-w"));
  assert.ok(args.includes("-E") || args.includes("-P"));
  assert.ok(args.some((arg) => arg.startsWith(":(glob)") && arg.includes("src")));
  assert.ok(args.some((arg) => arg.startsWith(":(exclude,glob)") && arg.includes("*.md")));
  await vm.search("a.b");
  const plain = host.calls.at(1).args[1];
  assert.ok(plain.includes("-i") && plain.includes("-F") && !plain.includes("-w"));
});

const replaceSeed = {
  app: { cwd: "/repo" },
  files: { "/repo/a.txt": "foo one\nbar\nfoo two", "/repo/b.txt": "foo three", "/repo/c.txt": "Foo four" },
  exec: () => ({ stdout: "a.txt:1:1:foo one\na.txt:3:1:foo two\nb.txt:1:1:foo three\nc.txt:1:1:Foo four\n" }),
};

test("replace preview lists changed lines and writes nothing", async () => {
  const host = createFakeHost(replaceSeed);
  const vm = createSearchVm(host);
  await vm.search("foo", { caseSensitive: true });
  await vm.previewReplace("qux");
  assert.deepEqual(vm.state.preview.entries.map((entry) => [entry.rel, entry.count, entry.checked]), [["a.txt", 2, true], ["b.txt", 1, true], ["c.txt", 0, true]].filter((row) => row[1]));
  assert.deepEqual(vm.state.preview.entries[0].lines, [{ line: 1, before: "foo one", after: "qux one" }, { line: 3, before: "foo two", after: "qux two" }]);
  assert.equal(await host.fs.read("/repo/a.txt"), "foo one\nbar\nfoo two");
});

test("replace writes only the checked files", async () => {
  const host = createFakeHost(replaceSeed);
  const vm = createSearchVm(host);
  await vm.search("foo", { caseSensitive: true });
  await vm.previewReplace("qux");
  vm.toggleFile(vm.state.preview.entries[1].key, false);
  const applied = await vm.applyReplace();
  assert.deepEqual(applied.written, ["a.txt"]);
  assert.equal(applied.count, 2);
  assert.equal(await host.fs.read("/repo/a.txt"), "qux one\nbar\nqux two");
  assert.equal(await host.fs.read("/repo/b.txt"), "foo three");
  assert.equal(await host.fs.read("/repo/c.txt"), "Foo four");
  assert.equal(vm.state.preview, null);
});

test("replace honours the regex option with group templates and reports an invalid regex", async () => {
  const host = createFakeHost(replaceSeed);
  const vm = createSearchVm(host);
  await vm.search("(f)oo", { caseSensitive: true, regex: true });
  await vm.previewReplace("$1ee");
  assert.equal(vm.state.preview.entries[1].next, "fee three");
  await vm.search("(", { regex: true });
  await vm.previewReplace("x");
  assert.equal(vm.state.preview, null);
  assert.notEqual(vm.state.error, "");
});

test("replace skips a file changed on disk after the preview", async () => {
  const host = createFakeHost(replaceSeed);
  const vm = createSearchVm(host);
  await vm.search("foo", { caseSensitive: true });
  await vm.previewReplace("qux");
  await host.fs.write("/repo/b.txt", "foo changed", "foo three");
  const applied = await vm.applyReplace();
  assert.deepEqual(applied.written, ["a.txt"]);
  assert.equal(applied.failed.length, 1);
  assert.equal(await host.fs.read("/repo/b.txt"), "foo changed");
});

test("replacementLines lists changed lines, or one hunk when the line count changes", () => {
  assert.deepEqual(replacementLines("a\nb\nc", "a\nB\nc"), [{ line: 2, before: "b", after: "B" }]);
  assert.deepEqual(replacementLines("a\nb\nc", "a\nx\ny\nc"), [{ line: 2, before: "b", after: "x\ny" }]);
});

test("quick open vm loads files and ranks the query", async () => {
  const host = createFakeHost({ ...seed, exec: () => ({ stdout: "./src/a.js\n./src/b.md\n" }) });
  const vm = createQuickOpenVm(host);
  await vm.load();
  vm.search("a.js");
  assert.equal(vm.state.results[0].rel, "src/a.js");
});

test("tabs vm opens, preserves navigation, activates and closes persistent tabs", () => {
  const host = createFakeHost();
  const vm = createTabsVm(host);
  const first = vm.open({ root, rel: "src/a.js", line: 4, column: 7 });
  const second = vm.open({ root, rel: "src/b.md" });
  vm.activate(first.id);
  const reopened = vm.open({ id: first.id, root, rel: "src/a.js" });
  assert.equal(reopened.line, 4);
  assert.equal(reopened.column, 7);
  assert.equal(vm.state.active, first.id);
  vm.close(second.id);
  assert.equal(vm.state.tabs.length, 1);
  assert.deepEqual(host.shared.get("herdr-vscode.web.tabs").tabs.map((tab) => tab.rel), ["src/a.js"]);
});

test("tabs vm opens a view tab that has no root or path without throwing (G5)", () => {
  const host = createFakeHost();
  const vm = createTabsVm(host);
  const tab = vm.open({ id: "view:search", title: "Search", view: "search" });
  assert.equal(tab.id, "view:search");
  assert.equal(tab.title, "Search");
  assert.equal(vm.state.active, "view:search");
  assert.equal(vm.state.tabs.length, 1);
});

test("tabs vm keeps an unsaved buffer per tab and restores it into a new files vm", async () => {
  const host = createFakeHost(seed);
  const tabs = createTabsVm(host);
  const a = tabs.open({ root, rel: "src/a.js" });
  const b = tabs.open({ root, rel: "src/b.md" });
  let files = createFilesVm(host);
  await files.open(a, tabs.draft(a.id));
  files.edit("unsaved");
  tabs.setDraft(a.id, { text: files.state.text, savedText: files.state.savedText });
  assert.equal(tabs.isDirty(a.id), true);
  assert.equal(tabs.state.dirty[a.id], true);
  // Switch to b, then back to a with a fresh files vm (the remount).
  tabs.activate(b.id);
  files = createFilesVm(host);
  await files.open(b, tabs.draft(b.id));
  assert.equal(files.state.text, "beta");
  files = createFilesVm(host);
  await files.open(a, tabs.draft(a.id));
  assert.equal(files.state.text, "unsaved");
  assert.equal(files.state.dirty, true);
  assert.equal(await files.save(), true);
  tabs.setDraft(a.id, null);
  assert.equal(tabs.isDirty(a.id), false);
  assert.equal(host.files.get("/repo/src/a.js"), "unsaved");
});

test("tabs vm close returns the tab that is active after it (null when the last tab closes) (X-tab-1)", () => {
  const tabs = createTabsVm(createFakeHost());
  const a = tabs.open({ root, rel: "src/a.js" });
  const b = tabs.open({ root, rel: "src/b.md" });
  assert.strictEqual(tabs.close(b.id), a);
  assert.strictEqual(tabs.state.active, a.id);
  assert.strictEqual(tabs.close(a.id), null);
  assert.deepEqual(tabs.state.tabs, []);
  assert.strictEqual(tabs.state.active, null);
});

test("tabs vm drops the draft when the tab closes and ignores drafts of closed tabs", () => {
  const tabs = createTabsVm(createFakeHost(seed));
  const a = tabs.open({ root, rel: "src/a.js" });
  tabs.setDraft(a.id, { text: "x", savedText: "y" });
  assert.equal(tabs.isDirty(a.id), true);
  tabs.close(a.id);
  assert.equal(tabs.isDirty(a.id), false);
  assert.deepEqual(tabs.state.dirty, {});
  tabs.setDraft(a.id, { text: "x", savedText: "y" });
  assert.equal(tabs.isDirty(a.id), false);
  assert.equal(tabs.draft(a.id), null);
});

test("a diff open adds one diff tab per repo, path and side, and keeps file tabs", () => {
  const vm = createTabsVm(createFakeHost());
  const file = vm.open({ root, rel: "src/a.js" });
  const work = vm.open(diffTab({ repo: "/repo", path: "src/util.js", staged: false }));
  assert.equal(work.kind, "diff");
  assert.equal(work.title, "util.js (Working Tree)");
  assert.equal(work.repo, "/repo");
  assert.equal(work.rel, "src/util.js");
  assert.equal(vm.state.active, work.id);
  const index = vm.open(diffTab({ repo: "/repo", path: "src/util.js", staged: true }));
  assert.equal(index.title, "util.js (Index)");
  assert.notEqual(index.id, work.id);
  vm.open(diffTab({ repo: "/repo", path: "src/util.js" }));
  assert.deepEqual(vm.state.tabs.map((tab) => tab.id), [file.id, work.id, index.id]);
  assert.equal(vm.state.active, work.id);
});

test("web auto save writes after files.autoSaveDelay for afterDelay only (X-ed-2)", () => {
  assert.equal(autoSaveTimerDelay(undefined, 1000), 1000);
  assert.equal(autoSaveTimerDelay("afterDelay", 1000), 1000);
  assert.equal(autoSaveTimerDelay("afterDelay", 250), 250);
  assert.equal(autoSaveTimerDelay("afterDelay", undefined), 1000);
  assert.equal(autoSaveTimerDelay("afterDelay", -5), 1000);
  assert.equal(autoSaveTimerDelay("onFocusChange", 1000), null);
  assert.equal(autoSaveTimerDelay("off", 1000), null);
  assert.equal(autoSaveOnBlur("onFocusChange"), true);
  assert.equal(autoSaveOnBlur("afterDelay"), false);
  assert.equal(autoSaveOnBlur("off"), false);
});

test("tabs vm: a preview tab reuses the preview slot; edit, keepOpen or pin make it permanent (G22)", () => {
  const vm = createTabsVm(createFakeHost(seed));
  const kept = vm.open({ root, rel: "src/b.md" });
  const first = vm.open({ root, rel: "src/a.js", preview: true });
  assert.equal(first.preview, true);
  const second = vm.open({ root, rel: "src/c.js", preview: true });
  assert.deepEqual(vm.state.tabs.map((tab) => tab.rel), ["src/b.md", "src/c.js"]);
  assert.equal(vm.state.active, second.id);
  // Reopening the preview tab keeps it a preview; preview:false makes it permanent.
  vm.open({ root, rel: "src/c.js", preview: true });
  assert.equal(vm.state.tabs[1].preview, true);
  vm.open({ root, rel: "src/c.js", preview: false });
  assert.equal(vm.state.tabs[1].preview, undefined);
  // A dirty or pinned preview tab is not reused.
  const third = vm.open({ root, rel: "src/d.js", preview: true });
  vm.setDraft(third.id, { text: "x", savedText: "y" });
  assert.equal(vm.state.tabs.find((tab) => tab.id === third.id).preview, undefined);
  vm.open({ root, rel: "src/e.js", preview: true });
  vm.setPinned(vm.state.tabs.at(-1).id, true);
  vm.open({ root, rel: "src/f.js", preview: true });
  assert.deepEqual(vm.state.tabs.map((tab) => tab.rel), ["src/e.js", "src/b.md", "src/c.js", "src/d.js", "src/f.js"]);
  vm.keepOpen(vm.state.tabs.at(-1).id);
  assert.equal(vm.state.tabs.at(-1).preview, undefined);
  assert.equal(kept.preview, undefined);
});

test("tabs vm: pinned tabs lead the strip and move() reorders inside a group (G22)", () => {
  const vm = createTabsVm(createFakeHost(seed));
  const [a, b, c, d] = ["a", "b", "c", "d"].map((name) => vm.open({ root, rel: `src/${name}.js` }));
  // Reopening a tab keeps its slot.
  vm.open({ id: a.id, root, rel: "src/a.js" });
  assert.deepEqual(vm.state.tabs.map((tab) => tab.id), [a.id, b.id, c.id, d.id]);
  vm.setPinned(c.id, true);
  vm.setPinned(d.id, true);
  assert.deepEqual(vm.state.tabs.map((tab) => tab.id), [c.id, d.id, a.id, b.id]);
  assert.equal(vm.move(b.id, 0), true);
  assert.deepEqual(vm.state.tabs.map((tab) => tab.id), [c.id, d.id, b.id, a.id]);
  assert.equal(vm.move(c.id, 3), true);
  assert.deepEqual(vm.state.tabs.map((tab) => tab.id), [d.id, c.id, b.id, a.id]);
  assert.equal(vm.move(a.id, 99), false);
  vm.setPinned(d.id, false);
  assert.deepEqual(vm.state.tabs.map((tab) => tab.id), [c.id, d.id, b.id, a.id]);
  assert.equal(vm.state.tabs[1].pinned, undefined);
  assert.deepEqual(vm.state.tabs[0].pinned, true);
  assert.deepEqual(createTabsVm(createFakeHost({ shared: { "herdr-vscode.web.tabs": { tabs: vm.state.tabs, active: c.id } } })).state.tabs[0].pinned, true);
});

test("files vm opens an untitled buffer without a read, restores its draft and Saves As a new file (G26)", async () => {
  const host = createFakeHost({ ...seed, files: { "/repo/taken.txt": "x" } });
  let reads = 0;
  const read = host.fs.read;
  host.fs.read = async (...args) => {
    reads += 1;
    return read(...args);
  };
  const vm = createFilesVm(host);
  const untitled = { id: "untitled:Untitled-1", rel: "Untitled-1", title: "Untitled-1", untitled: true };
  await vm.open(untitled);
  assert.equal(reads, 0);
  assert.equal(vm.state.file.untitled, true);
  assert.equal(vm.state.file.path, "Untitled-1");
  assert.equal(vm.state.text, "");
  await vm.open(untitled, { text: "draft", savedText: "" });
  assert.equal(vm.state.text, "draft");
  assert.equal(vm.state.dirty, true);
  assert.equal(await vm.saveAs({ path: "/repo/taken.txt", dir: "/repo", name: "taken.txt" }), null);
  assert.match(vm.state.error, /already exists/);
  assert.equal(await host.fs.read("/repo/taken.txt"), "x");
  const next = await vm.saveAs({ path: "/repo/docs/new.md", dir: "/repo/docs", name: "new.md" });
  assert.deepEqual(next, { root: { name: "docs", path: "/repo/docs", on: null }, rel: "new.md", path: "/repo/docs/new.md" });
  assert.equal(await host.fs.read("/repo/docs/new.md"), "draft");
  assert.equal(vm.state.dirty, false);
  assert.equal(vm.state.error, "");
});

test("tabs vm keeps an untitled tab with its own title", () => {
  const tabs = createTabsVm(createFakeHost(seed));
  const tab = tabs.open({ id: "untitled:Untitled-1", rel: "Untitled-1", title: "Untitled-1", untitled: true, view: "files" });
  assert.equal(tab.title, "Untitled-1");
  assert.equal(tab.untitled, true);
  assert.equal(tab.path, undefined);
});

const wsText = `{
  // VS Code comments are allowed
  "folders": [{ "path": "../a" }, { "path": "../b", "name": "Bee" }],
}`;

test("workspace vm opens a .code-workspace file as the Explorer roots", async () => {
  const host = createFakeHost({ files: { "/ws/x.code-workspace": wsText, "/a/f.txt": "", "/b/g.txt": "" } });
  const vm = createWorkspaceVm(host);
  await vm.openWorkspace("/ws/x.code-workspace");
  assert.deepEqual(vm.state.roots.map((item) => [item.name, item.path]), [["a", "/a"], ["Bee", "/b"]]);
  assert.equal(host.shared.get("herdr-vscode.workspace").name, "x");
  assert.equal(host.shared.get("herdr-vscode.workspace").file, "/ws/x.code-workspace");
  await assert.rejects(vm.openWorkspace("/ws/missing.code-workspace"), /not found/);
  await assert.rejects(vm.openWorkspace("/ws/a.json"), /not a \.code-workspace/);
  await assert.rejects(vm.openWorkspace("x.code-workspace"), /absolute/);
});

test("workspace vm adds a folder to the open workspace file and keeps the other entries", async () => {
  const host = createFakeHost({ files: { "/ws/x.code-workspace": wsText, "/a/f.txt": "", "/b/g.txt": "", "/c/h.txt": "" } });
  const vm = createWorkspaceVm(host);
  await vm.openWorkspace("/ws/x.code-workspace");
  await vm.addFolder("/c/");
  const saved = JSON.parse(await host.fs.read("/ws/x.code-workspace"));
  assert.deepEqual(saved.folders, [{ path: "../a" }, { path: "../b", name: "Bee" }, { path: "../c" }]);
  assert.deepEqual(vm.state.roots.map((item) => item.path), ["/a", "/b", "/c"]);
  await assert.rejects(vm.addFolder("/c"), /already in the workspace/);
  await assert.rejects(vm.addFolder("/nope"), /not a folder/);
});

test("workspace vm adds folders to an untitled workspace, then saves it as a file", async () => {
  const host = createFakeHost({ shared: { "herdr-vscode.workspace": { roots: [root] } }, files: { "/repo/a.txt": "", "/other/b.txt": "" } });
  const vm = createWorkspaceVm(host);
  await vm.addFolder("/other");
  assert.deepEqual(vm.state.roots.map((item) => item.path), ["/repo", "/other"]);
  assert.equal(host.shared.get("herdr-vscode.workspace").file, null);
  const saved = await vm.saveWorkspaceAs("/repo/my.code-workspace");
  assert.equal(saved.exists, false);
  assert.deepEqual(JSON.parse(await host.fs.read("/repo/my.code-workspace")), { folders: [{ path: "." }, { path: "../other" }], settings: {} });
  assert.equal(host.shared.get("herdr-vscode.workspace").file, "/repo/my.code-workspace");
  assert.equal(host.shared.get("herdr-vscode.workspace").name, "my");
  const again = await vm.saveWorkspaceAs("/repo/my.code-workspace");
  assert.equal(again.exists, true);
  assert.equal((await vm.saveWorkspaceAs("/repo/my.code-workspace", { overwrite: true })).exists, false);
  await assert.rejects(vm.saveWorkspaceAs("/repo/my.json"), /not a \.code-workspace/);
});

const groupFiles = ["src/a.js", "src/b.md", "src/c.js"].map((rel) => ({ root, rel }));

test("editor groups start as one group on the saved tabs (G23)", () => {
  const host = createFakeHost({ shared: { "herdr-vscode.web.tabs": { tabs: [{ id: "/repo:src/a.js", rel: "src/a.js", title: "a.js" }], active: "/repo:src/a.js" } } });
  const groups = createEditorGroupsVm(host);
  assert.equal(groups.state.count, 1);
  assert.equal(groups.visible().length, 1);
  assert.deepEqual(groups.groups[0].state.tabs.map((tab) => tab.rel), ["src/a.js"]);
});

test("split moves the active tab to a new focused right group with its own tabs and active tab (G23)", () => {
  const groups = createEditorGroupsVm(createFakeHost());
  groups.open(groupFiles[0]);
  groups.open(groupFiles[1]);
  assert.equal(groups.split(), true);
  assert.equal(groups.split(), false);
  assert.equal(groups.state.count, 2);
  assert.equal(groups.state.focused, 1);
  assert.deepEqual(groups.groups[0].state.tabs.map((tab) => tab.rel), ["src/a.js"]);
  assert.deepEqual(groups.groups[1].state.tabs.map((tab) => tab.rel), ["src/b.md"]);
  assert.equal(groups.groups[0].state.active, "/repo:src/a.js");
  assert.equal(groups.groups[1].state.active, "/repo:src/b.md");
});

test("a new file opens in the focused group and the other group keeps its active tab (G23)", () => {
  const groups = createEditorGroupsVm(createFakeHost());
  groups.open(groupFiles[0]);
  groups.open(groupFiles[1]);
  groups.split();
  groups.focus(0);
  groups.open(groupFiles[2]);
  assert.deepEqual(groups.groups[0].state.tabs.map((tab) => tab.rel), ["src/a.js", "src/c.js"]);
  assert.equal(groups.groups[1].state.active, "/repo:src/b.md");
  assert.equal(groups.state.focused, 0);
});

test("opening a file that another group holds focuses that group and adds no second tab (G23)", () => {
  const groups = createEditorGroupsVm(createFakeHost());
  groups.open(groupFiles[0]);
  groups.open(groupFiles[1]);
  groups.split();
  groups.focus(0);
  groups.open(groupFiles[1]);
  assert.equal(groups.state.focused, 1);
  assert.equal(groups.groups[0].state.tabs.length, 1);
  assert.equal(groups.groups[1].state.tabs.length, 1);
});

test("moving a tab to the other group keeps its unsaved buffer (G23)", () => {
  const groups = createEditorGroupsVm(createFakeHost());
  const a = groups.open(groupFiles[0]);
  groups.open(groupFiles[2]);
  groups.open(groupFiles[1]);
  groups.split();
  groups.groups[0].setDraft(a.id, { text: "edited", savedText: "one" });
  assert.equal(groups.moveToGroup(a.id, 1), true);
  assert.deepEqual(groups.groups[1].state.tabs.map((tab) => tab.rel), ["src/b.md", "src/a.js"]);
  assert.deepEqual(groups.groups[1].draft(a.id), { text: "edited", savedText: "one" });
  assert.equal(groups.groups[1].isDirty(a.id), true);
  assert.equal(groups.groups[0].isDirty(a.id), false);
  assert.equal(groups.state.focused, 1);
});

test("closing the last tab of a group closes the group (G23)", () => {
  const groups = createEditorGroupsVm(createFakeHost());
  groups.open(groupFiles[0]);
  const b = groups.open(groupFiles[1]);
  groups.split();
  assert.equal(groups.closeTab(b.id), true);
  assert.equal(groups.state.count, 1);
  assert.equal(groups.state.focused, 0);
  assert.deepEqual(groups.groups[0].state.tabs.map((tab) => tab.rel), ["src/a.js"]);
  assert.equal(groups.closeTab("missing"), false);
});

test("closing the last tab of the left group moves the right tabs into the single group (G23)", () => {
  const groups = createEditorGroupsVm(createFakeHost());
  const a = groups.open(groupFiles[0]);
  groups.open(groupFiles[1]);
  groups.split();
  groups.closeTab(a.id);
  assert.equal(groups.state.count, 1);
  assert.deepEqual(groups.groups[0].state.tabs.map((tab) => tab.rel), ["src/b.md"]);
  assert.equal(groups.groups[1].state.tabs.length, 0);
});

test("unsplit merges the right group into the left group (G23)", () => {
  const groups = createEditorGroupsVm(createFakeHost());
  groups.open(groupFiles[0]);
  groups.open(groupFiles[1]);
  groups.split();
  assert.equal(groups.unsplit(), true);
  assert.equal(groups.unsplit(), false);
  assert.deepEqual(groups.groups[0].state.tabs.map((tab) => tab.rel), ["src/a.js", "src/b.md"]);
});

test("the group layout and focus persist across a reload (G23)", () => {
  const host = createFakeHost();
  const groups = createEditorGroupsVm(host);
  groups.open(groupFiles[0]);
  groups.open(groupFiles[1]);
  groups.split();
  groups.focus(0);
  const reloaded = createEditorGroupsVm(host);
  assert.equal(reloaded.state.count, 2);
  assert.equal(reloaded.state.focused, 0);
  assert.deepEqual(reloaded.groups[1].state.tabs.map((tab) => tab.rel), ["src/b.md"]);
  assert.equal(reloaded.focus(5), false);
});

test("split on a group with one tab keeps the tab and opens an empty focused group (G23)", () => {
  const groups = createEditorGroupsVm(createFakeHost());
  groups.open(groupFiles[0]);
  assert.equal(groups.split(), true);
  assert.deepEqual(groups.groups[0].state.tabs.map((tab) => tab.rel), ["src/a.js"]);
  assert.equal(groups.groups[1].state.tabs.length, 0);
  assert.equal(groups.state.focused, 1);
  groups.open(groupFiles[1]);
  assert.deepEqual(groups.groups[1].state.tabs.map((tab) => tab.rel), ["src/b.md"]);
  assert.equal(groups.groups[0].state.active, "/repo:src/a.js");
});
