import { test } from "node:test";
import assert from "node:assert/strict";
import { filterSettings, groupBySection, isModified, effectiveValue, parseValue, formatValue, settingTitle } from "../shared/settings-editor-core.js";
import { findSetting, SETTINGS } from "../shared/settings-schema.js";

const ids = (query, values = {}) => filterSettings(query, values).map((entry) => `${entry.section}.${entry.key}`);
const spec = (id) => /** @type {any} */ (findSetting(id));

test("filterSettings: every word must match id, title words, section or description", () => {
  assert.deepEqual(ids("auto save"), ["files.autoSave", "files.autoSaveDelay"]);
  assert.ok(ids("indent").includes("explorer.indentGuides"));
  assert.ok(ids("source control").includes("scm.view"));
  assert.deepEqual(ids("onhover"), ["explorer.indentGuides"]);
  assert.equal(ids("").length, SETTINGS.length);
});

test("filterSettings: @modified keeps the settings the file sets", () => {
  const values = { files: { blame: false }, panel: { height: 300 } };
  assert.deepEqual(filterSettings("@modified", values).map((entry) => entry.key), ["blame", "height"]);
  assert.deepEqual(filterSettings("@modified panel", values).map((entry) => entry.key), ["height"]);
});

test("isModified / effectiveValue: a set key is modified, even when it equals the default", () => {
  assert.equal(isModified({ files: { blame: false } }, spec("files.blame")), true);
  assert.equal(isModified({}, spec("files.blame")), false);
  assert.equal(effectiveValue({}, spec("scm.view")), "flat");
  assert.equal(effectiveValue({ scm: { view: "tree" } }, spec("scm.view")), "tree");
  assert.equal(effectiveValue({ terminal: { "tabs.width": 200 } }, spec("terminal.tabs.width")), 200);
});

test("groupBySection: keeps schema order and titles", () => {
  const groups = groupBySection(filterSettings("", {}));
  assert.equal(groups[0].section, "activity");
  assert.equal(groups.find((group) => group.section === "scm").title, "Source Control");
});

test("settingTitle: VS Code style words", () => {
  assert.equal(settingTitle(spec("explorer.showHidden")), "Show Hidden");
  assert.equal(settingTitle(spec("terminal.tabs.location")), "Tabs Location");
});

test("parseValue: numbers check range, empty resets, strings stay as typed", () => {
  assert.deepEqual(parseValue(spec("explorer.indent"), "20"), { value: 20 });
  assert.match(parseValue(spec("explorer.indent"), "99").error, /less than or equal to 40/);
  assert.match(parseValue(spec("explorer.indent"), "abc").error, /number/);
  assert.deepEqual(parseValue(spec("explorer.indent"), " "), { reset: true });
  assert.deepEqual(parseValue(spec("pending.root"), "~/src"), { value: "~/src" });
  assert.deepEqual(parseValue(spec("panel.view"), "ports"), { value: "ports" });
  assert.ok(parseValue(spec("panel.view"), "nope").error);
  assert.deepEqual(parseValue(spec("files.blame"), "true"), { value: true });
});

test("parseValue / formatValue: arrays and objects round-trip as JSON", () => {
  assert.deepEqual(parseValue(spec("activity.hidden"), '["ci"]'), { value: ["ci"] });
  assert.ok(parseValue(spec("activity.hidden"), '{"a":1}').error);
  assert.deepEqual(parseValue(spec("activity.explorerSections"), '{"npm":false}'), { value: { npm: false } });
  assert.ok(parseValue(spec("activity.explorerSections"), "[1").error);
  assert.equal(formatValue(spec("activity.hidden"), ["ci"]), '["ci"]');
  assert.equal(formatValue(spec("editor.fontFamily"), null), "");
});
