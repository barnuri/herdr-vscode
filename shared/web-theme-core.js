// Maps a Herdr theme JSON (themes/*.json) to CSS custom properties for the web client.
// Pure: no DOM, no herdr import. tools/build-web-theme.mjs writes the result to web/client/theme.css.

/** @param {string} hex #rrggbb */
function relativeLuminance(hex) {
  const n = hex.replace("#", "");
  const channel = (i) => {
    const c = parseInt(n.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
}

/**
 * @param {{ background: string, foreground: string, selection: string, cursor: string,
 *   ansi: string[], colors: Record<string, string> }} theme
 * @returns {Record<string, string>} CSS custom property name to value
 */
export function themeCssVars(theme) {
  const c = theme.colors;
  const vars = {
    "--bg": theme.background,
    "--fg": theme.foreground,
    "--side": c.chrome,
    "--activity": c.chrome,
    "--tab": c.chrome,
    "--tab-active": theme.background,
    "--status": c.chrome,
    "--border": c.border,
    "--muted": c.dim,
    "--accent": c.accent,
    "--accent-fg": c.accent_foreground,
    "--selected": c.selected,
    "--hover": c.hover,
    "--input": c.input,
    "--raised": c.raised,
    "--popover": c.popover,
    "--selection": theme.selection,
    "--cursor": theme.cursor,
    "--danger": theme.ansi[1],
  };
  theme.ansi.forEach((value, i) => {
    vars[`--ansi${i}`] = value;
  });
  return vars;
}

/**
 * @param {string} name theme id, used as the data-theme value
 * @param {Parameters<typeof themeCssVars>[0]} theme
 * @returns {string} a CSS rule that sets the variables and color-scheme
 */
export function themeCss(name, theme) {
  const scheme = relativeLuminance(theme.background) > 0.5 ? "light" : "dark";
  const lines = Object.entries(themeCssVars(theme)).map(([key, value]) => `  ${key}: ${value};`);
  return `[data-theme="${name}"] {\n${lines.join("\n")}\n  color-scheme: ${scheme};\n}\n`;
}
