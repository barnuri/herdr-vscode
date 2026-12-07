// Pure logic for user and workspace settings.
import { parseJsonc } from "./jsonc.js";
import { rootFor } from "./ws-core.js";

/** @param {unknown} value @returns {value is Record<string, any>} */
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

// Imports a legacy section once, only while that section is absent from settings.json.
/**
 * @param {unknown} settings
 * @param {string} section
 * @param {unknown} legacy
 * @param {(legacy: unknown) => Record<string, unknown> | null} normalize
 */
export function importLegacySection(settings, section, legacy, normalize) {
  const base = isObject(settings) ? settings : {};
  if (Object.prototype.hasOwnProperty.call(base, section) || !isObject(legacy)) {
    return { settings: base, changed: false };
  }
  const imported = normalize(legacy);
  return isObject(imported)
    ? { settings: { ...base, [section]: imported }, changed: true }
    : { settings: base, changed: false };
}

// A missing or empty file is no settings; a broken file reports its error and is not used.
/**
 * @param {string | null | undefined} text
 * @returns {{ settings: Record<string, any>, error: string | null }}
 */
export function parseSettings(text) {
  if (!text || !text.trim()) {
    return { settings: {}, error: null };
  }
  try {
    const parsed = JSON.parse(text.replace(/^\uFEFF/, ""));
    return isObject(parsed) ? { settings: parsed, error: null } : { settings: {}, error: "settings.json is not a JSON object" };
  } catch (error) {
    return { settings: {}, error: String(/** @type {Error} */ (error)?.message ?? error) };
  }
}

/**
 * @param {unknown} settings
 * @param {string} section
 * @param {string} key
 * @param {unknown} [fallback]
 */
export function readSetting(settings, section, key, fallback) {
  const values = isObject(settings) ? settings[section] : undefined;
  if (!isObject(values) || values[key] === undefined) {
    return fallback;
  }
  return values[key];
}

/**
 * @param {unknown} settings
 * @param {string} section
 * @param {Record<string, unknown>} values
 */
export function withSettings(settings, section, values) {
  const base = isObject(settings) ? settings : {};
  const current = isObject(base[section]) ? base[section] : {};
  const next = { ...current };
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) {
      delete next[key];
    } else {
      next[key] = value;
    }
  }
  if (Object.keys(next).length === 0) {
    const { [section]: _removed, ...rest } = base;
    return rest;
  }
  return { ...base, [section]: next };
}

/**
 * @param {unknown} settings
 * @param {string} section
 * @param {string} key
 * @param {unknown} value
 */
/** @param {unknown} settings */
export const formatSettings = (settings) => `${JSON.stringify(settings, null, 2)}\n`;

// The file text with `values` merged into `section`, or { error } when the file is broken and must
// not be overwritten. Run on a fresh read before each write attempt, so a concurrent write is kept.
/**
 * @param {string | null | undefined} text
 * @param {string} section
 * @param {Record<string, unknown>} values
 * @returns {{ next: string | null, error: string | null }}
 */
export function mergeSettingsText(text, section, values) {
  const { settings, error } = parseSettings(text);
  return error ? { next: null, error } : { next: formatSettings(withSettings(settings, section, values)), error: null };
}

// Workspace files can set document and presentation preferences, not user or process settings.
/** @type {Readonly<Record<string, "boolean" | "number" | "string" | "globMap" | "colorMap">>} */
const WORKSPACE_SETTINGS = Object.freeze({
  "editor.fontFamily": "string",
  "editor.fontSize": "number",
  "editor.lineHeight": "number",
  "editor.tabSize": "number",
  "editor.insertSpaces": "boolean",
  "editor.detectIndentation": "boolean",
  "editor.wordWrap": "boolean",
  "editor.formatOnPaste": "boolean",
  "editor.formatOnType": "boolean",
  "editor.fontLigatures": "boolean",
  "editor.renderWhitespace": "string",
  "editor.cursorStyle": "string",
  "editor.cursorBlink": "boolean",
  "editor.minimap": "boolean",
  "files.autoSave": "string",
  "files.autoSaveDelay": "number",
  "files.trimTrailingWhitespace": "boolean",
  "files.insertFinalNewline": "boolean",
  "files.trimFinalNewlines": "boolean",
  "files.blame": "boolean",
  "files.exclude": "globMap",
  "explorer.showHidden": "boolean",
  "explorer.indent": "number",
  "explorer.indentGuides": "string",
  "tabs.sizing": "string",
  "tabs.wrap": "boolean",
  "tabs.preview": "boolean",
  "tabs.previewFromQuickOpen": "boolean",
  "search.caseSensitive": "boolean",
  "search.word": "boolean",
  "search.regex": "boolean",
  "search.ignoreFiles": "boolean",
  "search.exclude": "globMap",
  "find.caseSensitive": "boolean",
  "find.word": "boolean",
  "find.regex": "boolean",
  "scm.view": "string",
  "scm.diffLayout": "string",
  "scm.splitRatio": "number",
  "scm.editButton": "boolean",
  "diffEditor.ignoreTrimWhitespace": "boolean",
  "graph.allBranches": "boolean",
  "workbench.colorCustomizations": "colorMap",
  "window.title": "string",
  "window.titleSeparator": "string",
});

const RESOURCE_KEYS = new Set(["files.exclude", "files.autoSave", "files.autoSaveDelay", "files.trimTrailingWhitespace", "files.insertFinalNewline", "files.trimFinalNewlines", "files.blame", "search.exclude", "explorer.showHidden"]);
/** @param {string} id */
const languageSetting = (id) => id.startsWith("editor.") || (RESOURCE_KEYS.has(id) && id.startsWith("files.") && id !== "files.exclude" && id !== "files.blame");

const ALIASES = Object.freeze({
  "workbench.editor.tabSizing": "tabs.sizing",
  "workbench.editor.wrapTabs": "tabs.wrap",
  "workbench.editor.enablePreview": "tabs.preview",
  "workbench.editor.enablePreviewFromQuickOpen": "tabs.previewFromQuickOpen",
});

/** @param {unknown} value */
export const normalizeWordWrap = (value) => value === "on" || value === true ? true
  : value === "off" || value === false ? false : undefined;

/** @param {string} id */
const resourceSetting = (id) => id.startsWith("editor.") || RESOURCE_KEYS.has(id);

/** @param {string} id @param {unknown} value */
function workspaceValue(id, value) {
  if (!Object.hasOwn(WORKSPACE_SETTINGS, id)) {
    return undefined;
  }
  const type = WORKSPACE_SETTINGS[id];
  if (id === "editor.wordWrap") {
    return normalizeWordWrap(value);
  }
  if (type === "globMap" || type === "colorMap") {
    if (!isObject(value)) return undefined;
    return Object.fromEntries(Object.entries(value).filter(([, entry]) => type === "colorMap"
      ? typeof entry === "string"
      : typeof entry === "boolean" || (isObject(entry) && typeof entry.when === "string" && entry.when.length > 0)));
  }
  if (type === "number" && !Number.isFinite(value)) {
    return undefined;
  }
  return typeof value === type ? value : undefined;
}

/** @param {unknown} flat @returns {Record<string, Record<string, unknown>>} */
export function workspaceSettingsFromFlat(flat) {
  if (!isObject(flat)) {
    return {};
  }
  /** @type {Record<string, Record<string, unknown>>} */
  const out = {};
  for (const [name, value] of Object.entries(flat)) {
    const id = ALIASES[/** @type {keyof typeof ALIASES} */ (name)] ?? name;
    const accepted = workspaceValue(id, value);
    if (accepted === undefined) {
      continue;
    }
    const dot = id.indexOf(".");
    const section = id.slice(0, dot);
    (out[section] ??= {})[id.slice(dot + 1)] = accepted;
  }
  return out;
}

/** @param {unknown} user @param {unknown} overrides */
export function layerSettings(user, overrides) {
  const base = isObject(user) ? user : {};
  if (!isObject(overrides)) {
    return base;
  }
  /** @type {Record<string, any>} */
  const out = { ...base };
  for (const [section, values] of Object.entries(overrides)) {
    if (isObject(values)) {
      out[section] = { ...(isObject(base[section]) ? base[section] : {}), ...values };
    }
  }
  return out;
}

/** @param {unknown} settings @param {string} active @returns {Record<string, any>} */
export function profileSettings(settings, active) {
  const base = isObject(settings) ? settings : {};
  const profiles = isObject(base.profiles) ? base.profiles.items : undefined;
  const selected = isObject(profiles) && isObject(profiles[active]) ? profiles[active] : {};
  return layerSettings(base, selected);
}

/** @typedef {{path: string, on?: string|null}} Root */
/** @typedef {{path: string, on?: string|null, language?: string|null}} SettingsContext */
/** @typedef {{path: string, on: string|null, kind: "workspace"|"folder", root?: Root}} SettingsSource */
/** @typedef {{values: Record<string, any>, languages: Record<string, Record<string, any>>}} SettingsLayer */
/** @typedef {{source: SettingsSource, layer: SettingsLayer|null, error: string|null}} SettingsRead */
/** @typedef {{window: SettingsRead|null, folders: SettingsRead[]}} WorkspaceLayers */

/** @param {{root: string, rel: string, on?: string|null, untitled?: boolean}|null|undefined} file @param {string|null} [language] @returns {SettingsContext|null} */
export const fileSettingsContext = (file, language = null) => file?.rel
  ? { path: file.untitled ? "" : `${file.root.replace(/\/$/, "")}/${file.rel}`, on: file.on, language }
  : null;

/** @param {SettingsSource} source */
const sourceId = (source) => JSON.stringify([source.kind, source.on, source.path]);

/** @param {{file?: string|null, dir?: string|null, roots?: Root[]}} ws */
export function workspaceSources(ws) {
  /** @type {SettingsSource[]} */
  const folders = (ws.roots ?? []).map((root) => ({ kind: "folder", root, path: folderSettingsPath(root.path), on: root.on ?? null }));
  /** @type {SettingsSource|null} */
  const window = ws.file ? { kind: "workspace", path: ws.file, on: null }
    : ws.dir && folders.length === 1 && folders[0].root?.path === ws.dir ? folders[0] : null;
  return { window, folders };
}

/** @param {string} path */
const folderSettingsPath = (path) => `${path.replace(/\/$/, "")}/.vscode/settings.json`;

/** @param {unknown} flat @returns {SettingsLayer} */
function settingsLayer(flat) {
  if (!isObject(flat)) {
    throw new Error("Expected a JSON object for settings");
  }
  /** @type {SettingsLayer['languages']} */
  const languages = Object.create(null);
  for (const [key, value] of Object.entries(flat)) {
    if (!/^(?:\[[\w-]+\])+$/.test(key)) {
      continue;
    }
    if (!isObject(value)) {
      throw new Error(`Expected a JSON object for ${key}`);
    }
    const overrides = workspaceSettingsFromFlat(Object.fromEntries(Object.entries(value).filter(([id]) => languageSetting(id))));
    for (const [, language] of key.matchAll(/\[([^\]]+)\]/g)) {
      languages[language] = layerSettings(languages[language], overrides);
    }
  }
  return { values: workspaceSettingsFromFlat(flat), languages };
}

/**
 * @param {ReturnType<typeof workspaceSources>} sources
 * @param {WorkspaceLayers|null} previous
 * @param {(source: SettingsSource) => Promise<string|null>} read
 * @returns {Promise<WorkspaceLayers>}
 */
export async function readWorkspaceLayers(sources, previous, read) {
  const inputs = [sources.window, ...sources.folders].filter((source) => source !== null);
  const unique = new Map(inputs.map((source) => [sourceId(source), source]));
  const last = new Map([previous?.window, ...(previous?.folders ?? [])].filter((entry) => entry != null)
    .map((entry) => [sourceId(entry.source), entry.layer]));
  const results = new Map(await Promise.all([...unique].map(async ([id, source]) => {
    try {
      const text = await read(source);
      if (text === null) {
        return /** @type {const} */ ([id, { source, layer: null, error: null }]);
      }
      const json = parseJsonc(text);
      if (!isObject(json)) {
        throw new Error("Expected a JSON object");
      }
      const flat = source.kind === "folder" ? json : Object.hasOwn(json, "settings") ? json.settings : {};
      return /** @type {const} */ ([id, { source, layer: settingsLayer(flat), error: null }]);
    } catch (error) {
      return /** @type {const} */ ([id, { source, layer: last.get(id) ?? null, error: String(/** @type {Error} */ (error)?.message ?? error) }]);
    }
  })));
  return {
    window: sources.window ? results.get(sourceId(sources.window)) ?? null : null,
    folders: sources.folders.map((source) => /** @type {SettingsRead} */ (results.get(sourceId(source)))),
  };
}

// A switch or close invalidates all outstanding reads, even when reopening the same path.
export function workspaceRequests() {
  let generation = 0;
  return { begin: () => ++generation, current: () => generation, isCurrent: (/** @type {number} */ request) => generation === request };
}

/** @param {unknown} user @param {WorkspaceLayers|null} layers @param {SettingsContext|null} context
 * @param {string} section @param {string} key @param {unknown} [fallback] */
export function resolveScopedSetting(user, layers, context, section, key, fallback) {
  const id = `${section}.${key}`;
  const profile = profileSettings(user, String(readSetting(user, "profiles", "active", "")));
  const window = layers?.window ?? null;
  const folder = context && resourceSetting(id) && layers ? rootFor(context.path, layers.folders
    .filter(({ source }) => source.on === (context.on ?? null))
    .map((entry) => ({ path: entry.source.root?.path, entry })))?.entry : null;
  /** @type {SettingsSource[]} */
  const sources = [];
  const map = WORKSPACE_SETTINGS[id] === "globMap" || WORKSPACE_SETTINGS[id] === "colorMap";
  let value = readSetting(profile, section, key, fallback);
  /** @param {unknown} next @param {SettingsSource} [source] */
  const apply = (next, source) => {
    if (next === undefined) return;
    value = map && isObject(value) && isObject(next) ? { ...value, ...next } : next;
    if (source && !map) sources.length = 0;
    if (source && !sources.includes(source)) sources.push(source);
    if (!source && !map) sources.length = 0;
  };
  const applicableWindow = window?.source.kind === "folder" && context && resourceSetting(id) ? null : window;
  const entries = [applicableWindow, folder];
  for (const entry of entries) {
    if (entry?.layer) apply(workspaceValue(id, readSetting(entry.layer.values, section, key)), entry.source);
  }
  const language = context?.language;
  if (language && languageSetting(id)) {
    apply(workspaceValue(id, readSetting(profile.languages?.[language], section, key)));
    for (const entry of entries) {
      if (entry?.layer) apply(workspaceValue(id, readSetting(entry.layer.languages[language], section, key)), entry.source);
    }
  }
  return { value: id === "editor.wordWrap" ? normalizeWordWrap(value) ?? fallback : value, sources };
}

/** @param {unknown} settings @returns {{ version: 1, settings: Record<string, any> } | { error: string }} */
export function exportSettings(settings) {
  if (!isObject(settings)) {
    return { error: "settings must be a JSON object" };
  }
  return { version: 1, settings };
}

/** @param {string | null | undefined} text @returns {{ settings: Record<string, any> | null, error: string | null }} */
export function importSettings(text) {
  const parsed = parseSettings(text);
  if (parsed.error) {
    return { settings: null, error: parsed.error };
  }
  const source = parsed.settings.version === 1 && isObject(parsed.settings.settings) ? parsed.settings.settings : parsed.settings;
  if (!isObject(source)) {
    return { settings: null, error: "settings import is not a JSON object" };
  }
  return { settings: source, error: null };
}
