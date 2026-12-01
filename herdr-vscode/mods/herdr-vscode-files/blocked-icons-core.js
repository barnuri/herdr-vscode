const SAFE_ICON = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

/** @param {unknown} theme */
export function iconThemeMap(theme) {
  if (!theme || typeof theme !== "object" || Array.isArray(theme)) {
    return {};
  }
  return Object.fromEntries(Object.entries(theme).filter(([id, glyph]) => SAFE_ICON.test(id) && typeof glyph === "string" && glyph));
}

/** @param {Record<string, string>} theme @param {string} id @param {string} fallback */
export function resolveProductIcon(theme, id, fallback) {
  return iconThemeMap(theme)[id] ?? fallback;
}
