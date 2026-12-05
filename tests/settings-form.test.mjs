import { test } from "node:test";
import assert from "node:assert/strict";
import { SETTINGS, settingId } from "../shared/settings-schema.js";
import { filterSettings } from "../shared/settings-editor-core.js";

test("settings-form: every applied:false setting is one the form marks as not applied", () => {
  const notApplied = SETTINGS.filter((spec) => spec.applied === false).map(settingId).toSorted();
  assert.deepEqual(notApplied, [
    "editor.cursorBlink", "editor.cursorStyle", "editor.fontLigatures", "editor.formatOnPaste",
    "editor.formatOnType", "editor.minimap", "editor.renderWhitespace",
  ]);
});

test("settings-form: blocked* capability flags are hidden from the form or default off", () => {
  const blocked = SETTINGS.filter((spec) => spec.key.startsWith("blocked"));
  assert.equal(blocked.length, 15);
  for (const spec of blocked) {
    assert.ok(spec.hidden === true || spec.default === false, `${settingId(spec)}: shown in the form and on by default`);
  }
});

test("settings-form: the form list omits hidden settings", () => {
  const formSettings = SETTINGS.filter((spec) => !spec.hidden);
  const found = filterSettings("", {}, formSettings);
  assert.equal(found.length, formSettings.length);
  assert.ok(found.every((spec) => !spec.key.startsWith("blocked")));
});
