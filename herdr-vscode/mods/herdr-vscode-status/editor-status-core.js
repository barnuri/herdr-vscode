// Pure logic behind the status bar's language mode and indentation items (VS Code's
// "Select Language Mode" and "Select Indentation"): language modes, indentation detection
// (a port of VS Code's guessIndentation) and indentation conversion. No herdr or DOM imports.
import { untitledDirtyKey } from "./untitled-core.js";

export const EDITOR_STATUS_KEY = "herdr-vscode.editor.status";
export const EDITOR_COMMAND_KEY = "herdr-vscode.editor.command";
export const MIN_TAB_SIZE = 1;
export const MAX_TAB_SIZE = 16;
export const TAB_SIZE_CHOICES = [1, 2, 3, 4, 5, 6, 7, 8];
export const DEFAULT_TAB_SIZE = 4;

const MAX_GUESS_LINES = 10000;
const MAX_GUESS_LINE_LENGTH = 65536;
const ALLOWED_TAB_SIZE_GUESSES = [2, 4, 6, 8, 3, 5, 7];
const MAX_ALLOWED_TAB_SIZE_GUESS = 8;
const TWO_THIRDS = 2 / 3;
const SPACE = 32;
const TAB = 9;
const COMMA = 44;

// VS Code's built-in language ids and names. `lex` is our preview lexer (syntax-core.js languageOf),
// `editor` the built-in editor's language; both are used only when the mode is picked by hand.
/** @typedef {{ id: string, name: string, lex: string, editor: string | null, extensions?: string[], filenames?: string[] }} LanguageMode */
/** @type {LanguageMode[]} */
export const LANGUAGE_MODES = [
  { id: "plaintext", name: "Plain Text", lex: "txt", editor: null, extensions: ["txt", "log", "csv", "lock"] },
  { id: "bat", name: "Batch", lex: "txt", editor: null, extensions: ["bat", "cmd"] },
  { id: "c", name: "C", lex: "c", editor: "c", extensions: ["c", "h"] },
  { id: "cpp", name: "C++", lex: "c", editor: "cpp", extensions: ["cc", "cpp", "cxx", "hpp", "hh", "hxx"] },
  { id: "csharp", name: "C#", lex: "c", editor: null, extensions: ["cs"] },
  { id: "css", name: "CSS", lex: "css", editor: "css", extensions: ["css"] },
  { id: "dart", name: "Dart", lex: "c", editor: null, extensions: ["dart"] },
  { id: "diff", name: "Diff", lex: "txt", editor: "diff", extensions: ["diff", "patch", "rej"] },
  { id: "dockerfile", name: "Dockerfile", lex: "docker", editor: "bash", extensions: ["dockerfile"], filenames: ["dockerfile", "containerfile"] },
  { id: "dotenv", name: "Dotenv", lex: "sh", editor: "bash", extensions: ["env"], filenames: [".env"] },
  { id: "go", name: "Go", lex: "go", editor: "go", extensions: ["go"] },
  { id: "graphql", name: "GraphQL", lex: "txt", editor: "graphql", extensions: ["graphql", "gql"] },
  { id: "html", name: "HTML", lex: "html", editor: "html", extensions: ["html", "htm", "xhtml"] },
  { id: "ignore", name: "Ignore", lex: "sh", editor: "bash", filenames: [".gitignore", ".dockerignore", ".npmignore"] },
  { id: "ini", name: "Ini", lex: "toml", editor: "toml", extensions: ["ini", "conf", "cfg"] },
  { id: "java", name: "Java", lex: "c", editor: "java", extensions: ["java"] },
  { id: "javascript", name: "JavaScript", lex: "js", editor: "javascript", extensions: ["js", "mjs", "cjs"] },
  { id: "javascriptreact", name: "JavaScript JSX", lex: "js", editor: "javascript", extensions: ["jsx"] },
  { id: "json", name: "JSON", lex: "json", editor: "json", extensions: ["json"] },
  { id: "jsonc", name: "JSON with Comments", lex: "json", editor: "json", extensions: ["jsonc", "json5"] },
  { id: "kotlin", name: "Kotlin", lex: "c", editor: null, extensions: ["kt", "kts"] },
  { id: "less", name: "Less", lex: "css", editor: "css", extensions: ["less"] },
  { id: "makefile", name: "Makefile", lex: "make", editor: "make", extensions: ["mk"], filenames: ["makefile", "gnumakefile"] },
  { id: "markdown", name: "Markdown", lex: "md", editor: "markdown", extensions: ["md", "markdown", "mdx"] },
  { id: "objective-c", name: "Objective-C", lex: "c", editor: null, extensions: ["m"] },
  { id: "php", name: "PHP", lex: "c", editor: null, extensions: ["php"] },
  { id: "proto", name: "Protocol Buffers", lex: "c", editor: "proto", extensions: ["proto"] },
  { id: "python", name: "Python", lex: "py", editor: "python", extensions: ["py", "pyi"] },
  { id: "ruby", name: "Ruby", lex: "txt", editor: "ruby", extensions: ["rb"] },
  { id: "rust", name: "Rust", lex: "rs", editor: "rust", extensions: ["rs"] },
  { id: "scala", name: "Scala", lex: "c", editor: null, extensions: ["scala"] },
  { id: "scss", name: "SCSS", lex: "css", editor: "css", extensions: ["scss", "sass"] },
  { id: "shellscript", name: "Shell Script", lex: "sh", editor: "bash", extensions: ["sh", "bash", "zsh", "fish"], filenames: [".zshrc", ".bashrc", ".profile"] },
  { id: "sql", name: "SQL", lex: "sql", editor: "sql", extensions: ["sql"] },
  { id: "svelte", name: "Svelte", lex: "js", editor: null, extensions: ["svelte"] },
  { id: "swift", name: "Swift", lex: "c", editor: null, extensions: ["swift"] },
  { id: "toml", name: "TOML", lex: "toml", editor: "toml", extensions: ["toml"] },
  { id: "typescript", name: "TypeScript", lex: "js", editor: "typescript", extensions: ["ts", "mts", "cts"] },
  { id: "typescriptreact", name: "TypeScript JSX", lex: "js", editor: "tsx", extensions: ["tsx"] },
  { id: "vue", name: "Vue", lex: "js", editor: null, extensions: ["vue"] },
  { id: "xml", name: "XML", lex: "html", editor: "html", extensions: ["xml", "svg", "xsd", "xsl", "plist"] },
  { id: "yaml", name: "YAML", lex: "yaml", editor: "yaml", extensions: ["yml", "yaml"] },
  { id: "zig", name: "Zig", lex: "txt", editor: "zig", extensions: ["zig"] },
];

const MODE_BY_ID = new Map(LANGUAGE_MODES.map((mode) => [mode.id, mode]));
const MODE_BY_EXTENSION = new Map(LANGUAGE_MODES.flatMap((mode) => (mode.extensions ?? []).map((extension) => [extension, mode])));
const MODE_BY_FILENAME = new Map(LANGUAGE_MODES.flatMap((mode) => (mode.filenames ?? []).map((name) => [name, mode])));
const PLAIN_TEXT = /** @type {LanguageMode} */ (MODE_BY_ID.get("plaintext"));

/** @param {string | null | undefined} id */
export const languageModeById = (id) => MODE_BY_ID.get(String(id ?? "")) ?? null;

// The mode VS Code would pick from the file name: exact names first, then `.env*` and
// `Dockerfile*`, then the extension, else Plain Text.
/** @param {unknown} path */
export function languageModeOf(path) {
  const name = String(path ?? "").split("/").pop().toLowerCase();
  const byName = MODE_BY_FILENAME.get(name);
  if (byName) {
    return byName;
  }
  if (name.startsWith(".env")) {
    return /** @type {LanguageMode} */ (MODE_BY_ID.get("dotenv"));
  }
  if (name.startsWith("dockerfile") || name.endsWith(".dockerfile")) {
    return /** @type {LanguageMode} */ (MODE_BY_ID.get("dockerfile"));
  }
  const extension = name.includes(".") ? name.split(".").pop() : "";
  return MODE_BY_EXTENSION.get(/** @type {string} */ (extension)) ?? PLAIN_TEXT;
}

// Quick pick rows, like VS Code's: "Auto Detect" first, then every mode by name; the current one
// is marked. A filter matches the name or the id, case-insensitive.
/** @param {{ current?: string | null, filter?: string }} [options] */
export function languagePickRows({ current = null, filter = "" } = {}) {
  const needle = filter.trim().toLowerCase();
  const sorted = [...LANGUAGE_MODES].sort((a, b) => a.name.localeCompare(b.name));
  const rows = [{ id: "auto", label: "Auto Detect", detail: "", current: false }]
    .concat(sorted.map((mode) => ({ id: mode.id, label: mode.name, detail: `(${mode.id})`, current: mode.id === current })));
  if (!needle) {
    return rows;
  }
  return rows.filter((row) => row.label.toLowerCase().includes(needle) || row.id.toLowerCase().includes(needle));
}

/** @param {number} value @param {number} [fallback] */
export function clampTabSize(value, fallback = DEFAULT_TAB_SIZE) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n) || n < MIN_TAB_SIZE) {
    return fallback;
  }
  return Math.min(MAX_TAB_SIZE, n);
}

// "Spaces: 4" or "Tab Size: 4", VS Code's status bar label.
/** @param {{ insertSpaces: boolean, tabSize: number }} indent */
export const indentLabel = (indent) => `${indent.insertSpaces ? "Spaces" : "Tab Size"}: ${indent.tabSize}`;

/**
 * @param {string} a @param {number} aLength @param {string} b @param {number} bLength
 * @returns {{ spacesDiff: number, looksLikeAlignment: boolean }}
 */
function spacesDiff(a, aLength, b, bLength) {
  const result = { spacesDiff: 0, looksLikeAlignment: false };
  let i = 0;
  while (i < aLength && i < bLength && a.charCodeAt(i) === b.charCodeAt(i)) {
    i++;
  }
  let aSpaces = 0;
  let aTabs = 0;
  for (let j = i; j < aLength; j++) {
    if (a.charCodeAt(j) === SPACE) {
      aSpaces++;
    } else {
      aTabs++;
    }
  }
  let bSpaces = 0;
  let bTabs = 0;
  for (let j = i; j < bLength; j++) {
    if (b.charCodeAt(j) === SPACE) {
      bSpaces++;
    } else {
      bTabs++;
    }
  }
  if ((aSpaces > 0 && aTabs > 0) || (bSpaces > 0 && bTabs > 0)) {
    return result;
  }
  const tabsDiff = Math.abs(aTabs - bTabs);
  const diff = Math.abs(aSpaces - bSpaces);
  if (tabsDiff === 0) {
    result.spacesDiff = diff;
    // "a,\n  b" where b lines up under a's text is alignment, not indentation.
    if (diff > 0 && bSpaces - 1 >= 0 && bSpaces - 1 < a.length && bSpaces < b.length
      && b.charCodeAt(bSpaces) !== SPACE && a.charCodeAt(bSpaces - 1) === SPACE && a.charCodeAt(a.length - 1) === COMMA) {
      result.looksLikeAlignment = true;
    }
    return result;
  }
  if (diff % tabsDiff === 0) {
    result.spacesDiff = diff / tabsDiff;
  }
  return result;
}

// VS Code's guessIndentation (src/vs/editor/common/model/indentationGuesser.ts): tabs or spaces by
// which indents more lines, and the size by the most common indent step between lines.
/**
 * @param {string} text
 * @param {{ tabSize?: number, insertSpaces?: boolean }} [defaults]
 * @returns {{ insertSpaces: boolean, tabSize: number }}
 */
export function detectIndent(text, { tabSize = DEFAULT_TAB_SIZE, insertSpaces = true } = {}) {
  const lines = String(text ?? "").split("\n", MAX_GUESS_LINES);
  let withTabs = 0;
  let withSpaces = 0;
  let previousText = "";
  let previousIndent = 0;
  const diffCount = Array.from({ length: MAX_ALLOWED_TAB_SIZE_GUESS + 1 }, () => 0);
  for (const raw of lines) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (line.length > MAX_GUESS_LINE_LENGTH) {
      continue;
    }
    let indent = 0;
    let spaces = 0;
    let tabs = 0;
    let hasContent = false;
    for (let j = 0; j < line.length; j++) {
      const code = line.charCodeAt(j);
      if (code === TAB) {
        tabs++;
      } else if (code === SPACE) {
        spaces++;
      } else {
        hasContent = true;
        indent = j;
        break;
      }
    }
    if (!hasContent) {
      continue;
    }
    if (tabs > 0) {
      withTabs++;
    } else if (spaces > 1) {
      withSpaces++;
    }
    const step = spacesDiff(previousText, previousIndent, line, indent);
    if (step.looksLikeAlignment && !(insertSpaces && tabSize === step.spacesDiff)) {
      continue;
    }
    if (step.spacesDiff <= MAX_ALLOWED_TAB_SIZE_GUESS) {
      diffCount[step.spacesDiff]++;
    }
    previousText = line;
    previousIndent = indent;
  }
  let guessSpaces = insertSpaces;
  if (withTabs !== withSpaces) {
    guessSpaces = withTabs < withSpaces;
  }
  let guessSize = tabSize;
  if (guessSpaces) {
    let best = 0;
    for (const size of ALLOWED_TAB_SIZE_GUESSES) {
      if (diffCount[size] > best) {
        best = diffCount[size];
        guessSize = size;
      }
    }
    if (guessSize === 4 && diffCount[4] > 0 && diffCount[2] > 0 && diffCount[2] >= diffCount[4] * TWO_THIRDS) {
      guessSize = 2;
    }
  }
  return { insertSpaces: guessSpaces, tabSize: guessSize };
}

// The file's indentation: a hand-picked one wins, then detection (editor.detectIndentation), then
// the settings.
/**
 * @param {string} text
 * @param {{ tabSize?: number, insertSpaces?: boolean, detect?: boolean }} settings
 * @param {{ tabSize?: number, insertSpaces?: boolean } | null} [picked]
 */
export function resolveIndent(text, settings, picked = null) {
  const defaults = { tabSize: clampTabSize(settings.tabSize ?? DEFAULT_TAB_SIZE), insertSpaces: settings.insertSpaces !== false };
  const base = settings.detect === false ? defaults : detectIndent(text, defaults);
  return {
    insertSpaces: typeof picked?.insertSpaces === "boolean" ? picked.insertSpaces : base.insertSpaces,
    tabSize: picked?.tabSize ? clampTabSize(picked.tabSize, base.tabSize) : base.tabSize,
  };
}

// The visible column after a run of leading whitespace.
/** @param {string} whitespace @param {number} tabSize */
function visibleColumns(whitespace, tabSize) {
  let column = 0;
  for (const char of whitespace) {
    column = char === "\t" ? column + tabSize - (column % tabSize) : column + 1;
  }
  return column;
}

// VS Code's "Convert Indentation to Spaces" / "to Tabs": rewrites only each line's leading
// whitespace, keeping its visible width. Line endings stay as they are.
/** @param {string} text @param {{ toSpaces: boolean, tabSize: number }} options */
export function convertIndentation(text, { toSpaces, tabSize }) {
  const size = clampTabSize(tabSize);
  return String(text ?? "").replace(/^[ \t]+/gm, (lead) => {
    const columns = visibleColumns(lead, size);
    if (toSpaces) {
      return " ".repeat(columns);
    }
    return "\t".repeat(Math.floor(columns / size)) + " ".repeat(columns % size);
  });
}

// Quick pick rows for the indentation item, in VS Code's order.
export const INDENT_ACTIONS = [
  { id: "indentUsingSpaces", label: "Indent Using Spaces", command: "editor.action.indentUsingSpaces", askSize: true },
  { id: "indentUsingTabs", label: "Indent Using Tabs", command: "editor.action.indentUsingTabs", askSize: true },
  { id: "changeTabDisplaySize", label: "Change Tab Display Size", command: "editor.action.changeTabDisplaySize", askSize: true },
  { id: "detectIndentation", label: "Detect Indentation from Content", command: "editor.action.detectIndentation", askSize: false },
  { id: "indentationToSpaces", label: "Convert Indentation to Spaces", command: "editor.action.indentationToSpaces", askSize: false, editOnly: true },
  { id: "indentationToTabs", label: "Convert Indentation to Tabs", command: "editor.action.indentationToTabs", askSize: false, editOnly: true },
];

// What an indentation action does to the file's indentation choice ("picked"), and whether the
// text must be converted. `size` is the size picked in the second step, if any.
/**
 * @param {string} action
 * @param {{ insertSpaces: boolean, tabSize: number }} current
 * @param {number} [size]
 * @returns {{ picked: { insertSpaces?: boolean, tabSize?: number } | null, convert: null | { toSpaces: boolean, tabSize: number } }}
 */
export function applyIndentAction(action, current, size) {
  const tabSize = size ? clampTabSize(size, current.tabSize) : current.tabSize;
  switch (action) {
    case "indentUsingSpaces":
      return { picked: { insertSpaces: true, tabSize }, convert: null };
    case "indentUsingTabs":
      return { picked: { insertSpaces: false, tabSize }, convert: null };
    case "changeTabDisplaySize":
      return { picked: { insertSpaces: current.insertSpaces, tabSize }, convert: null };
    case "detectIndentation":
      return { picked: null, convert: null };
    case "indentationToSpaces":
      return { picked: { insertSpaces: true, tabSize: current.tabSize }, convert: { toSpaces: true, tabSize: current.tabSize } };
    case "indentationToTabs":
      return { picked: { insertSpaces: false, tabSize: current.tabSize }, convert: { toSpaces: false, tabSize: current.tabSize } };
    default:
      return { picked: current, convert: null };
  }
}

// Size rows for the second step; the current size is marked.
/** @param {number} current */
export const tabSizeRows = (current) => TAB_SIZE_CHOICES.map((size) => ({ id: String(size), label: String(size), detail: "", current: size === current }));

// The status entry a files view publishes for its file (shared EDITOR_STATUS_KEY[key]).
/** @param {{ on?: string | null, root: string, rel: string, untitled?: boolean, bufferId?: string }} file */
export const editorFileKey = (file) => file.untitled && file.bufferId ? untitledDirtyKey(file.bufferId) : `${file.on ?? ""}|${file.root}/${file.rel}`;

// The file key of the focused tab when it is a file tab: a kept tab holds its own file, the
// space's preview tab shows the space's preview value. Null for any other tab.
/**
 * @param {{ focus: { space?: string, tab?: string, pane?: string|null } | null, kept: Record<string, { mod: string, value: any }>, panes: Array<{ tab: string, pane?: string, mod?: string }>, views: Record<string, any>, mod: string }} input
 */
export function activeEditorKey({ focus, kept, panes, views, mod }) {
  if (!focus?.tab) {
    return null;
  }
  const own = kept[focus.tab];
  if (own) {
    if (own.value?.untitled && !panes.some((pane) => pane.tab === focus.tab && pane.pane === focus.pane && pane.mod === mod)) {
      return null;
    }
    return own.mod === mod && own.value?.rel ? editorFileKey(own.value) : null;
  }
  if (!panes.some((pane) => pane.tab === focus.tab && pane.mod === mod)) {
    return null;
  }
  const value = focus.space ? views[focus.space] : null;
  return value?.rel && value.root ? editorFileKey(value) : null;
}

// Published entries are kept for this many files, the most recent first.
export const MAX_STATUS_ENTRIES = 40;

/** @param {string} text @param {{ start: number, end: number }} range */
export function editorPosition(text, range) {
  const length = text.length;
  const start = Math.max(0, Math.min(range.start, length));
  const end = Math.max(0, Math.min(range.end, length));
  const before = text.slice(0, start);
  const line = (before.match(/\n/g)?.length ?? 0) + 1;
  const previousLineEnd = before.lastIndexOf("\n");
  return { line, column: start - previousLineEnd, selected: Math.abs(end - start) };
}

/** @param {Record<string, { at?: number }>} all @param {string} key @param {any} entry */
export function withStatusEntry(all, key, entry) {
  const next = { ...all, [key]: entry };
  const keys = Object.keys(next);
  if (keys.length <= MAX_STATUS_ENTRIES) {
    return next;
  }
  const keep = new Set(keys.sort((a, b) => (next[b]?.at ?? 0) - (next[a]?.at ?? 0)).slice(0, MAX_STATUS_ENTRIES));
  keep.add(key);
  return Object.fromEntries(Object.entries(next).filter(([name]) => keep.has(name)));
}
