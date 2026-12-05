import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromeSettings, tabClass, tabSizeStyle, windowTitleFor } from "../shared/web-chrome-settings-core.js";

const read = (rel) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), "utf8");
const fallbackOnly = (_section, _key, fallback) => fallback;
const stored = (values) => (section, key, fallback) => values[`${section}.${key}`] ?? fallback;
const DEFAULTS = {
  tabsSizing: "fit",
  tabsWrap: false,
  tabsPreview: true,
  previewFromQuickOpen: false,
  quickOpenPosition: "top",
  layoutControl: true,
  windowTitle: "",
  windowTitleSeparator: " - ",
};
const WORKSPACE = { file: null, dir: "/work/app", name: "app", roots: [{ path: "/work/app", name: "app" }] };
const FILE = { root: "/work/app", rel: "src/main.js" };

test("chromeSettings uses the schema defaults when nothing is stored", () => {
  assert.deepEqual(chromeSettings(fallbackOnly), DEFAULTS);
});

test("chromeSettings picks the macOS title separator on macOS and the other one elsewhere", () => {
  assert.equal(chromeSettings(fallbackOnly, "macos").windowTitleSeparator, " — ");
  assert.equal(chromeSettings(fallbackOnly, "linux").windowTitleSeparator, " - ");
  assert.equal(chromeSettings(stored({ "window.titleSeparator": " | " }), "macos").windowTitleSeparator, " | ");
  assert.equal(chromeSettings(stored({ "window.titleSeparator": "" }), "macos").windowTitleSeparator, "");
});

test("chromeSettings reads every stored value, one per enum value", () => {
  for (const sizing of ["fit", "shrink", "fixed"]) {
    assert.equal(chromeSettings(stored({ "tabs.sizing": sizing })).tabsSizing, sizing);
  }
  for (const position of ["top", "center"]) {
    assert.equal(chromeSettings(stored({ "quickOpen.position": position })).quickOpenPosition, position);
  }
  const values = chromeSettings(stored({
    "tabs.wrap": true,
    "tabs.preview": false,
    "tabs.previewFromQuickOpen": true,
    "workbench.layoutControl": false,
    "window.title": "${activeEditorShort}",
  }));
  assert.deepEqual(values, {
    ...DEFAULTS,
    tabsWrap: true,
    tabsPreview: false,
    previewFromQuickOpen: true,
    layoutControl: false,
    windowTitle: "${activeEditorShort}",
  });
});

test("chromeSettings replaces a value outside the enum or of the wrong type with the default", () => {
  const values = chromeSettings(stored({
    "tabs.sizing": "wide",
    "tabs.wrap": "yes",
    "tabs.preview": 0,
    "quickOpen.position": "bottom",
    "workbench.layoutControl": "off",
    "window.title": 42,
  }));
  assert.deepEqual(values, DEFAULTS);
});

test("tabClass returns one sizing class, plus tabs-wrap when wrap is on", () => {
  assert.deepEqual(tabClass("fit", false), ["tabs-fit"]);
  assert.deepEqual(tabClass("shrink", false), ["tabs-shrink"]);
  assert.deepEqual(tabClass("fixed", false), ["tabs-fixed"]);
  assert.deepEqual(tabClass("fit", true), ["tabs-fit", "tabs-wrap"]);
  assert.deepEqual(tabClass("fixed", true), ["tabs-fixed", "tabs-wrap"]);
});

test("tabClass falls back to fit for an unknown sizing", () => {
  assert.deepEqual(tabClass("wide", false), ["tabs-fit"]);
});

test("tabSizeStyle gives fit no inline width, shrink a 60 px floor, and fixed 160 px", () => {
  assert.deepEqual(tabSizeStyle("fit"), {});
  assert.deepEqual(tabSizeStyle("shrink"), { flex: "0 1 auto", minWidth: "60px" });
  assert.deepEqual(tabSizeStyle("fixed"), { flex: "0 0 160px", width: "160px" });
});

test("windowTitleFor returns null for an empty template", () => {
  assert.equal(windowTitleFor(DEFAULTS, { workspace: WORKSPACE, file: FILE }), null);
});

test("windowTitleFor fills the file and workspace variables and joins them with the separator", () => {
  const settings = { ...DEFAULTS, windowTitle: "${activeEditorShort}${separator}${rootName}" };
  assert.equal(windowTitleFor(settings, { workspace: WORKSPACE, file: FILE }), "main.js - app");
});

test("windowTitleFor adds the dirty marker only for the dirty file", () => {
  const settings = { ...DEFAULTS, windowTitle: "${dirty}${activeEditorShort}${separator}${appName}" };
  assert.equal(windowTitleFor(settings, { workspace: WORKSPACE, file: FILE, dirtyKey: "/work/app/src/main.js" }), "● main.js - Herdr");
  assert.equal(windowTitleFor(settings, { workspace: WORKSPACE, file: FILE, dirtyKey: "/other" }), "main.js - Herdr");
});

test("windowTitleFor drops an empty variable and its separator", () => {
  const settings = { ...DEFAULTS, windowTitle: "${activeEditorShort}${separator}${rootName}", windowTitleSeparator: " | " };
  assert.equal(windowTitleFor(settings, { workspace: WORKSPACE, file: null }), "app");
});

test("the tab row, Quick Open and the title bar read the chrome settings", () => {
  assert.match(read("web/client/views/tabs.js"), /chromeSettings\(context\.host\.settings\.get\)/);
  assert.match(read("web/client/views/tabs.js"), /classList\.add\(\.\.\.appliedClasses\)/);
  assert.match(read("web/client/views/tabs.js"), /if \(!settings\.tabsPreview/);
  assert.match(read("web/client/views/quick-open.js"), /chrome\.previewFromQuickOpen/);
  assert.match(read("web/client/views/quick-open.js"), /quickOpenPosition/);
  assert.match(read("web/client/views/titlebar.js"), /if \(layoutControl\)/);
  assert.match(read("web/client/views/titlebar.js"), /document\.title = title/);
});
