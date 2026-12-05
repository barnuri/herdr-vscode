import { topK } from "./perf-core.js";
import { excludeMatcher, excludedPath } from "./tree-core.js";
export const FIND_FILES_SCRIPT = `cd -- "$1" && if command -v rg >/dev/null 2>&1; then rg --files --hidden -g '!.git' --max-depth 8 2>/dev/null | head -n 40000; else find . -maxdepth 8 -name .git -prune -o -type f -print 2>/dev/null | head -n 40000; fi`;

/** @param {string} stdout */
export function parseFindFiles(stdout) {
  return stdout.split("\n").map((path) => path.replace(/^\.\//, "")).filter(Boolean);
}

/** @param {string[]} paths @param {unknown} map @param {(path: string) => boolean} hasSibling */
export function discoverableFiles(paths, map, hasSibling) {
  const matches = excludeMatcher(map);
  return paths.filter((rel) => !excludedPath(matches, rel, true, hasSibling));
}

// Quick Open (⌘P): a word matches a path when its letters appear in order; a contiguous hit in the
// file name ranks first, then in the path, then scattered ones. All words must match (or the repo name).

/** @typedef {{rel: string, root?: {name?: string}|null}} FileItem */
/** @typedef {{it: FileItem, p: string, slash: number, root: string}} PreparedFile */
/** @typedef {{score: number, at: number[]}} PathMatch */
/** @typedef {{name: string, args: {name: string, required?: boolean}[]}} CommandSpec */

const NAME_HIT_SCORE = 10000;
const NAME_NOT_AT_START_PENALTY = 500;
const PATH_HIT_SCORE = 5000;
const SCATTERED_SCORE = 1000;
const SCATTERED_NAME_HIT_BONUS = 10;
const SCATTERED_GAP_PENALTY = 25;
const NAME_LENGTH_DIVISOR = 100;
const SCATTERED_LENGTH_DIVISOR = 10;
const REPO_NAME_SCORE = 500;
const DEFAULT_FILE_LIMIT = 60;
const DEFAULT_SYMBOL_LIMIT = 2000;
const NO_MATCH = -1;

const QUERY_PREFIXES = { ">": "commands", "@": "symbols", "#": "workspaceSymbols", "%": "text" };

// Symbols of a source file, the way an outline would list them.
const SYMBOL_PATTERNS = [
  [/^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/, "class"],
  [/^\s*(?:export\s+)?(?:default\s+)?interface\s+([A-Za-z_$][\w$]*)/, "interface"],
  [/^\s*(?:export\s+)?(?:declare\s+)?(?:const\s+)?enum\s+([A-Za-z_$][\w$]*)/, "enum"],
  [/^\s*(?:export\s+)?type\s+([A-Za-z_$][\w$]*)\s*(?:<[^=]*>)?\s*=/, "type"],
  [/^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/, "function"],
  [/^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::[^=]+)?=>/, "function"],
  [/^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)/, "variable"],
  [/^\s+(?:public\s+|private\s+|protected\s+|static\s+|readonly\s+|override\s+|async\s+|get\s+|set\s+)*([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\([^)]*\)?\s*(?::\s*[^={;]+)?\{\s*$/, "method"],
  [/^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/, "function"],
  [/^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/, "function"],
  [/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)/, "function"],
  [/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|trait|impl)\s+([A-Za-z_]\w*)/, "class"],
  [/^#{1,6}\s+(.+?)\s*#*\s*$/, "heading"],
];
const MARKDOWN_PATH = /\.(?:md|markdown|mdx|mdown|mkd)$/i;
const NOT_METHODS = new Set(["if", "for", "while", "switch", "catch", "return", "function", "else", "do", "with"]);

const KEY_GLYPHS = { left: "←", right: "→", up: "↑", down: "↓", enter: "↵", escape: "⎋", backspace: "⌫", tab: "⇥", space: "Space" };
const MAC_MODIFIERS = [["ctrl", "⌃"], ["alt", "⌥"], ["shift", "⇧"], ["cmd", "⌘"]];

/** @param {number} from @param {number} count */
const range = (from, count) => Array.from({ length: count }, (_, i) => from + i);

/** @param {number[]} indexes */
const countGaps = (indexes) => indexes.filter((index, i) => i > 0 && index !== indexes[i - 1] + 1).length;

// The tail of the query matched from the end of the file name -> { tail, rest } (rest: query index left).
/** @param {string} path @param {string} query @param {number} slash */
function matchNameTail(path, query, slash) {
  const tail = [];
  let end = path.length;
  let rest = query.length - 1;
  for (; rest >= 0 && end > slash + 1; rest--) {
    const hit = path.lastIndexOf(query[rest], end - 1);
    if (hit <= slash) {
      break;
    }
    tail.unshift(hit);
    end = hit;
  }
  return { tail, rest };
}

/** @param {string} path @param {string} query @param {number} last @param {number} limit */
function matchHead(path, query, last, limit) {
  const head = [];
  let previous = -1;
  for (let i = 0; i <= last; i++) {
    const hit = path.indexOf(query[i], previous + 1);
    if (hit < 0 || hit >= limit) {
      return null;
    }
    head.push(hit);
    previous = hit;
  }
  return head;
}

// One word against a lowercased path -> { score, at: [indexes in path] } or null.
/** @param {string} path @param {string} query @returns {PathMatch|null} */
function matchWord(path, query) {
  const slash = path.lastIndexOf("/");
  const name = path.slice(slash + 1);
  const inName = name.indexOf(query);
  if (inName >= 0) {
    const startPenalty = inName === 0 ? 0 : NAME_NOT_AT_START_PENALTY;
    return { score: NAME_HIT_SCORE - startPenalty - name.length - path.length / NAME_LENGTH_DIVISOR, at: range(slash + 1 + inName, query.length) };
  }
  const inPath = path.indexOf(query);
  if (inPath >= 0) {
    return { score: PATH_HIT_SCORE - path.length, at: range(inPath, query.length) };
  }
  const { tail, rest } = matchNameTail(path, query, slash);
  const head = matchHead(path, query, rest, tail[0] ?? path.length);
  if (!head) {
    return null;
  }
  const all = [...head, ...tail];
  const score = SCATTERED_SCORE + tail.length * SCATTERED_NAME_HIT_BONUS - countGaps(all) * SCATTERED_GAP_PENALTY - path.length / SCATTERED_LENGTH_DIVISOR;
  return { score, at: all };
}

// -> { score, at } or null; `alsoName` (a repo name) can satisfy a word on its own.
/** @param {string} path @param {string} query @param {string} [alsoName] */
export function matchPath(path, query, alsoName = "") {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) {
    return { score: 0, at: [] };
  }
  const lowerPath = path.toLowerCase();
  const repoName = alsoName.toLowerCase();
  let score = 0;
  const at = new Set();
  for (const word of words) {
    const match = matchWord(lowerPath, word);
    if (match) {
      score += match.score;
      match.at.forEach((index) => at.add(index));
    } else if (repoName && repoName.includes(word)) {
      score += REPO_NAME_SCORE;
    } else {
      return null;
    }
  }
  return { score, at: [...at].sort((a, b) => a - b) };
}

// A command matches on its label and on its mod.json `words`; only label letters are highlighted.
// A match on the label alone ranks above one that needs the words, and the whole query inside the
// label ranks above scattered words: "Tasks: Run Task" finds "Tasks: Run Task..." before "Tasks: Run Test Task".
const COMMAND_LABEL_BONUS = 20000;
const COMMAND_PHRASE_BONUS = 20000;
/** @param {{label: string, words?: string}} command @param {string} text @returns {{score: number, at: number[]}|null} */
export function matchCommand(command, text) {
  const inLabel = matchPath(command.label, text);
  if (inLabel) {
    const phrase = command.label.toLowerCase().includes(text.trim().toLowerCase());
    return { score: inLabel.score + COMMAND_LABEL_BONUS + (phrase ? COMMAND_PHRASE_BONUS : 0), at: inLabel.at };
  }
  const found = matchPath(`${command.label} ${command.words ?? ""}`, text);
  return found && { score: found.score, at: found.at.filter((index) => index < command.label.length) };
}

// Paths are lowercased once here, every file gets a cheap score (no positions), and only the
// best `limit` get their matched letters (matchPath).
/** @param {FileItem[]} items */
export function prepareFiles(items) {
  return items.map((item) => {
    const path = item.rel.toLowerCase();
    return { it: item, p: path, slash: path.lastIndexOf("/"), root: (item.root?.name ?? "").toLowerCase() };
  });
}

/** @param {string} path @param {number} slash @param {string} query */
function scatteredScore(path, slash, query) {
  let previous = -1;
  let gaps = 0;
  let nameHits = 0;
  for (let i = 0; i < query.length; i++) {
    const hit = path.indexOf(query[i], previous + 1);
    if (hit < 0) {
      return NO_MATCH;
    }
    if (i > 0 && hit !== previous + 1) {
      gaps++;
    }
    if (hit > slash) {
      nameHits++;
    }
    previous = hit;
  }
  return SCATTERED_SCORE + nameHits * SCATTERED_NAME_HIT_BONUS - gaps * SCATTERED_GAP_PENALTY - path.length / SCATTERED_LENGTH_DIVISOR;
}

/** @param {string} path @param {number} slash @param {string} query */
function quickWord(path, slash, query) {
  const inName = path.indexOf(query, slash + 1);
  if (inName >= 0) {
    const startPenalty = inName === slash + 1 ? 0 : NAME_NOT_AT_START_PENALTY;
    return NAME_HIT_SCORE - startPenalty - (path.length - slash - 1) - path.length / NAME_LENGTH_DIVISOR;
  }
  if (path.indexOf(query) >= 0) {
    return PATH_HIT_SCORE - path.length;
  }
  return scatteredScore(path, slash, query);
}

/** @param {unknown} query */
export const queryWords = (query) => String(query ?? "").toLowerCase().split(/\s+/).filter(Boolean);

/** @param {PreparedFile} entry @param {string[]} words */
function quickScore(entry, words) {
  let score = 0;
  for (const word of words) {
    const wordScore = quickWord(entry.p, entry.slash, word);
    if (wordScore >= 0) {
      score += wordScore;
    } else if (entry.root && entry.root.includes(word)) {
      score += REPO_NAME_SCORE;
    } else {
      return NO_MATCH;
    }
  }
  return score;
}

// Scores prepared[from..to) into `out` as [score, index]; call it in slices to stay responsive.
/** @param {PreparedFile[]} prepared @param {string[]} words @param {number} from @param {number} to @param {[number, number][]} out */
export function scoreSlice(prepared, words, from, to, out) {
  for (let i = from; i < to; i++) {
    const score = quickScore(prepared[i], words);
    if (score >= 0) {
      out.push([score, i]);
    }
  }
  return out;
}

// The scored [score, index] pairs -> the best `limit` items, each with `score` and `at`.
/** @param {PreparedFile[]} prepared @param {[number, number][]} scored @param {string} query @param {number} [limit] */
export function topFiles(prepared, scored, query, limit = DEFAULT_FILE_LIMIT) {
  // Bounded top-k: a 100k-file repo keeps only `limit` pairs instead of sorting every match.
  const best = topK(scored, limit, (a, b) => b[0] - a[0] || prepared[a[1]].p.length - prepared[b[1]].p.length);
  return best.map(([score, index]) => {
    const item = prepared[index].it;
    return { ...item, score, at: matchPath(item.rel, query, item.root?.name ?? "")?.at ?? [] };
  });
}

// items: [{ root, rel }] -> best `limit` matches, highest score first, each with `at`.
/** @param {FileItem[]} items @param {string} query @param {number} [limit] */
export function rankFiles(items, query, limit = DEFAULT_FILE_LIMIT) {
  const prepared = prepareFiles(items);
  return topFiles(prepared, scoreSlice(prepared, queryWords(query), 0, prepared.length, []), query, limit);
}

// Split a label into runs for drawing: [{ text, hit }], `at` being indexes into it.
/** @param {string} text @param {number[]} [at] @param {number} [offset] */
export function runsOf(text, at = [], offset = 0) {
  const hits = new Set(at.map((index) => index - offset).filter((index) => index >= 0 && index < text.length));
  /** @type {{text: string, hit: boolean}[]} */
  const runs = [];
  for (let i = 0; i < text.length; i++) {
    const hit = hits.has(i);
    const last = runs[runs.length - 1];
    if (last && last.hit === hit) {
      last.text += text[i];
    } else {
      runs.push({ text: text[i], hit });
    }
  }
  return runs;
}

/** @template T @param {{text: string, list: T[]}|null|undefined} batch @param {string} text */
export const rankedFilesFor = (batch, text) => batch?.text === text ? batch.list : [];

/** @template T @param {T[]} rows @param {number} index @param {T|undefined} rendered @param {string} currentQuery @param {string|undefined} renderedQuery */
export function currentQuickRow(rows, index, rendered, currentQuery, renderedQuery) {
  return currentQuery === renderedQuery && rows[index] === rendered ? rendered : undefined;
}

/** @param {string|undefined} text */
const optionalNumber = (text) => (Number.isSafeInteger(Number(text)) && Number(text) > 0 ? Number(text) : null);

// Prefixes as in VS Code: > commands, @ symbols, # workspace symbols, : line, % text, ? help.
/** @param {unknown} raw */
export function parseQuery(raw) {
  /** @type {Record<string, string>} */
  const queryPrefixes = QUERY_PREFIXES;
  const text = String(raw ?? "").trimStart();
  const prefixMode = queryPrefixes[text[0]];
  if (prefixMode) {
    return { mode: prefixMode, text: text.slice(1).trim() };
  }
  if (text.startsWith("?")) {
    return { mode: "help", text: "" };
  }
  if (text.startsWith(":")) {
    const position = /^:(\d+)?(?::(\d+))?/.exec(text);
    const line = optionalNumber(position?.[1]);
    return { mode: "line", text: "", line, col: line ? optionalNumber(position?.[2]) : null };
  }
  const withLine = /^(.*?)[:(](\d+)(?:[:,](\d+))?\)?\s*$/.exec(text);
  if (withLine && withLine[1].trim()) {
    const line = optionalNumber(withLine[2]);
    return { mode: "files", text: withLine[1].trim(), line, col: line ? optionalNumber(withLine[3]) : null };
  }
  return { mode: "files", text: text.trim() };
}

/** @param {string} line @param {number} lineNumber @param {boolean} headings */
function lineSymbol(line, lineNumber, headings = true) {
  for (const [pattern, kind] of /** @type {[RegExp, string][]} */ (SYMBOL_PATTERNS)) {
    if (kind === "heading" && !headings) {
      continue;
    }
    const match = pattern.exec(line);
    if (!match) {
      continue;
    }
    if (kind === "method" && NOT_METHODS.has(match[1])) {
      return null;
    }
    return { name: match[1], kind, line: lineNumber };
  }
  return null;
}

// Grep hits ({ root, rel, line, text }) -> workspace symbols whose name matches the query, best first:
// [{ root, rel, line, name, kind, at }]. A hit line that defines no symbol is dropped.
/** @param {{root?: any, rel: string, line: number, text: string}[]} hits @param {string} query @param {number} [max] */
export function workspaceSymbols(hits, query, max = DEFAULT_FILE_LIMIT) {
  const found = [];
  for (const hit of hits) {
    const symbol = lineSymbol(String(hit.text ?? ""), hit.line);
    const match = symbol && matchPath(symbol.name, query);
    if (symbol && match) {
      found.push({ root: hit.root, rel: hit.rel, line: hit.line, name: symbol.name, kind: symbol.kind, at: match.at, score: match.score });
    }
  }
  found.sort((a, b) => b.score - a.score || a.name.length - b.name.length);
  return found.slice(0, max).map(({ score: _score, ...rest }) => rest);
}

// -> [{ name, kind, line }]. "# x" is a heading only in Markdown (or when `path` is not known):
// in py, sh, yaml, toml, Dockerfile and Makefile it starts a comment.
/** @param {unknown} text @param {number} [max] @param {string} [path] */
export function symbolsOf(text, max = DEFAULT_SYMBOL_LIMIT, path = "") {
  /** @type {{name: string, kind: string, line: number}[]} */
  const symbols = [];
  const headings = !path || MARKDOWN_PATH.test(path);
  const lines = String(text ?? "").split("\n");
  for (let i = 0; i < lines.length && symbols.length < max; i++) {
    const symbol = lineSymbol(lines[i], i + 1, headings);
    if (symbol) {
      symbols.push(symbol);
    }
  }
  return symbols;
}

/** @param {string} text */
const titleWords = (text) => text.replace(/[-_]/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());

// "tab.new" -> "Tab: New"; "layout.toggle:sidebar" -> "Layout: Toggle (sidebar)".
/** @param {unknown} action */
export function commandLabel(action) {
  const [name, arg] = String(action).split(/:(.*)/s);
  const parts = name.split(".");
  const label = parts.length > 1 ? `${titleWords(parts[0])}: ${titleWords(parts.slice(1).join(" "))}` : titleWords(name);
  return arg ? `${label} (${arg})` : label;
}

// Adds every mod.json palette entry (title, command, words) to the command items. An action already
// in items (herdr-vscode's own list, Herdr's commands, a key binding) keeps its row, so each action
// appears once. Entries without a command or title are skipped.
/**
 * @param {Map<string, any>} items
 * @param {{entries?: any[]}[]} palettes
 * @param {(entry: any) => string} actionOf
 */
export function addPaletteCommands(items, palettes, actionOf) {
  for (const { entries } of palettes) {
    for (const entry of entries ?? []) {
      if (!entry?.command || !entry.title) {
        continue;
      }
      const action = actionOf(entry);
      if (!items.has(action)) {
        items.set(action, { action, label: entry.title, words: entry.words ?? "" });
      }
    }
  }
  return items;
}

// "cmd--" is cmd + minus: the empty part after the last dash is the "-" key.
/** @param {unknown} keys */
function keyParts(keys) {
  const parts = String(keys).split("-");
  return parts.flatMap((part, i) => {
    if (part === "" && i === parts.length - 1) {
      return ["-"];
    }
    return part === "" ? [] : [part];
  });
}

/** @param {string} key */
function keyGlyph(key) {
  const glyph = /** @type {Record<string, string>} */ (KEY_GLYPHS)[key];
  if (glyph) {
    return glyph;
  }
  return key.length === 1 ? key.toUpperCase() : key[0].toUpperCase() + key.slice(1);
}

// "cmd-shift-p" -> "⇧⌘P" (macOS order: ⌃ ⌥ ⇧ ⌘); other platforms "Ctrl+Shift+P".
/** @param {unknown} keys @param {boolean} [mac] */
export function keyLabel(keys, mac = true) {
  const parts = keyParts(keys);
  const key = parts.pop() ?? "";
  const modifiers = new Set(parts);
  const glyph = keyGlyph(key);
  if (mac) {
    return `${MAC_MODIFIERS.map(([modifier, symbol]) => (modifiers.has(modifier) ? symbol : "")).join("")}${glyph}`;
  }
  const ctrl = modifiers.has("ctrl") || modifiers.has("cmd") ? "Ctrl" : null;
  return [ctrl, modifiers.has("alt") ? "Alt" : null, modifiers.has("shift") ? "Shift" : null, glyph].filter(Boolean).join("+");
}

// A key action ("tab.select:3", "herdr-vscode-activity.search") -> run(name, args), using the command
// list (commands()) to name the argument. null for a command that needs more than it gets.
/** @param {unknown} action @param {CommandSpec[]} [list] */
export function actionToRun(action, list = []) {
  const [name, arg] = String(action).split(/:(.*)/s);
  const command = list.find((candidate) => candidate.name === name);
  if (!command) {
    return name.includes(".") && !arg ? { name, args: undefined } : null;
  }
  const required = command.args.filter((argument) => argument.required);
  if (arg === undefined) {
    return required.length ? null : { name, args: undefined };
  }
  const target = required[0] ?? command.args[0];
  if (!target || required.length > 1) {
    return null;
  }
  return { name, args: { [target.name]: /^-?\d+$/.test(arg) ? Number(arg) : arg } };
}

// Breadcrumbs (WB-17): the last symbol that starts at or above `line`, or null.
/** @param {{name: string, kind: string, line: number}[]} symbols @param {number | null | undefined} line */
export function enclosingSymbol(symbols, line) {
  if (!line) {
    return null;
  }
  let found = null;
  for (const symbol of symbols) {
    if (symbol.line > line) {
      break;
    }
    found = symbol;
  }
  return found;
}

// Command Palette "recently used" (QO-03): `action` first, no repeats, at most `max`.
/** @param {string[]} recent @param {string} action @param {number} max */
export function withRecent(recent, action, max) {
  return [action, ...recent.filter((candidate) => candidate !== action)].slice(0, max);
}

// Identity of a recent-file entry: the same file in the same root and remote host.
export function recentKey(entry) {
  return JSON.stringify([entry?.root?.path ?? null, entry?.rel ?? null, entry?.on ?? null]);
}

// Recent files without the entries in `missing` (files that no longer exist).
export function withoutMissingRecent(recent, missing) {
  const gone = new Set(missing.map(recentKey));
  return recent.filter((entry) => !gone.has(recentKey(entry)));
}

export const RECENT_FOLDERS_KEY = "herdr-vscode.goto.recentFolders";
export const MAX_RECENT_ROWS = 10;

// Folders opened as a space: the folder first, no repeats, at most `max`. Entries: { path, name, at }.
/** @param {{path: string, name?: string, at?: number}[]} recent @param {{path: string, name?: string}} folder @param {number} now @param {number} [max] */
export function withRecentFolder(recent, folder, now, max = MAX_RECENT_ROWS) {
  return [{ path: folder.path, name: folder.name, at: now }, ...recent.filter((entry) => entry.path !== folder.path)].slice(0, max);
}

// Open Recent: files and folders in one list, newest first (`at` in ms; an entry without it is oldest),
// no repeats, at most `max` rows. Each row: { kind: "file" | "folder", entry, at, key }.
/** @param {any[]} files @param {any[]} folders @param {number} [max] */
export function mergeRecent(files, folders, max = MAX_RECENT_ROWS) {
  const rows = [
    ...files.map((entry) => ({ kind: "file", entry, at: entry?.at ?? 0, key: recentKey(entry) })),
    ...folders.map((entry) => ({ kind: "folder", entry, at: entry?.at ?? 0, key: JSON.stringify(["folder", entry?.path ?? null]) })),
  ];
  const seen = new Set();
  return rows.sort((a, b) => b.at - a.at).filter((row) => {
    if (seen.has(row.key)) {
      return false;
    }
    seen.add(row.key);
    return true;
  }).slice(0, max);
}
