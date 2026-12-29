// Maps a Herdr theme JSON (themes/*.json) to CSS custom properties for the web client.
// Pure: no DOM, no herdr import. tools/build-web-theme.mjs writes the result to web/client/theme.css.
// The web shell also uses it to pick the theme, apply color overrides and theme xterm.

import { DEFAULT_DARK, DEFAULT_LIGHT, applyColorOverrides } from "./theme-core.js";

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
 * `color` mixed towards `towards` by `weight` (0-1) in sRGB, like color-mix(in srgb, color weight,
 * towards). Used for the text tokens that must stay readable in every theme, light or dark: a theme's
 * accent or ansi colour alone is too pale on a light surface and too dark on a dark one.
 * @param {string} color #rrggbb
 * @param {string} towards #rrggbb
 * @param {number} weight
 * @returns {string} #rrggbb
 */
export function mixHex(color, towards, weight) {
  const mix = [1, 3, 5]
    .map((index) => Math.round(parseInt(color.slice(index, index + 2), 16) * weight + parseInt(towards.slice(index, index + 2), 16) * (1 - weight)))
    .map((value) => Math.max(0, Math.min(255, value)).toString(16).padStart(2, "0"))
    .join("");
  return `#${mix}`;
}

// How far a status colour leans towards the body text: enough that it clears 4.5:1 on both surfaces
// in all four themes, little enough that green still reads as green (tests/web-colors.test.mjs).
const STATUS_TOWARDS_TEXT = 0.55;

// Meta text (paths, counts, empty-state copy) must clear AA, but as dim as the theme allows so it
// stays a step below the body text. Lights themes need a higher weight than dark ones, so the weight
// is found per theme instead of fixed (tests/web-contrast.test.mjs).
const TEXT_META_MIN_CONTRAST = 4.6;

/** @param {string} a @param {string} b */
function contrastRatio(a, b) {
  const [high, low] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

/**
 * @param {{ background: string, foreground: string, colors: Record<string, string> }} theme
 * @returns {string} the most muted colour that still clears TEXT_META_MIN_CONTRAST on every surface
 */
export function metaTextColor(theme) {
  const surfaces = [theme.background, theme.colors.chrome];
  for (let step = 40; step <= 100; step++) {
    const color = mixHex(theme.foreground, theme.background, step / 100);
    if (surfaces.every((surface) => contrastRatio(color, surface) >= TEXT_META_MIN_CONTRAST)) {
      return color;
    }
  }
  return theme.foreground;
}

/**
 * @param {{ background: string, foreground: string, selection: string, cursor: string,
 *   ansi: string[], colors: Record<string, string> }} theme
 * @returns {Record<string, string>} CSS custom property name to value
 */
export function themeCssVars(theme) {
  const c = theme.colors;
  const towards = (/** @type {string} */ color) => mixHex(color, theme.foreground, STATUS_TOWARDS_TEXT);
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
    // Text roles that must clear 4.5:1: the accent and the ansi colours are surface fills in VS Code,
    // not text, so a component may not use them directly as a label colour.
    "--text-meta": metaTextColor(theme),
    "--text-link": towards(c.accent),
    "--status-success": towards(theme.ansi[2]),
    "--status-failure": towards(theme.ansi[1]),
    "--status-running": towards(theme.ansi[4]),
    "--git-added": towards(theme.ansi[2]),
    "--git-modified": towards(theme.ansi[3]),
    "--git-deleted": towards(theme.ansi[1]),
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

/** Herdr color name (themes/*.json "colors") to the CSS variables themeCssVars sets from it. */
const OVERRIDE_VARS = Object.freeze({
  surface: ["--bg", "--tab-active"],
  chrome: ["--side", "--activity", "--tab", "--status"],
  border: ["--border"],
  dim: ["--muted"],
  accent: ["--accent"],
  accent_foreground: ["--accent-fg"],
  selected: ["--selected"],
  hover: ["--hover"],
  input: ["--input"],
  raised: ["--raised"],
  popover: ["--popover"],
});

/**
 * workbench.colorCustomizations as CSS variables: unknown names and values that are not #rrggbb(aa) are dropped.
 * @param {unknown} overrides Herdr color name to hex
 * @returns {Record<string, string>} CSS custom property name to value
 */
export function overrideCssVars(overrides) {
  const names = Object.fromEntries(Object.keys(OVERRIDE_VARS).map((name) => [name, ""]));
  const merged = applyColorOverrides(names, overrides);
  /** @type {Record<string, string>} */
  const vars = {};
  for (const [name, value] of Object.entries(merged)) {
    if (value) {
      for (const cssVar of OVERRIDE_VARS[/** @type {keyof typeof OVERRIDE_VARS} */ (name)]) {
        vars[cssVar] = value;
      }
    }
  }
  return vars;
}

/** The layout's root theme (layouts/herdr-vscode.json "theme"). */
export const LAYOUT_THEME = Object.freeze({ dark: DEFAULT_DARK, light: DEFAULT_LIGHT });

/**
 * The theme the app would use: with window.autoDetectColorScheme the OS scheme picks the light or dark
 * theme (the preferred one when set, else the layout's), otherwise the layout's dark theme.
 * @param {{ autoDetect?: unknown, preferredDark?: unknown, preferredLight?: unknown }} window
 * @param {boolean} prefersDark OS scheme
 */
export function pickThemeName(window, prefersDark) {
  if (window.autoDetect !== true) {
    return LAYOUT_THEME.dark;
  }
  const preferred = prefersDark ? window.preferredDark : window.preferredLight;
  return typeof preferred === "string" && preferred ? preferred : prefersDark ? LAYOUT_THEME.dark : LAYOUT_THEME.light;
}

/** @param {(name: string) => string} read value of a CSS custom property @returns {Parameters<typeof xtermTheme>[0]} */
export function themeFromCssVars(read) {
  return {
    background: read("--bg"),
    foreground: read("--fg"),
    selection: read("--selection"),
    cursor: read("--cursor"),
    ansi: Array.from({ length: 16 }, (_, i) => read(`--ansi${i}`)),
  };
}

const XTERM_ANSI = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"];

/**
 * @param {{ background: string, foreground: string, selection: string, cursor: string, ansi: string[] }} theme
 * @returns {Record<string, string>} an xterm.js ITheme
 */
export function xtermTheme(theme) {
  /** @type {Record<string, string>} */
  const out = {
    background: theme.background,
    foreground: theme.foreground,
    cursor: theme.cursor,
    selectionBackground: theme.selection,
  };
  XTERM_ANSI.forEach((name, i) => {
    out[name] = theme.ansi[i];
    out[`bright${name[0].toUpperCase()}${name.slice(1)}`] = theme.ansi[i + 8];
  });
  return out;
}
