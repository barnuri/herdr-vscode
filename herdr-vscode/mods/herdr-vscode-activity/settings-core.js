// Pure logic for ~/.config/herdr-vscode/settings.json: { <section>: { <key>: value } }.

/** @param {unknown} value @returns {value is Record<string, any>} */
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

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
    const parsed = JSON.parse(text);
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
export const withSetting = (settings, section, key, value) => withSettings(settings, section, { [key]: value });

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
// Workspace language blocks are not supported. Only user settings supply language overrides.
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
  "search.caseSensitive": "boolean",
  "search.word": "boolean",
  "search.regex": "boolean",
  "search.ignoreFiles": "boolean",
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
});

/** @param {string} id @param {unknown} value */
function workspaceValue(id, value) {
  if (!Object.hasOwn(WORKSPACE_SETTINGS, id)) {
    return undefined;
  }
  const type = WORKSPACE_SETTINGS[id];
  if (type === "globMap" || type === "colorMap") {
    const entryType = type === "globMap" ? "boolean" : "string";
    return isObject(value) ? Object.fromEntries(Object.entries(value).filter(([, entry]) => typeof entry === entryType)) : undefined;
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
    const accepted = workspaceValue(name, value);
    if (accepted === undefined) {
      continue;
    }
    const dot = name.indexOf(".");
    const section = name.slice(0, dot);
    (out[section] ??= {})[name.slice(dot + 1)] = accepted;
  }
  return out;
}

/** @param {unknown} workspace @returns {Record<string, Record<string, unknown>>} */
export function filterWorkspaceSettings(workspace) {
  if (!isObject(workspace)) {
    return {};
  }
  const flat = Object.fromEntries(Object.entries(workspace).flatMap(([section, values]) =>
    isObject(values) ? Object.entries(values).map(([key, value]) => [`${section}.${key}`, value]) : []));
  return workspaceSettingsFromFlat(flat);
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

/** @param {unknown} settings @param {string | null | undefined} language @returns {Record<string, any>} */
export function languageSettings(settings, language) {
  const base = isObject(settings) ? settings : {};
  if (!language) {
    return base;
  }
  const overrides = isObject(base.languages) && isObject(base.languages[language]) ? base.languages[language] : null;
  return isObject(overrides) ? layerSettings(base, overrides) : base;
}

/** @param {unknown} settings @param {string} active @returns {Record<string, any>} */
export function profileSettings(settings, active) {
  const base = isObject(settings) ? settings : {};
  const profiles = isObject(base.profiles) ? base.profiles.items : undefined;
  const selected = isObject(profiles) && isObject(profiles[active]) ? profiles[active] : {};
  return layerSettings(base, selected);
}

/**
 * @param {unknown} user @param {unknown} workspace @param {string | null | undefined} language
 * @param {string} section @param {string} key @param {unknown} [fallback]
 */
export function resolveSetting(user, workspace, language, section, key, fallback) {
  const preference = workspaceValue(`${section}.${key}`, readSetting(workspace, section, key));
  if (preference !== undefined) {
    return preference;
  }
  const profile = profileSettings(user, String(readSetting(user, "profiles", "active", "")));
  return readSetting(languageSettings(profile, language), section, key, fallback);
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
