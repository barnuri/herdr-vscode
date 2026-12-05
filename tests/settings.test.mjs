import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSettings, readSetting, withSetting, withSettings, formatSettings, mergeSettingsText, workspaceSettingsFromFlat, layerSettings, profileSettings, exportSettings, importSettings, readWorkspaceLayers, resolveScopedSetting, workspaceSources, workspaceRequests } from "../shared/settings-core.js";
import { workspaceOverrides, workspaceSettingContexts } from "../shared/settings-editor-core.js";

test("parseSettings: empty or missing text is no settings", () => {
  assert.deepEqual(parseSettings(null), { settings: {}, error: null });
  assert.deepEqual(parseSettings("  \n"), { settings: {}, error: null });
});

test("parseSettings: reads the existing activity shape", () => {
  const text = '{"activity":{"order":["running"],"hidden":["ci"],"explorerSections":{"npm":false}}}';
  assert.deepEqual(parseSettings(text).settings.activity.hidden, ["ci"]);
});

test("parseSettings: broken JSON and non-objects report an error", () => {
  assert.ok(parseSettings("{oops").error);
  assert.ok(parseSettings("[1]").error);
  assert.deepEqual(parseSettings("[1]").settings, {});
});

test("readSetting: falls back when the section or key is missing", () => {
  const settings = { scm: { view: "tree" }, files: "bad" };
  assert.equal(readSetting(settings, "scm", "view", "flat"), "tree");
  assert.equal(readSetting(settings, "scm", "split", false), false);
  assert.equal(readSetting(settings, "files", "autoSave", "afterDelay"), "afterDelay");
  assert.equal(readSetting(undefined, "scm", "view", "flat"), "flat");
  assert.equal(readSetting({ ci: { mine: false } }, "ci", "mine", true), false);
});

test("withSetting: merges one key and keeps the other sections and keys", () => {
  const before = { activity: { order: ["a"] }, scm: { view: "flat", split: true } };
  const after = withSetting(before, "scm", "view", "tree");
  assert.deepEqual(after, { activity: { order: ["a"] }, scm: { view: "tree", split: true } });
  assert.equal(before.scm.view, "flat");
});

test("withSettings: creates a missing section and replaces a non-object one", () => {
  assert.deepEqual(withSettings({}, "ci", { mine: false, filter: "all" }), { ci: { mine: false, filter: "all" } });
  assert.deepEqual(withSettings({ ci: 3 }, "ci", { mine: true }), { ci: { mine: true } });
});

test("withSettings: undefined resets one key and removes an empty section", () => {
  assert.deepEqual(withSettings({ ci: { mine: false, filter: "all" } }, "ci", { mine: undefined }), { ci: { filter: "all" } });
  assert.deepEqual(withSettings({ ci: { mine: false }, panel: { height: 300 } }, "ci", { mine: undefined }), { panel: { height: 300 } });
});

test("formatSettings: two-space JSON with a final newline", () => {
  assert.equal(formatSettings({ a: { b: 1 } }), '{\n  "a": {\n    "b": 1\n  }\n}\n');
});

test("mergeSettingsText: merges onto the latest file text and keeps other writers' changes", () => {
  const readFirst = '{"files":{"autoSave":"afterDelay"}}';
  const changedByOtherMod = '{"files":{"autoSave":"afterDelay"},"panel":{"height":300}}';
  assert.equal(mergeSettingsText(readFirst, "files", { autoSave: "off" }).next, formatSettings({ files: { autoSave: "off" } }));
  assert.deepEqual(JSON.parse(mergeSettingsText(changedByOtherMod, "files", { autoSave: "off" }).next),
    { files: { autoSave: "off" }, panel: { height: 300 } });
  assert.deepEqual(mergeSettingsText(null, "ci", { mine: false }), { next: formatSettings({ ci: { mine: false } }), error: null });
  const broken = mergeSettingsText("{oops", "ci", { mine: false });
  assert.equal(broken.next, null);
  assert.ok(broken.error);
});

test("workspaceSettingsFromFlat: supported VS Code keys become sections", () => {
  assert.deepEqual(workspaceSettingsFromFlat({ "editor.tabSize": 2, "files.autoSave": "off", "editor.wordWrap": true, plain: 1, "x.": 1 }), {
    editor: { tabSize: 2, wordWrap: true }, files: { autoSave: "off" },
  });
  assert.deepEqual(workspaceSettingsFromFlat(null), {});
});

test("workspace settings accept only declared keys and value types", () => {
  const language = { "security.trustedFolders": ["/workspace"], "features.workspaceTrust": false, "editor.tabSize": 1 };
  const workspace = workspaceSettingsFromFlat({
    ...language,
    "[javascript]": language,
    "[javascript][typescript]": language,
    "languages.javascript": { security: { trustedFolders: ["/workspace"] } },
    "profiles.active": "workspace",
    "profiles.items": { workspace: { features: { workspaceTrust: false } } },
    "pending.auditScript": "workspace-audit",
    "pending.root": "/workspace",
    "files.formatOnSave": true,
    "ai.harness": "codex",
    "explorer.restoreWorkspace": true,
    "polling.pendingMs": 100,
    "window.autoDetectColorScheme": true,
    "web.url": "https://example.invalid",
    "settingsSync.repo": "/workspace",
    "terminal.scope": "all",
    "editor.unknown": true,
    "editor.fontSize": {},
    "editor.lineHeight": Infinity,
    "editor.wordWrap": false,
    "files.exclude": { "**/node_modules": true, nested: { features: { workspaceTrust: false } } },
  });
  assert.deepEqual(workspace, { editor: { tabSize: 1, wordWrap: false }, files: { exclude: { "**/node_modules": true } } });
});

test("workspace and language layers cannot override application settings", async () => {
  const user = {
    profiles: { active: "web", items: { web: { editor: { tabSize: 6, fontSize: 13 } } } },
    languages: { javascript: { editor: { tabSize: 4 } } },
    security: { trustedFolders: ["/user-approved"] },
  };
  const flat = {
    "security.trustedFolders": ["/workspace"], "features.workspaceTrust": false, "features.scripts": false,
    "pending.auditScript": "workspace-audit", "pending.root": "/workspace", "profiles.active": "workspace",
    "files.formatOnSave": true, "editor.tabSize": 2,
  };
  const sources = workspaceSources({ file: "/w/check.code-workspace" });
  for (const settings of [flat, { "[javascript]": flat }]) {
    const layers = await readWorkspaceLayers(sources, null, async () => JSON.stringify({ settings }));
    const get = (section, key, fallback) => resolveScopedSetting(user, layers, { path: "/w/a.js", language: "javascript" }, section, key, fallback).value;
    assert.deepEqual(get("security", "trustedFolders", []), ["/user-approved"]);
    assert.equal(get("features", "workspaceTrust", true), true);
    assert.equal(get("features", "scripts", true), true);
    assert.equal(get("pending", "auditScript", ""), "");
    assert.equal(get("pending", "root", ""), "");
    assert.equal(get("files", "formatOnSave", false), false);
    assert.equal(get("profiles", "active", ""), "web");
    assert.equal(get("editor", "fontSize", 12), 13);
  }
});

test("layerSettings: override keys win, other user keys stay", () => {
  const user = { editor: { tabSize: 4, fontSize: 13 }, scm: { view: "tree" } };
  assert.deepEqual(layerSettings(user, { editor: { tabSize: 2 } }), { editor: { tabSize: 2, fontSize: 13 }, scm: { view: "tree" } });
  assert.equal(layerSettings(user, null), user);
});

test("profiles apply scoped overrides", () => {
  const settings = {
    editor: { tabSize: 4, wordWrap: false },
    languages: { javascript: { editor: { tabSize: 2 } } },
    profiles: { active: "web", items: { web: { editor: { wordWrap: true } } } },
  };
  assert.deepEqual(profileSettings(settings, "web").editor, { tabSize: 4, wordWrap: true });
  assert.equal(resolveScopedSetting(settings, null, { path: "/one.js", language: "javascript" }, "editor", "tabSize").value, 2);
});

test("workspace settings stay scoped to window, deepest resource root and machine", async () => {
  const sources = workspaceSources({ file: "/w/test.code-workspace", roots: [{ path: "/a" }, { path: "/b" }, { path: "/b/deep" }, { path: "/a", on: "remote" }] });
  const layers = await readWorkspaceLayers(sources, null, async ({ kind, root, on }) => JSON.stringify(kind === "workspace"
    ? { settings: { "workbench.editor.tabSizing": "shrink", "workbench.editor.wrapTabs": true, "workbench.editor.enablePreview": false, "editor.tabSize": 5 } }
    : { "tabs.sizing": "fixed", "editor.tabSize": on ? 9 : root.path.length }));
  const get = (section, key, context = null) => resolveScopedSetting({}, layers, context, section, key).value;
  assert.equal(get("editor", "tabSize", { path: "/a/main.js" }), 2);
  assert.equal(get("editor", "tabSize", { path: "/a/main.js", on: "remote" }), 9);
  assert.equal(get("editor", "tabSize", { path: "/b/deep/main.js" }), 7);
  assert.equal(get("editor", "tabSize", { path: "/ab/main.js" }), 5);
  assert.equal(get("tabs", "sizing", { path: "/a/main.js", on: "remote" }), "shrink");
  assert.equal(get("tabs", "wrap"), true);
  assert.equal(get("tabs", "preview"), false);
});

test("language settings beat non-language settings, then use user, workspace, folder order", async () => {
  const user = { languages: { javascript: { editor: { tabSize: 3, wordWrap: "on" } } } };
  const sources = workspaceSources({ file: "/w/test.code-workspace", roots: [{ path: "/a" }, { path: "/b" }] });
  const layers = await readWorkspaceLayers(sources, null, async ({ kind, root }) => JSON.stringify(kind === "workspace"
    ? { settings: { "editor.wordWrap": "off", "[javascript][typescript]": { "editor.tabSize": 4, "tabs.wrap": true } } }
    : root.path === "/a" ? { "editor.tabSize": 8, "[javascript]": { "editor.tabSize": 2, "editor.wordWrap": "off" } }
      : { "editor.tabSize": 9, "editor.wordWrap": "bounded" }));
  const get = (key, path, language) => resolveScopedSetting(user, layers, { path, language }, "editor", key).value;
  assert.equal(get("tabSize", "/a/main.js", "javascript"), 2);
  assert.equal(get("tabSize", "/a/main.ts", "typescript"), 4);
  assert.equal(get("tabSize", "/a/main.tsx", "typescriptreact"), 8);
  assert.equal(get("wordWrap", "/a/main.js", "javascript"), false);
  assert.equal(get("wordWrap", "/b/main.js", "javascript"), true);
  assert.equal(get("wordWrap", "/b/main.ts", "typescript"), false);
  assert.equal(resolveScopedSetting(user, layers, null, "tabs", "wrap").value, undefined);
});

test("declared maps merge false and Settings links to each contributing JSON source", async () => {
  const user = { files: { exclude: { ignored: true, keep: true } } };
  const sources = workspaceSources({ file: "/w/test.code-workspace", roots: [{ path: "/a", on: "remote" }] });
  const layers = await readWorkspaceLayers(sources, null, async ({ kind }) => JSON.stringify(kind === "workspace"
    ? { settings: { "files.exclude": { keep: false, workspace: true } } } : { "files.exclude": { ignored: false } }));
  const overrides = workspaceOverrides(user, layers, workspaceSettingContexts(layers), { section: "files", key: "exclude", default: {} });
  assert.deepEqual(overrides.map(({ value }) => value), [
    { ignored: true, keep: false, workspace: true }, { ignored: false, keep: false, workspace: true },
  ]);
  assert.deepEqual(overrides[1].sources.map(({ path, on }) => [path, on]), [["/w/test.code-workspace", null], ["/a/.vscode/settings.json", "remote"]]);
});

test("one-folder settings reread BOM JSONC, keep last good only for the same source, and clear on deletion", async () => {
  assert.equal(parseSettings('\uFEFF{"editor":{"tabSize":2}}').settings.editor.tabSize, 2);
  const sources = workspaceSources({ dir: "/a", roots: [{ path: "/a" }] });
  const other = workspaceSources({ dir: "/a", roots: [{ path: "/a", on: "remote" }] });
  const get = (layers, section, key) => resolveScopedSetting({}, layers, { path: "/a/a.js" }, section, key).value;
  let reads = 0;
  const first = await readWorkspaceLayers(sources, null, async () => { reads++; return '\uFEFF{"editor.tabSize":2,"workbench.editor.wrapTabs":true,}'; });
  assert.equal(reads, 1);
  assert.equal(get(first, "editor", "tabSize"), 2);
  assert.equal(get(first, "tabs", "wrap"), true);
  const second = await readWorkspaceLayers(sources, first, async () => '{"editor.tabSize": 3}');
  assert.equal(get(second, "editor", "tabSize"), 3);
  for (const input of ["", "{oops", "[]", "{} /*", '{"editor.tabSize": 3,,}']) {
    const invalid = await readWorkspaceLayers(sources, second, async () => input);
    assert.ok(invalid.window.error, input);
    assert.equal(get(invalid, "editor", "tabSize"), 3);
  }
  const readError = await readWorkspaceLayers(sources, second, async () => { throw new Error("Permission denied"); });
  assert.equal(readError.window.error, "Permission denied");
  assert.equal(get(readError, "editor", "tabSize"), 3);
  assert.equal((await readWorkspaceLayers(other, second, async () => "{")).window.layer, null);
  const deleted = await readWorkspaceLayers(sources, second, async () => null);
  assert.equal(deleted.window.error, null);
  assert.equal(get(deleted, "editor", "tabSize"), undefined);
  assert.equal((await readWorkspaceLayers(sources, deleted, async () => "{")).window.layer, null);
});

test("switch and close reject late settings completions, even after reopening the same folder", async () => {
  const requests = workspaceRequests();
  const first = requests.current();
  let complete;
  const pending = new Promise((resolve) => { complete = resolve; });
  const sources = workspaceSources({ dir: "/a", roots: [{ path: "/a" }] });
  const old = readWorkspaceLayers(sources, null, () => pending);
  const switched = requests.begin();
  assert.equal(requests.isCurrent(first), false);
  assert.equal(requests.isCurrent(switched), true);
  requests.begin(); // Close.
  const reopened = requests.begin();
  complete('{"editor.tabSize": 2}');
  await old;
  assert.equal(requests.isCurrent(first), false);
  assert.equal(requests.isCurrent(switched), false);
  assert.equal(requests.isCurrent(reopened), true);
});

test("settings export and import support wrapped and plain JSON", () => {
  const settings = { files: { autoSave: "off" } };
  const exported = exportSettings(settings);
  assert.deepEqual(importSettings(JSON.stringify(exported)), { settings, error: null });
  assert.deepEqual(importSettings(JSON.stringify(settings)), { settings, error: null });
  assert.ok(importSettings("{bad").error);
  assert.ok(exportSettings([]).error);
});

test("explorer: autoReveal, confirmDelete and confirmDragAndDrop default to on", async () => {
  const { SETTINGS } = await import("../shared/settings-schema.js");
  for (const key of ["autoReveal", "confirmDelete", "confirmDragAndDrop"]) {
    const spec = SETTINGS.find((candidate) => candidate.section === "explorer" && candidate.key === key);
    assert.equal(spec?.type, "boolean", key);
    assert.equal(spec?.default, true, key);
  }
});
