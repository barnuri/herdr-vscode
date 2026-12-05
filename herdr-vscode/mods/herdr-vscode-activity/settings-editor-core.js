// Pure logic for the Settings editor: search, grouping, modified state and value parsing over the
// schema in settings-schema.js and the parsed settings.json ({ section: { key: value } }).
import { SETTINGS, SECTION_TITLES, settingId } from "./settings-schema.js";
import { readSetting, resolveScopedSetting } from "./settings-core.js";

/** @typedef {import("./settings-schema.js").SettingSpec} SettingSpec */

export const MODIFIED_FILTER = "@modified";

// Installed font names that contain `query` (case-insensitive): names starting with it first, then
// alphabetical, at most `limit`. An empty query lists the first `limit` names.
/** @param {unknown} installed @param {unknown} query @param {number} [limit] */
export function fontSuggestions(installed, query, limit = 8) {
  const needle = String(query ?? "").trim().toLowerCase();
  const names = [...new Set(Array.isArray(installed) ? installed : [])].filter((name) => typeof name === "string" && name.toLowerCase().includes(needle));
  const rank = (/** @type {string} */ name) => (name.toLowerCase().startsWith(needle) ? 0 : 1);
  return names.toSorted((a, b) => rank(a) - rank(b) || a.localeCompare(b)).slice(0, limit);
}

/** @param {import('./settings-core.js').WorkspaceLayers|null} layers */
export function workspaceSettingContexts(layers) {
  const window = layers?.window;
  const windowLanguages = Object.keys(window?.layer?.languages ?? {});
  return [
    { label: "Workspace", context: null },
    ...windowLanguages.map((language) => ({ label: `Workspace [${language}]`, context: { path: "", language } })),
    ...(layers?.folders ?? []).flatMap(({ source, layer }) => {
      const path = source.root?.path ?? "";
      const label = source.on ? `${source.on}:${path}` : path;
      return [null, ...new Set([...windowLanguages, ...Object.keys(layer?.languages ?? {})])].map((language) => ({
        label: language ? `${label} [${language}]` : label, context: { path, on: source.on, language },
      }));
    }),
  ];
}

/** @param {unknown} user @param {import('./settings-core.js').WorkspaceLayers|null} layers
 * @param {ReturnType<typeof workspaceSettingContexts>} contexts @param {SettingSpec} spec */
export function workspaceOverrides(user, layers, contexts, spec) {
  const seen = new Set();
  return contexts.flatMap(({ label, context }) => {
    const { value, sources } = resolveScopedSetting(user, layers, context, spec.section, spec.key, spec.default);
    const key = JSON.stringify([value, sources]);
    if (sources.length === 0 || seen.has(key)) return [];
    seen.add(key);
    return [{ label, value, sources }];
  });
}

/** @param {unknown} values @param {SettingSpec} spec */
export const storedValue = (values, spec) => readSetting(values, spec.section, spec.key, undefined);

// VS Code marks a setting modified when the user file sets it, even to the default.
/** @param {unknown} values @param {SettingSpec} spec */
export const isModified = (values, spec) => storedValue(values, spec) !== undefined;

/** @param {unknown} values @param {SettingSpec} spec */
export function effectiveValue(values, spec) {
  const stored = storedValue(values, spec);
  return stored === undefined ? spec.default : stored;
}

/** @param {string} key */
const words = (key) => key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/\./g, " ");

/** @param {SettingSpec} spec */
const haystack = (spec) => [settingId(spec), words(spec.key), SECTION_TITLES[spec.section] ?? spec.section, spec.description, ...(spec.enum ?? [])]
  .join(" ").toLowerCase();

// Every word must appear in the id, the title words, the section, the description or an enum value.
// "@modified" keeps only the settings the file sets.
/**
 * @param {string} query
 * @param {unknown} values
 * @param {ReadonlyArray<SettingSpec>} [settings]
 */
export function filterSettings(query, values, settings = SETTINGS) {
  const tokens = String(query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const modifiedOnly = tokens.includes(MODIFIED_FILTER);
  const terms = tokens.filter((token) => token !== MODIFIED_FILTER);
  return settings.filter((spec) => (!modifiedOnly || isModified(values, spec)) && terms.every((term) => haystack(spec).includes(term)));
}

// Sections in schema order, each with its settings.
/** @param {ReadonlyArray<SettingSpec>} specs */
export function groupBySection(specs) {
  /** @type {Map<string, SettingSpec[]>} */
  const groups = new Map();
  for (const spec of specs) {
    groups.set(spec.section, [...(groups.get(spec.section) ?? []), spec]);
  }
  return [...groups].map(([section, list]) => ({ section, title: SECTION_TITLES[section] ?? section, specs: list }));
}

// "tabs.location" -> "Tabs Location", "showHidden" -> "Show Hidden": VS Code's setting title.
/** @param {SettingSpec} spec */
export const settingTitle = (spec) => words(spec.key).split(" ").filter(Boolean).map((word) => word[0].toUpperCase() + word.slice(1)).join(" ");

// The text a text field shows for a value.
/** @param {SettingSpec} spec @param {unknown} value */
export function formatValue(spec, value) {
  if (value === null || value === undefined) {
    return "";
  }
  if (spec.type === "array" || spec.type === "object") {
    return JSON.stringify(value);
  }
  return String(value);
}

// A text field's text -> { value } to save, or { error }. An empty field resets the setting
// ({ reset: true }) for types without a usable empty value.
/**
 * @param {SettingSpec} spec
 * @param {string} text
 * @returns {{ value?: unknown, reset?: boolean, error?: string }}
 */
export function parseValue(spec, text) {
  const trimmed = String(text ?? "").trim();
  if (spec.type === "string") {
    return { value: String(text ?? "") };
  }
  if (!trimmed) {
    return { reset: true };
  }
  if (spec.type === "number") {
    const number = Number(trimmed);
    if (!Number.isFinite(number)) {
      return { error: "Value must be a number." };
    }
    if (spec.min !== undefined && number < spec.min) {
      return { error: `Value must be greater than or equal to ${spec.min}.` };
    }
    if (spec.max !== undefined && number > spec.max) {
      return { error: `Value must be less than or equal to ${spec.max}.` };
    }
    return { value: number };
  }
  if (spec.type === "boolean") {
    return trimmed === "true" || trimmed === "false" ? { value: trimmed === "true" } : { error: "Value must be true or false." };
  }
  if (spec.type === "enum") {
    return spec.enum?.includes(trimmed) ? { value: trimmed } : { error: `Value must be one of ${spec.enum?.join(", ")}.` };
  }
  try {
    const value = JSON.parse(trimmed);
    const isArray = Array.isArray(value);
    const fits = spec.type === "array" ? isArray : value !== null && typeof value === "object" && !isArray;
    return fits ? { value } : { error: `Value must be a JSON ${spec.type}.` };
  } catch {
    return { error: `Value must be valid JSON (${spec.type}).` };
  }
}
