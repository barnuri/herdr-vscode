import { test } from "node:test";
import assert from "node:assert/strict";
import { readWorkspaceLayers, resolveScopedSetting, workspaceSources } from "../shared/settings-core.js";
import { resolveWindowTitle, windowTitleSeparator } from "../shared/window-title-core.js";

const app = { name: "App", path: "/projects/app" };
const docs = { name: "Docs", path: "/projects/docs" };
const workspace = { name: "suite", file: "/work/suite.code-workspace", roots: [app, docs] };
const file = { root: app.path, rel: "src/main.js" };
const separator = " | ";
const fileLabels = "${dirty}${activeEditorShort}${separator}${activeEditorMedium}${separator}${activeEditorLong}${separator}${activeFolderShort}${separator}${activeFolderMedium}${separator}${activeFolderLong}";
const workspaceLabels = "${rootName}${separator}${rootNameShort}${separator}${rootPath}${separator}${folderName}${separator}${folderPath}";
const readWindowSetting = (layers, key) => resolveScopedSetting({}, layers, { path: "/projects/app/src/main.js" }, "window", key).value;

test("expands editor names, paths and the matching dirty marker", () => {
  assert.equal(resolveWindowTitle(fileLabels, { workspace, file, separator, dirtyKey: "/projects/app/src/main.js" }),
    "● main.js | App • src/main.js | /projects/app/src/main.js | src | App • src | /projects/app/src");
  assert.equal(resolveWindowTitle("${dirty}${activeEditorShort}", { workspace, file, separator, dirtyKey: "/projects/app/old.js" }), "main.js");
});

test("keeps the workspace file distinct from the folder containing the active editor", () => {
  assert.equal(resolveWindowTitle(workspaceLabels, { workspace, file, separator }),
    "suite (Workspace) | suite | /work/suite.code-workspace | App | /projects/app");
  assert.equal(resolveWindowTitle(workspaceLabels, { workspace, separator }), "suite (Workspace) | suite | /work/suite.code-workspace");
  assert.equal(resolveWindowTitle(workspaceLabels, { workspace, file: { ...file, on: "remote" }, separator }),
    "suite (Workspace) | suite | /work/suite.code-workspace");
});

test("a single-folder workspace has a folder even without an active file", () => {
  const folderWorkspace = { name: "app", dir: app.path, roots: [app] };
  assert.equal(resolveWindowTitle(workspaceLabels, { workspace: folderWorkspace, separator }),
    "app | app | /projects/app | App | /projects/app");
  assert.equal(resolveWindowTitle("${activeEditorMedium}${separator}${activeFolderMedium}", {
    workspace: folderWorkspace, file: { ...file, rel: "main.js" }, separator,
  }), "main.js");
});

test("omits unavailable and virtual resources and never gives untitled buffers a disk path", () => {
  for (const unavailable of [null, { ...file, virtual: true }, { rel: "main.js" }]) {
    assert.equal(resolveWindowTitle(fileLabels, { workspace, file: unavailable, separator, dirtyKey: "/projects/app/src/main.js" }), null);
  }
  const untitled = { root: app.path, rel: "Untitled-1", untitled: true, bufferId: "draft" };
  assert.equal(resolveWindowTitle(fileLabels, { workspace, file: untitled, separator, dirtyKey: "untitled:draft" }),
    "● Untitled-1 | Untitled-1 | Untitled-1");
});

test("only inserts separators between nonempty segments", () => {
  const template = "${separator}${activeEditorShort}${separator} ${unknown}${separator}${rootName}${separator}${separator}${appName}${separator}";
  assert.equal(resolveWindowTitle(template, { workspace, separator }), "suite (Workspace) | Herdr");
  assert.equal(resolveWindowTitle("${dirty}${appName}", { separator }), "Herdr");
  assert.equal(resolveWindowTitle("${toString}${constructor}", { separator }), null);
  assert.equal(windowTitleSeparator(undefined, "macos"), " — ");
  assert.equal(windowTitleSeparator(null, "linux"), " - ");
  assert.equal(windowTitleSeparator("", "macos"), "");
  assert.equal(resolveWindowTitle(template, { workspace, separator: "" }), "suite (Workspace)Herdr");
});

test("uses workspace title settings and requests native reset after removal or close", async () => {
  const sources = workspaceSources(workspace);
  const readLayers = (settings) => readWorkspaceLayers(sources, null, async (source) => JSON.stringify(source.kind === "workspace"
    ? { settings } : { "window.title": "Not a window setting in a multi-root folder" }));
  const resolve = (layers) => resolveWindowTitle(readWindowSetting(layers, "title"), {
    workspace: layers ? workspace : null, separator: windowTitleSeparator(readWindowSetting(layers, "titleSeparator"), "macos"),
  });
  assert.equal(resolve(await readLayers({ "window.title": "${rootNameShort}${separator}${appName}", "window.titleSeparator": " / " })), "suite / Herdr");
  assert.equal(resolve(await readLayers({})), null);
  assert.equal(resolve(null), null);
  assert.equal(resolveWindowTitle(" \n ", { separator }), null);
});
