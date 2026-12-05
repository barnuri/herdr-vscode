// The web chrome's settings: tabs, Quick Open placement, the layout controls and the window title.
// Defaults and enum values come from shared/settings-schema.js, the same list the app reads.
import { SETTINGS } from "./settings-schema.js";
import { resolveWindowTitle, windowTitleSeparator } from "./window-title-core.js";

/** @param {string} section @param {string} key */
const specOf = (section, key) => SETTINGS.find((spec) => spec.section === section && spec.key === key);

// get(section, key, fallback) reads one setting. A stored value of the wrong type (or outside the enum) is
// replaced by the schema default, so the chrome always draws a valid value.
/** @param {(section: string, key: string, fallback: unknown) => unknown} get @param {string} section @param {string} key */
function read(get, section, key) {
  const spec = specOf(section, key);
  const value = get(section, key, spec?.default);
  if (spec?.type === "enum") return spec.enum?.includes(value) ? value : spec.default;
  if (spec?.type === "boolean") return typeof value === "boolean" ? value : spec.default;
  if (spec?.type === "string") return typeof value === "string" || value === null ? value : spec.default;
  return value;
}

// Reads every chrome setting. platform is "macos" or another name; it picks the default window title separator.
/** @param {(section: string, key: string, fallback: unknown) => unknown} get @param {string|null} [platform] */
export function chromeSettings(get, platform = null) {
  const titleSeparator = read(get, "window", "titleSeparator");
  return {
    tabsSizing: /** @type {string} */ (read(get, "tabs", "sizing")),
    tabsWrap: /** @type {boolean} */ (read(get, "tabs", "wrap")),
    tabsPreview: /** @type {boolean} */ (read(get, "tabs", "preview")),
    previewFromQuickOpen: /** @type {boolean} */ (read(get, "tabs", "previewFromQuickOpen")),
    quickOpenPosition: /** @type {string} */ (read(get, "quickOpen", "position")),
    layoutControl: /** @type {boolean} */ (read(get, "workbench", "layoutControl")),
    windowTitle: /** @type {string} */ (read(get, "window", "title")),
    windowTitleSeparator: windowTitleSeparator(titleSeparator, platform),
  };
}

// The CSS classes of the editor tab row. Sizing is one of fit, shrink or fixed; wrap adds tabs-wrap.
/** @param {string} sizing @param {boolean} wrap @returns {string[]} */
export function tabClass(sizing, wrap) {
  const name = ["fit", "shrink", "fixed"].includes(sizing) ? sizing : "fit";
  return wrap ? [`tabs-${name}`, "tabs-wrap"] : [`tabs-${name}`];
}

// Inline style of one tab, so the sizing shows before any stylesheet rule exists for the classes.
// fit: the tab's own width. shrink: the tab shrinks to 60 px. fixed: every tab is 160 px.
/** @param {string} sizing @returns {Record<string, string>} */
export function tabSizeStyle(sizing) {
  if (sizing === "shrink") return { flex: "0 1 auto", minWidth: "60px" };
  if (sizing === "fixed") return { flex: "0 0 160px", width: "160px" };
  return {};
}

// The document title for the chrome settings. Empty when the window.title template is empty.
/** @param {{ windowTitle: string, windowTitleSeparator: string }} settings @param {{ workspace?: object|null, file?: object|null, dirtyKey?: string }} [context] */
export function windowTitleFor(settings, context = {}) {
  return resolveWindowTitle(settings.windowTitle, { ...context, separator: settings.windowTitleSeparator });
}
