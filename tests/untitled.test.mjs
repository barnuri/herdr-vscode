import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { nextUntitledNumber, isUntitledName, untitledDirtyKey, resolveSaveAs, matchesUntitledBuffer, untitledFile, finishSaveAs, canFinishClose } from "../shared/untitled-core.js";

const filesMod = "herdr-vscode-files";
const tabsHost = globalThis.untitledTabsHost = { tabs: [], panes: [], shared: new Map() };
const tabsHooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier !== "herdr") {
      return next(specifier, context);
    }
    const stub = `export const spaces = () => [{ id: 's1', tabs: untitledTabsHost.tabs }];
      export const panes = () => untitledTabsHost.panes;
      export const shared = (key) => untitledTabsHost.shared.get(key);
      export const run = () => {};
      export const focused = () => null;
      export const exec = () => {};
      export const home = () => '';
      export const notify = () => {};
      export const checking = () => false;
      export const readTextFile = () => {};
      export const writeTextFile = () => {};
      export const watchFolder = () => {};
      export const setShared = () => {};`;
    return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(stub)}` };
  },
});
const { isPreviewTab, viewerTab } = await import("../shared/tabs.js");
tabsHooks.deregister();

test("an unregistered or kept Untitled is not reused, but a real file named Untitled-N is", () => {
  tabsHost.tabs = [{ id: "t1", name: "Untitled-1" }, { id: "t2", name: "Untitled-2" }];
  tabsHost.panes = ["t1", "t2"].map((tab) => ({ mod: filesMod, tab, pane: `p-${tab}` }));
  const preview = { pane: "p-t2", preview: true, value: { root: "/repo", rel: "Untitled-2" } };
  tabsHost.shared.set("herdr-vscode.files.panes", { "p-t2": preview });
  assert.equal(isPreviewTab("t1", filesMod), false);
  assert.equal(viewerTab(filesMod, "s1"), "t2");
  tabsHost.shared.set("herdr-vscode.files.panes", { "p-t2": preview, "p-t1": { pane: "p-t1", preview: false, value: { untitled: true } } });
  assert.equal(viewerTab(filesMod, "s1"), "t2");
});

test("Untitled identity survives a rename and a Save As transition", () => {
  const file = untitledFile({ id: "buffer-a", name: "Untitled-1", folder: "/repo" });
  assert.equal(matchesUntitledBuffer({ ...file, rel: "saved.js", untitled: false }, "buffer-a"), true);
  assert.equal(matchesUntitledBuffer(file, "buffer-b"), false);
});

test("Save As applies transforms only to the captured editor text", () => {
  assert.deepEqual(finishSaveAs("one ", "one ", "one\r\n"), { replace: true, dirty: false });
  assert.deepEqual(finishSaveAs("one ", "one two", "one\r\n"), { replace: false, dirty: true });
  assert.deepEqual(finishSaveAs("one", "one", "one"), { replace: false, dirty: false });
});

test("dirty close requires a successful clean save or a successful discard", () => {
  assert.equal(canFinishClose("cancel", true, true), false);
  assert.equal(canFinishClose("save", false, false), false);
  assert.equal(canFinishClose("save", true, true), false);
  assert.equal(canFinishClose("save", true, false), true);
  assert.equal(canFinishClose("discard", false, true), false);
  assert.equal(canFinishClose("discard", true, true), true);
});

test("nextUntitledNumber passes the counter and every open Untitled-N", () => {
  assert.equal(nextUntitledNumber([], 0), 1);
  assert.equal(nextUntitledNumber(["main.js", "Untitled-1"], 0), 2);
  assert.equal(nextUntitledNumber(["Untitled-3", "Untitled-1"], 1), 4);
  assert.equal(nextUntitledNumber(["Untitled-1"], 7), 8);
  assert.equal(nextUntitledNumber(["Untitled-x", "My Untitled-9", null], 0), 1);
});

test("isUntitledName and the dirty key", () => {
  assert.ok(isUntitledName("Untitled-12"));
  assert.ok(!isUntitledName("Untitled-"));
  assert.ok(!isUntitledName("untitled-1"));
  assert.equal(untitledDirtyKey("Untitled-2"), "untitled:Untitled-2");
});

test("resolveSaveAs: relative to the repo, ~, absolute, dots, and errors", () => {
  assert.deepEqual(resolveSaveAs("notes.md", "/r/app", "/h"), { path: "/r/app/notes.md", dir: "/r/app", name: "notes.md" });
  assert.deepEqual(resolveSaveAs(" docs/a.txt ", "/r/app", "/h"), { path: "/r/app/docs/a.txt", dir: "/r/app/docs", name: "a.txt" });
  assert.equal(resolveSaveAs("~/x.js", "/r/app", "/h").path, "/h/x.js");
  assert.equal(resolveSaveAs("/tmp/./y/../z.txt", "/r/app", "/h").path, "/tmp/z.txt");
  assert.equal(resolveSaveAs("../other/b.js", "/r/app", "/h").path, "/r/other/b.js");
  assert.equal(resolveSaveAs("c.txt", "", "/h").path, "/h/c.txt");
  assert.deepEqual(resolveSaveAs("/a.txt", "/r", "/h"), { path: "/a.txt", dir: "/", name: "a.txt" });
  assert.ok(resolveSaveAs("  ", "/r", "/h").error);
  assert.ok(resolveSaveAs("dir/", "/r", "/h").error);
  assert.ok(resolveSaveAs("~", "/r", "/h").error);
});

test("resolveSaveAs: a path that ends in . or .. is a folder", () => {
  for (const answer of ["x/..", "sub/..", "a/.", "/tmp/..", "~/x/.."]) {
    assert.ok(resolveSaveAs(answer, "/repo", "/h").error, answer);
  }
  assert.equal(resolveSaveAs("x/../y.txt", "/repo", "/h").path, "/repo/y.txt");
});

test("isEmptyEditorTab needs the empty mod as the only, non-terminal pane", async () => {
  const { isEmptyEditorTab, closeDetail } = await import("../shared/untitled-core.js");
  const empty = { id: "p1", tab: "t1", mod: "herdr-vscode-empty" };
  assert.equal(isEmptyEditorTab("t1", [empty], "herdr-vscode-empty"), true);
  assert.equal(isEmptyEditorTab("t1", [empty, { id: "p2", tab: "t1", terminal: true }], "herdr-vscode-empty"), false);
  assert.equal(isEmptyEditorTab("t1", [{ ...empty, terminal: true }], "herdr-vscode-empty"), false);
  assert.equal(isEmptyEditorTab("t1", [{ id: "p3", tab: "t1", mod: "herdr-vscode-files" }], "herdr-vscode-empty"), false);
  assert.equal(isEmptyEditorTab("t1", [], "herdr-vscode-empty"), false);
  const detail = closeDetail({ id: "t1", name: "x" }, [empty, { id: "p2", tab: "t1", terminal: true }], "stale empty");
  assert.deepEqual(detail.terminals, ["p2"]);
  assert.equal(detail.reason, "stale empty");
});
