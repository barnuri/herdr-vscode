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
