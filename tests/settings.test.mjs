import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSettings, readSetting, withSetting, withSettings, formatSettings, mergeSettingsText, sectionsOfFlat, layerSettings, languageSettings, profileSettings, exportSettings, importSettings } from "../shared/settings-core.js";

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

test("sectionsOfFlat: VS Code flat keys become sections", () => {
  assert.deepEqual(sectionsOfFlat({ "editor.tabSize": 2, "files.autoSave": "off", "editor.wordWrap": true, plain: 1, "x.": 1 }), {
    editor: { tabSize: 2, wordWrap: true }, files: { autoSave: "off" },
  });
  assert.deepEqual(sectionsOfFlat(null), {});
});

test("layerSettings: workspace keys win, other user keys stay", () => {
  const user = { editor: { tabSize: 4, fontSize: 13 }, scm: { view: "tree" } };
  assert.deepEqual(layerSettings(user, { editor: { tabSize: 2 } }), { editor: { tabSize: 2, fontSize: 13 }, scm: { view: "tree" } });
  assert.equal(layerSettings(user, null), user);
});

test("languageSettings and profileSettings apply scoped overrides", () => {
  const settings = {
    editor: { tabSize: 4, wordWrap: false },
    languages: { javascript: { editor: { tabSize: 2 } } },
    profiles: { active: "web", items: { web: { editor: { wordWrap: true } } } },
  };
  assert.deepEqual(profileSettings(settings, "web").editor, { tabSize: 4, wordWrap: true });
  assert.deepEqual(languageSettings(settings, "javascript").editor, { tabSize: 2, wordWrap: false });
  assert.equal(languageSettings(settings, "rust"), settings);
});

test("settings export and import support wrapped and plain JSON", () => {
  const settings = { files: { autoSave: "off" } };
  const exported = exportSettings(settings);
  assert.deepEqual(importSettings(JSON.stringify(exported)), { settings, error: null });
  assert.deepEqual(importSettings(JSON.stringify(settings)), { settings, error: null });
  assert.ok(importSettings("{bad").error);
  assert.ok(exportSettings([]).error);
});
