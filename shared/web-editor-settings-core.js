// Pure rules for the web file editor's `editor.*` settings: the CSS variables for the code font,
// size, line height and tab size, soft wrap, the line number gutter, and what the Tab key inserts.
// No DOM, no herdr. `get(section, key, fallback)` is host.settings.get.
import { DEFAULT_TAB_SIZE, clampTabSize, resolveIndent } from "./editor-status-core.js";

// The app's code font (shared/ui.js): used when editor.fontFamily / editor.fontSize are not set.
export const WEB_CODE_FONT = "JetBrains Mono";
export const WEB_CODE_SIZE = 14;
export const WEB_LINE_HEIGHT = 1.55;
const FONT_FALLBACK = "ui-monospace, SFMono-Regular, Menlo, monospace";
const MIN_SIZE = 6;
const MAX_SIZE = 100;
const MIN_LINE_HEIGHT = 1;
const MAX_LINE_HEIGHT = 3;
const ROUND = 100;

/** @param {unknown} value @param {number} min @param {number} max @param {number} fallback */
function clampNumber(value, min, max, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.min(max, Math.max(min, n)) : fallback;
}

/** @param {(section: string, key: string, fallback: any) => any} get */
export function editorSettings(get) {
  const read = (key, fallback) => get("editor", key, fallback) ?? fallback;
  const family = String(read("fontFamily", "") || "").trim();
  const lineNumbers = read("lineNumbers", "on");
  return {
    fontFamily: family || WEB_CODE_FONT,
    fontSize: clampNumber(read("fontSize", 0), MIN_SIZE, MAX_SIZE, WEB_CODE_SIZE),
    lineHeight: clampNumber(read("lineHeight", WEB_LINE_HEIGHT), MIN_LINE_HEIGHT, MAX_LINE_HEIGHT, WEB_LINE_HEIGHT),
    tabSize: clampTabSize(read("tabSize", DEFAULT_TAB_SIZE)),
    insertSpaces: read("insertSpaces", true) !== false,
    detect: read("detectIndentation", true) !== false,
    wrap: read("wordWrap", false) === true,
    // "relative" and "interval" show absolute numbers, as the app does.
    lineNumbers: lineNumbers === "off" ? "off" : "on",
  };
}

/**
 * The editor's look. `text` (the file's text) lets indentation detection pick the tab size and tabs or spaces.
 * @param {(section: string, key: string, fallback: any) => any} get
 * @param {string | null} [text]
 */
export function editorStyle(get, text = null) {
  const settings = editorSettings(get);
  const indent = resolveIndent(text ?? "", { tabSize: settings.tabSize, insertSpaces: settings.insertSpaces, detect: settings.detect && text !== null });
  const linePx = Math.round(settings.fontSize * settings.lineHeight * ROUND) / ROUND;
  return {
    "--code-font": `${settings.fontFamily}, ${FONT_FALLBACK}`,
    "--code-size": `${settings.fontSize}px`,
    "--code-line": `${linePx}px`,
    "--tab-size": String(indent.tabSize),
    wrap: settings.wrap,
    lineNumbers: settings.lineNumbers,
    linePx,
    indent,
  };
}

/** The CSS custom properties of an editorStyle result. @param {Record<string, any>} style */
export function styleVars(style) {
  return Object.entries(style).filter(([name]) => name.startsWith("--")).map(([name, value]) => [name, String(value)]);
}

/**
 * What the Tab key inserts at `offset`: a tab, or spaces up to the next tab stop.
 * @param {string} text
 * @param {number} offset the caret (or the selection start)
 * @param {{ tabSize: number, insertSpaces: boolean }} indent
 */
export function tabInsertion(text, offset, indent) {
  if (!indent.insertSpaces) {
    return "\t";
  }
  const column = offset - (text.lastIndexOf("\n", offset - 1) + 1);
  return " ".repeat(indent.tabSize - (column % indent.tabSize));
}

/** The 1-based line of `offset`. @param {string} text @param {number} offset */
export function lineAtOffset(text, offset) {
  return text.slice(0, Math.max(0, offset)).split("\n").length;
}
