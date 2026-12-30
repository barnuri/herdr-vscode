// Pure text edits for the file editor (VS Code's line, comment, case, sort and selection commands).
// Each command takes the whole text and a selection ({ start, end }: UTF-16 offsets, start === end at a
// cursor) and returns { text, start, end }. The editor applies the result with one `replace` of the
// changed span (diffSpan), so every command is one undo step. Lines keep their "\r" in CRLF files.

/** @typedef {{ start: number, end: number }} Range */
/** @typedef {{ text: string, start: number, end: number }} Edit */
/** @typedef {{ at: Range | null, stack: Range[] }} ExpandState */

const LINE_BREAK = "\n";
const WORD_LEFT = /[\p{L}\p{N}_]+$/u;
const WORD_RIGHT = /^[\p{L}\p{N}_]+/u;
const LEADING_SPACE = /^[ \t]*/;
const TITLE_WORD = /(^|[^\p{L}\p{N}_'])(\p{Ll})/gu;
const OPENERS = /** @type {Record<string, string>} */ ({ "(": ")", "[": "]", "{": "}" });
const CLOSERS = new Set([")", "]", "}"]);
const HIGH_SURROGATE_MIN = 0xd800;
const HIGH_SURROGATE_MAX = 0xdbff;
const LOW_SURROGATE_MIN = 0xdc00;
const LOW_SURROGATE_MAX = 0xdfff;

/** @type {{ line: string | null, block: string[] | null }} */
const C_LIKE = { line: "//", block: ["/*", "*/"] };
/** @type {{ line: string | null, block: string[] | null }} */
const HASH = { line: "#", block: null };
/** @type {{ line: string | null, block: string[] | null }} */
const DASHES = { line: "--", block: null };
/** @type {{ line: string | null, block: string[] | null }} */
const CSS = { line: null, block: ["/*", "*/"] };
/** @type {{ line: string | null, block: string[] | null }} */
const MARKUP = { line: null, block: ["<!--", "-->"] };
/** @type {{ line: string | null, block: string[] | null }} */
const NO_COMMENT = { line: null, block: null };
/** @type {Record<string, { line: string | null, block: string[] | null }>} */
const COMMENTS = {};
const commentsFor = (/** @type {string} */ exts, /** @type {any} */ tokens) => exts.split(" ").forEach((ext) => {
  COMMENTS[ext] = tokens;
});
commentsFor("js jsx mjs cjs ts tsx mts cts c h cc cpp cxx hpp cs java kt kts scala swift go rs dart groovy php jsonc proto zig", C_LIKE);
commentsFor("py pyi sh bash zsh fish rb pl r yml yaml toml conf cfg gitignore dockerignore env mk cmake nix tf ps1", HASH);
commentsFor("sql lua hs elm", DASHES);
commentsFor("css scss less", CSS);
commentsFor("html htm xhtml xml svg vue md markdown mdx", MARKUP);
/** @type {Record<string, { line: string | null, block: string[] | null }>} */
const COMMENTS_BY_NAME = { dockerfile: HASH, makefile: HASH, gemfile: HASH, rakefile: HASH };

/** Line and block comment tokens of a file, by its language: files.associations, else its name or extension (VS Code's language comment rules). */
export function commentTokensFor(/** @type {string} */ rel, { associations = {} } = {}) {
  const language = associatedLanguage(rel, associations);
  if (language) {
    return COMMENTS[language] ?? NO_COMMENT;
  }
  const name = rel.split("/").pop()?.toLowerCase() ?? "";
  if (COMMENTS_BY_NAME[name]) {
    return COMMENTS_BY_NAME[name];
  }
  return COMMENTS[extensionOf(rel)] ?? NO_COMMENT;
}

function layout(/** @type {string} */ text) {
  const lines = text.split(LINE_BREAK);
  const starts = [];
  let at = 0;
  for (const line of lines) {
    starts.push(at);
    at += line.length + 1;
  }
  return { lines, starts };
}

/** @param {number[]} starts @param {number} offset */
function locate(starts, offset) {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= offset) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return { line: lo, col: offset - starts[lo] };
}

/** @param {string[]} lines @param {number} line @param {number} col */
function offsetOf(lines, line, col) {
  let at = 0;
  for (let i = 0; i < line; i++) {
    at += lines[i].length + 1;
  }
  return at + Math.max(0, Math.min(col, lines[line].length));
}

// The lines a selection touches. A selection that ends at the start of a line leaves that line out, like VS Code.
/** @param {number[]} starts @param {Range} sel */
function linesCovered(starts, sel) {
  const lo = Math.min(sel.start, sel.end);
  const hi = Math.max(sel.start, sel.end);
  const first = locate(starts, lo).line;
  const last = hi > lo ? locate(starts, hi - 1).line : first;
  return { first, last };
}

// The last real line: after a final "\n" the empty last line is only where the cursor can stand.
const lastRealLine = (/** @type {string} */ text, /** @type {string[]} */ lines) => (text.endsWith(LINE_BREAK) && lines.length > 1 ? lines.length - 2 : lines.length - 1);

const unchanged = (/** @type {string} */ text, /** @type {Range} */ sel) => ({ text, start: sel.start, end: sel.end });

const keep = (/** @type {number} */ line, /** @type {number} */ col) => ({ line, col });

// Joins the new lines and moves both selection ends with place(oldLine, oldCol) -> { line, col }.
/** @param {number[]} starts @param {Range} sel @param {string[]} lines @param {(line: number, col: number) => { line: number, col: number }} place */
function finish(starts, sel, lines, place) {
  const map = (/** @type {number} */ offset) => {
    const at = locate(starts, offset);
    const to = place(at.line, at.col);
    return offsetOf(lines, Math.max(0, Math.min(to.line, lines.length - 1)), to.col);
  };
  return { text: lines.join(LINE_BREAK), start: map(sel.start), end: map(sel.end) };
}

/** Toggle Line Comment (⌘/): comments every non-blank line at their common indent, or uncomments when all are. */
export function toggleLineComment(/** @type {string} */ text, /** @type {Range} */ sel, /** @type {string} */ token) {
  const { lines, starts } = layout(text);
  const { first, last } = linesCovered(starts, sel);
  const rows = [];
  for (let i = first; i <= last; i++) {
    if (lines[i].trim() !== "") {
      rows.push(i);
    }
  }
  if (!rows.length) {
    return unchanged(text, sel);
  }
  const out = lines.slice();
  if (rows.every((i) => lines[i].trimStart().startsWith(token))) {
    /** @type {Map<number, { at: number, width: number }>} */
    const cuts = new Map();
    for (const i of rows) {
      const at = lines[i].indexOf(token);
      const width = token.length + (lines[i][at + token.length] === " " ? 1 : 0);
      out[i] = lines[i].slice(0, at) + lines[i].slice(at + width);
      cuts.set(i, { at, width });
    }
    return finish(starts, sel, out, (line, col) => {
      const cut = cuts.get(line);
      return { line, col: !cut || col <= cut.at ? col : Math.max(cut.at, col - cut.width) };
    });
  }
  const indent = Math.min(...rows.map((i) => (lines[i].match(LEADING_SPACE)?.[0] ?? "").length));
  const added = `${token} `;
  for (const i of rows) {
    out[i] = lines[i].slice(0, indent) + added + lines[i].slice(indent);
  }
  const commented = new Set(rows);
  return finish(starts, sel, out, (line, col) => ({ line, col: commented.has(line) && col >= indent ? col + added.length : col }));
}

/** Toggle Block Comment (⇧⌥A): wraps the selection in open/close, or unwraps it when it is wrapped. */
export function toggleBlockComment(/** @type {string} */ text, /** @type {Range} */ sel, /** @type {string[]} */ [open, close]) {
  const lo = Math.min(sel.start, sel.end);
  const hi = Math.max(sel.start, sel.end);
  const picked = text.slice(lo, hi);
  if (picked.length >= open.length + close.length && picked.startsWith(open) && picked.endsWith(close)) {
    let inner = picked.slice(open.length, picked.length - close.length);
    if (inner.startsWith(" ") && inner.endsWith(" ") && inner.length >= 2) {
      inner = inner.slice(1, -1);
    }
    return { text: text.slice(0, lo) + inner + text.slice(hi), start: lo, end: lo + inner.length };
  }
  const start = lo + open.length + 1;
  return { text: `${text.slice(0, lo)}${open} ${picked} ${close}${text.slice(hi)}`, start, end: start + picked.length };
}

/** Move Line Up / Down (⌥↑ / ⌥↓): swaps the selected lines with the line above (dir -1) or below (dir 1). */
export function moveLines(/** @type {string} */ text, /** @type {Range} */ sel, /** @type {number} */ dir) {
  const { lines, starts } = layout(text);
  const max = lastRealLine(text, lines);
  const { first } = linesCovered(starts, sel);
  const last = Math.min(linesCovered(starts, sel).last, max);
  if (last < first || (dir < 0 ? first === 0 : last >= max)) {
    return unchanged(text, sel);
  }
  const size = last - first + 1;
  const out = lines.slice();
  if (dir < 0) {
    const [above] = out.splice(first - 1, 1);
    out.splice(last, 0, above);
  } else {
    const [below] = out.splice(last + 1, 1);
    out.splice(first, 0, below);
  }
  return finish(starts, sel, out, (line, col) => {
    if (line >= first && line <= last) {
      return { line: line + Math.sign(dir), col };
    }
    if (dir < 0 && line === first - 1) {
      return { line: line + size, col };
    }
    if (dir > 0 && line === last + 1) {
      return { line: line - size, col };
    }
    return { line, col };
  });
}

/** Copy Line Up / Down (⇧⌥↑ / ⇧⌥↓): duplicates the selected lines; the selection lands on the new copy. */
export function copyLines(/** @type {string} */ text, /** @type {Range} */ sel, /** @type {number} */ dir) {
  const { lines, starts } = layout(text);
  const { first } = linesCovered(starts, sel);
  const last = Math.min(linesCovered(starts, sel).last, lastRealLine(text, lines));
  if (last < first) {
    return unchanged(text, sel);
  }
  const block = lines.slice(first, last + 1);
  const size = block.length;
  const out = [...lines.slice(0, last + 1), ...block, ...lines.slice(last + 1)];
  // Down: the copy sits below the original. Up: the copy takes the block's place and the original moves down.
  return finish(starts, sel, out, (line, col) => {
    const moves = dir > 0 ? line >= first : line > last;
    return { line: moves ? line + size : line, col };
  });
}

/** Delete Line (⇧⌘K): removes the selected lines; the cursor goes to the start of the line that follows. */
export function deleteLines(/** @type {string} */ text, /** @type {Range} */ sel) {
  const { lines, starts } = layout(text);
  let { first, last } = linesCovered(starts, sel);
  // On the empty line after a final "\n", delete the line before it so the file keeps its final newline.
  if (text.endsWith(LINE_BREAK) && last === lines.length - 1 && first > 0) {
    first -= 1;
    last -= 1;
  }
  const out = [...lines.slice(0, first), ...lines.slice(last + 1)];
  if (!out.length) {
    out.push("");
  }
  const line = Math.min(first, out.length - 1);
  return finish(starts, sel, out, () => ({ line, col: 0 }));
}

// A line without its CR.
const body = (/** @type {string} */ line) => (line.endsWith("\r") ? line.slice(0, -1) : line);

/** Join Lines (⌃J): joins the selected lines (or the cursor's line and the next) with one space. */
export function joinLines(/** @type {string} */ text, /** @type {Range} */ sel) {
  const { lines, starts } = layout(text);
  const { first, last: covered } = linesCovered(starts, sel);
  const last = Math.min(Math.max(covered, first + 1), lastRealLine(text, lines));
  if (last <= first) {
    return unchanged(text, sel);
  }
  let merged = body(lines[first]);
  let joinCol = 0;
  for (let i = first + 1; i <= last; i++) {
    const head = merged.replace(/\s+$/, "");
    const tail = body(lines[i]).replace(/^\s+/, "");
    const gap = head && tail ? " " : "";
    if (i === first + 1) {
      joinCol = head.length + gap.length;
    }
    merged = head + gap + tail;
  }
  merged += lines[last].endsWith("\r") ? "\r" : "";
  const out = [...lines.slice(0, first), merged, ...lines.slice(last + 1)];
  return finish(starts, sel, out, (line, col) => {
    if (line < first) {
      return { line, col };
    }
    if (line <= last) {
      return { line: first, col: joinCol };
    }
    return { line: line - (last - first), col };
  });
}

// Leading characters one outdent removes: a tab, or up to one unit of spaces.
/** @param {string} line @param {string} unit */
function outdentWidth(line, unit) {
  if (line.startsWith("\t")) {
    return 1;
  }
  let width = 0;
  while (width < Math.max(1, unit.length) && line[width] === " ") {
    width++;
  }
  return width;
}

/** Indent Line / Outdent Line (⌘] / ⌘[): adds or removes one indent `unit` ("\t" or spaces) on each selected line. */
export function indentLines(/** @type {string} */ text, /** @type {Range} */ sel, /** @type {string} */ unit, /** @type {number} */ dir) {
  const { lines, starts } = layout(text);
  const { first } = linesCovered(starts, sel);
  const last = Math.min(linesCovered(starts, sel).last, lastRealLine(text, lines));
  if (last < first) {
    return unchanged(text, sel);
  }
  const out = lines.slice();
  /** @type {Map<number, number>} */
  const delta = new Map();
  for (let i = first; i <= last; i++) {
    if (dir > 0) {
      out[i] = unit + lines[i];
      delta.set(i, unit.length);
    } else {
      const width = outdentWidth(lines[i], unit);
      out[i] = lines[i].slice(width);
      delta.set(i, -width);
    }
  }
  return finish(starts, sel, out, (line, col) => ({ line, col: Math.max(0, col + (delta.get(line) ?? 0)) }));
}

/** Transform to Uppercase / Lowercase / Title Case on the selection. */
export function transformCase(/** @type {string} */ text, /** @type {Range} */ sel, /** @type {"upper" | "lower" | "title"} */ mode) {
  const lo = Math.min(sel.start, sel.end);
  const hi = Math.max(sel.start, sel.end);
  if (lo === hi) {
    return unchanged(text, sel);
  }
  const picked = text.slice(lo, hi);
  let next = picked.toLowerCase();
  if (mode === "upper") {
    next = picked.toUpperCase();
  } else if (mode === "title") {
    next = picked.replace(TITLE_WORD, (_match, before, letter) => before + letter.toUpperCase());
  }
  return { text: text.slice(0, lo) + next + text.slice(hi), start: lo, end: lo + next.length };
}

/** Sort Lines Ascending / Descending: sorts the selected lines by UTF-16 code units, like VS Code. */
export function sortLines(/** @type {string} */ text, /** @type {Range} */ sel, descending = false) {
  const { lines, starts } = layout(text);
  const { first } = linesCovered(starts, sel);
  const last = Math.min(linesCovered(starts, sel).last, lastRealLine(text, lines));
  if (last <= first) {
    return unchanged(text, sel);
  }
  const block = lines.slice(first, last + 1).sort((a, b) => {
    if (a === b) {
      return 0;
    }
    return (a < b) === !descending ? -1 : 1;
  });
  return finish(starts, sel, [...lines.slice(0, first), ...block, ...lines.slice(last + 1)], keep);
}

/** Expand Line Selection (⌘L): selects whole lines with their line breaks. Again on the same lines, it adds the next line. */
export function expandLineSelection(/** @type {string} */ text, /** @type {Range} */ sel) {
  const { lines, starts } = layout(text);
  const lo = Math.min(sel.start, sel.end);
  const hi = Math.max(sel.start, sel.end);
  const { first, last: covered } = linesCovered(starts, sel);
  const lastLine = lastRealLine(text, lines);
  const lineEnd = (/** @type {number} */ line) => (line + 1 < lines.length ? starts[line + 1] : text.length);
  const whole = lo === starts[first] && hi === lineEnd(covered);
  const last = whole ? Math.min(covered + 1, lastLine) : Math.min(covered, lastLine);
  return { text, start: starts[first], end: lineEnd(last) };
}

/** Insert Line Below (⌘↵) / Insert Line Above (⌘⇧↵): adds an empty line that keeps the indent, and puts the cursor on it. */
export function insertLine(/** @type {string} */ text, /** @type {Range} */ sel, /** @type {number} */ dir) {
  const { lines, starts } = layout(text);
  const { first, last } = linesCovered(starts, sel);
  const at = dir > 0 ? last : first;
  const indent = lines[at].match(LEADING_SPACE)?.[0] ?? "";
  const fresh = indent + (lines[at].endsWith("\r") ? "\r" : "");
  const index = dir > 0 ? at + 1 : at;
  const out = [...lines.slice(0, index), fresh, ...lines.slice(index)];
  const cursor = offsetOf(out, index, indent.length);
  return { text: out.join(LINE_BREAK), start: cursor, end: cursor };
}

/** Delete Duplicate Lines: keeps the first copy of each line in the selected lines (the whole file without a selection). */
export function deleteDuplicateLines(/** @type {string} */ text, /** @type {Range} */ sel) {
  const { lines, starts } = layout(text);
  const max = lastRealLine(text, lines);
  const picked = sel.start === sel.end ? { first: 0, last: max } : linesCovered(starts, sel);
  const last = Math.min(picked.last, max);
  const seen = new Set();
  const kept = [];
  for (let i = 0; i < lines.length; i++) {
    const inRange = i >= picked.first && i <= last;
    if (inRange && seen.has(body(lines[i]))) {
      continue;
    }
    seen.add(body(lines[i]));
    kept.push(lines[i]);
  }
  if (kept.length === lines.length) {
    return unchanged(text, sel);
  }
  const cursor = offsetOf(kept, Math.min(picked.first, kept.length - 1), 0);
  return { text: kept.join(LINE_BREAK), start: cursor, end: cursor };
}

/** Reverse Lines: reverses the order of the selected lines. */
export function reverseLines(/** @type {string} */ text, /** @type {Range} */ sel) {
  const { lines, starts } = layout(text);
  const { first, last: covered } = linesCovered(starts, sel);
  const last = Math.min(covered, lastRealLine(text, lines));
  if (last <= first) {
    return unchanged(text, sel);
  }
  const out = [...lines.slice(0, first), ...lines.slice(first, last + 1).toReversed(), ...lines.slice(last + 1)];
  return finish(starts, sel, out, (line, col) => (line >= first && line <= last ? { line: first + last - line, col } : { line, col }));
}

/** Transpose Characters (⌃T): swaps the character before the cursor with the one after it, and moves the cursor right. At the line end, swaps the last two. */
export function transposeCharacters(/** @type {string} */ text, /** @type {Range} */ sel) {
  if (sel.start !== sel.end) {
    return unchanged(text, sel);
  }
  const { lines, starts } = layout(text);
  const { line, col } = locate(starts, sel.start);
  const content = body(lines[line]);
  const at = Math.min(col, content.length);
  // Split into code points, not UTF-16 units, so a surrogate pair swaps as one character and never
  // turns into two lone surrogates. `cp` is the caret's code-point index (a caret inside a pair snaps
  // to before the pair).
  const chars = Array.from(content);
  if (at === 0 || chars.length < 2) {
    return unchanged(text, sel);
  }
  let cp = 0;
  let units = 0;
  while (cp < chars.length && units + chars[cp].length <= at) {
    units += chars[cp].length;
    cp++;
  }
  const atEnd = at === content.length;
  if (atEnd) {
    [chars[chars.length - 2], chars[chars.length - 1]] = [chars[chars.length - 1], chars[chars.length - 2]];
  } else if (cp === 0) {
    return unchanged(text, sel); // a caret inside the first surrogate pair: nothing to swap before it
  } else {
    [chars[cp - 1], chars[cp]] = [chars[cp], chars[cp - 1]];
  }
  const out = lines.slice();
  out[line] = chars.join("") + lines[line].slice(content.length);
  // The caret moves one character (code point) to the right; count the swapped line in code units.
  let cursorUnits = at;
  if (!atEnd) {
    cursorUnits = 0;
    for (let index = 0; index <= cp; index++) {
      cursorUnits += chars[index].length;
    }
  }
  const cursor = starts[line] + Math.min(content.length, cursorUnits);
  return { text: out.join(LINE_BREAK), start: cursor, end: cursor };
}

/** Delete All Left (⌘⌫) / Delete All Right: removes the selection, or the text from the cursor to the line's start or end. At a line end or start, removes the line break instead. */
export function deleteAllSide(/** @type {string} */ text, /** @type {Range} */ sel, /** @type {number} */ dir) {
  const lo = Math.min(sel.start, sel.end);
  const hi = Math.max(sel.start, sel.end);
  const remove = (/** @type {number} */ from, /** @type {number} */ to) => ({ text: text.slice(0, from) + text.slice(to), start: from, end: from });
  if (lo !== hi) {
    return remove(lo, hi);
  }
  const { lines, starts } = layout(text);
  const { line } = locate(starts, lo);
  const lineStart = starts[line];
  const lineEnd = lineStart + body(lines[line]).length;
  if (dir < 0) {
    if (lo > lineStart) {
      return remove(lineStart, lo);
    }
    if (line === 0) {
      return unchanged(text, sel);
    }
    // Join with the line above: drop the whole line break, the "\r" too in a CRLF file.
    const from = lineStart >= 2 && text[lineStart - 2] === "\r" ? lineStart - 2 : lineStart - 1;
    return remove(from, lineStart);
  }
  if (lo < lineEnd) {
    return remove(lo, lineEnd);
  }
  return line < lines.length - 1 ? remove(lo, starts[line + 1]) : unchanged(text, sel);
}

/** Duplicate Selection: copies the selected text right after it and selects the copy. Without a selection, duplicates the line like Copy Line Down. */
export function duplicateSelection(/** @type {string} */ text, /** @type {Range} */ sel) {
  const lo = Math.min(sel.start, sel.end);
  const hi = Math.max(sel.start, sel.end);
  if (lo === hi) {
    return copyLines(text, sel, 1);
  }
  const copy = text.slice(lo, hi);
  return { text: text.slice(0, hi) + copy + text.slice(hi), start: hi, end: hi + copy.length };
}

/** Transform to Snake Case / Kebab Case / Camel Case: rewrites the selected text, or the word at the cursor, as one identifier. */
export function transformWords(/** @type {string} */ text, /** @type {Range} */ sel, /** @type {"snake" | "kebab" | "camel"} */ mode) {
  const range = sel.start === sel.end ? wordAt(text, sel.start) : { start: Math.min(sel.start, sel.end), end: Math.max(sel.start, sel.end) };
  if (!range) {
    return unchanged(text, sel);
  }
  const words = text.slice(range.start, range.end)
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, "$1 $2")
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, "$1 $2")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((word) => word.toLowerCase());
  if (!words.length) {
    return unchanged(text, sel);
  }
  let next = words.join(mode === "snake" ? "_" : "-");
  if (mode === "camel") {
    next = words.map((word, i) => (i === 0 ? word : word[0].toUpperCase() + word.slice(1))).join("");
  }
  return { text: text.slice(0, range.start) + next + text.slice(range.end), start: range.start, end: range.start + next.length };
}

/** Trim Trailing Whitespace: removes spaces and tabs at the end of every line in the file. */
export function trimTrailingWhitespace(/** @type {string} */ text, /** @type {Range} */ sel) {
  const { lines, starts } = layout(text);
  const out = lines.map((line) => line.replace(/[ \t]+(\r?)$/, "$1"));
  if (out.every((line, i) => line === lines[i])) {
    return unchanged(text, sel);
  }
  return finish(starts, sel, out, (line, col) => ({ line, col: Math.min(col, out[line].length) }));
}

// The word around offset, or null between two non-word characters.
/** @param {string} text @param {number} offset */
function wordAt(text, offset) {
  const left = text.slice(0, offset).match(WORD_LEFT)?.[0].length ?? 0;
  const right = text.slice(offset).match(WORD_RIGHT)?.[0].length ?? 0;
  return left || right ? { start: offset - left, end: offset + right } : null;
}

// Insides of the (), [] and {} pairs around [lo, hi]. Brackets in strings and comments count too.
/** @param {string} text @param {number} lo @param {number} hi */
function bracketInsides(text, lo, hi) {
  const open = [];
  const insides = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (OPENERS[ch]) {
      open.push(i);
    } else if (CLOSERS.has(ch) && open.length) {
      const at = /** @type {number} */ (open.pop());
      if (OPENERS[text[at]] === ch && at < lo && i >= hi) {
        insides.push({ start: at + 1, end: i });
      }
    }
  }
  return insides;
}

/** The next larger selection: word, bracket insides, line, line with its break, whole text. Null at the top. */
export function expandRange(/** @type {string} */ text, /** @type {Range} */ range) {
  const lo = Math.min(range.start, range.end);
  const hi = Math.max(range.start, range.end);
  const lineStart = lo === 0 ? 0 : text.lastIndexOf(LINE_BREAK, lo - 1) + 1;
  const breakAt = text.indexOf(LINE_BREAK, lo);
  const lineEnd = breakAt === -1 ? text.length : breakAt;
  const contentEnd = lineEnd > lineStart && text[lineEnd - 1] === "\r" ? lineEnd - 1 : lineEnd;
  const candidates = [
    wordAt(text, lo),
    ...bracketInsides(text, lo, hi),
    { start: lineStart, end: contentEnd },
    { start: lineStart, end: breakAt === -1 ? text.length : breakAt + 1 },
    { start: 0, end: text.length },
  ];
  let best = null;
  for (const candidate of candidates) {
    const larger = candidate && candidate.start <= lo && candidate.end >= hi && (candidate.start < lo || candidate.end > hi);
    if (larger && (!best || candidate.end - candidate.start < best.end - best.start)) {
      best = candidate;
    }
  }
  return best;
}

const sameRange = (/** @type {Range | null} */ a, /** @type {Range} */ b) => Boolean(a && a.start === b.start && a.end === b.end);

/** Expand Selection (⌃⇧⌘→). `state` remembers the earlier ranges so Shrink Selection can walk back. */
export function expandSelection(/** @type {string} */ text, /** @type {Range} */ range, /** @type {ExpandState | null} */ state = null) {
  const next = expandRange(text, range);
  if (!next) {
    return { range, state: state ?? { at: null, stack: [] } };
  }
  const stack = state && sameRange(state.at, range) ? state.stack : [];
  return { range: next, state: { at: next, stack: [...stack, { start: Math.min(range.start, range.end), end: Math.max(range.start, range.end) }] } };
}

/** Shrink Selection (⌃⇧⌘←): goes back to the range before the last expansion, while the selection is unchanged. */
export function shrinkSelection(/** @type {string} */ _text, /** @type {Range} */ range, /** @type {ExpandState | null} */ state = null) {
  if (!state || !state.stack.length || !sameRange(state.at, range)) {
    return { range, state: { at: null, stack: [] } };
  }
  const previous = state.stack[state.stack.length - 1];
  return { range: previous, state: { at: previous, stack: state.stack.slice(0, -1) } };
}

const isHigh = (/** @type {number} */ code) => code >= HIGH_SURROGATE_MIN && code <= HIGH_SURROGATE_MAX;
const isLow = (/** @type {number} */ code) => code >= LOW_SURROGATE_MIN && code <= LOW_SURROGATE_MAX;

/** The one span to replace to turn `before` into `after`: { start, end } in before, and the text to insert. */
export function diffSpan(/** @type {string} */ before, /** @type {string} */ after) {
  const max = Math.min(before.length, after.length);
  let head = 0;
  while (head < max && before[head] === after[head]) {
    head++;
  }
  if (head > 0 && head < before.length && isHigh(before.charCodeAt(head - 1))) {
    head--;
  }
  let tail = 0;
  while (tail < max - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) {
    tail++;
  }
  if (tail > 0 && tail < before.length - head && isLow(before.charCodeAt(before.length - tail))) {
    tail--;
  }
  return { start: head, end: before.length - tail, insert: after.slice(head, after.length - tail) };
}

/** @param {string} initial */
export function trackEditorChanges(initial) {
  let previous = initial;
  let applying = false;
  return {
    /** @param {() => string} edit */
    apply(edit) {
      applying = true;
      try {
        previous = edit();
        return previous;
      } finally {
        applying = false;
      }
    },
    /** @param {string} text */
    consume(text) {
      if (applying || text === previous) {
        return null;
      }
      const before = previous;
      previous = text;
      return before;
    },
  };
}

/** Returns an edit that inserts the matching closer after a newly typed opener. */
export function autoCloseEdit(/** @type {string} */ before, /** @type {string} */ after) {
  const span = diffSpan(before, after);
  if (!span.insert || span.insert.length !== 1) {
    return null;
  }
  const closer = OPENERS[span.insert];
  if (!closer || after.slice(span.start + 1).startsWith(closer)) {
    return null;
  }
  return { text: `${after.slice(0, span.start + 1)}${closer}${after.slice(span.start + 1)}`, start: span.start + 1, end: span.start + 1 };
}

// Formatters run as `sh -c <script> herdr-vscode-format <text> <rel>` in the file's repo: $1 is the text,
// $2 the path for config lookup. Exit 127 means the tool is not installed.
export const FORMAT_MISSING = 127;
/** Bigger texts do not fit in one command argument. */
export const FORMAT_MAX_CHARS = 200000;
const PRETTIER = 'B=node_modules/.bin/prettier; [ -x "$B" ] || B=prettier; command -v "$B" >/dev/null 2>&1 || exit 127; printf %s "$1" | "$B" --stdin-filepath "$2"';
const PYTHON = 'if command -v ruff >/dev/null 2>&1; then printf %s "$1" | ruff format -q --stdin-filename "$2" -; elif command -v black >/dev/null 2>&1; then printf %s "$1" | black -q --stdin-filename "$2" -; else exit 127; fi';
const GOFMT = 'command -v gofmt >/dev/null 2>&1 || exit 127; printf %s "$1" | gofmt';
const RUSTFMT = 'command -v rustfmt >/dev/null 2>&1 || exit 127; printf %s "$1" | rustfmt --edition 2021 --emit stdout';
/** Formatters by id: the values of editor.defaultFormatter. "auto" picks the formatter by extension. */
/** @type {Record<string, { name: string, script: string }>} */
const FORMATTER_BY_ID = {
  prettier: { name: "prettier", script: PRETTIER },
  python: { name: "ruff or black", script: PYTHON },
  gofmt: { name: "gofmt", script: GOFMT },
  rustfmt: { name: "rustfmt", script: RUSTFMT },
};
/** @type {Record<string, { name: string, script: string }>} */
const FORMATTERS = {};
const formattersFor = (/** @type {string} */ exts, /** @type {{ name: string, script: string }} */ formatter) => exts.split(" ").forEach((ext) => {
  FORMATTERS[ext] = formatter;
});
formattersFor("js jsx mjs cjs ts tsx mts cts json jsonc json5 css scss less html htm vue md markdown mdx yml yaml graphql gql", FORMATTER_BY_ID.prettier);
formattersFor("py pyi", FORMATTER_BY_ID.python);
formattersFor("go", FORMATTER_BY_ID.gofmt);
formattersFor("rs", FORMATTER_BY_ID.rustfmt);

/** Lowercase extension of a file name, or "". */
function extensionOf(/** @type {string} */ rel) {
  const name = rel.split("/").pop()?.toLowerCase() ?? "";
  return name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : "";
}

/** Glob match for a files.associations pattern: "*" and "?" match within a name; a pattern with "/" matches the whole path. */
function globMatches(/** @type {string} */ pattern, /** @type {string} */ rel) {
  const subject = pattern.includes("/") ? rel : rel.split("/").pop() ?? "";
  const source = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*").replace(/\?/g, "[^/]");
  return new RegExp(`^${source}$`, "i").test(subject);
}

/** The language (extension) a files.associations entry maps the file to, lowercase, or null. */
function associatedLanguage(/** @type {string} */ rel, /** @type {Record<string, unknown>} */ associations) {
  for (const [pattern, language] of Object.entries(associations ?? {})) {
    if (typeof language === "string" && globMatches(pattern, rel)) {
      return language.trim().replace(/^\./, "").toLowerCase();
    }
  }
  return null;
}

/**
 * The formatter for a file: { name, script }, or null. editor.defaultFormatter (not "auto") wins for every file;
 * otherwise the file's language (files.associations, else its extension) picks it.
 */
export function formatterFor(/** @type {string} */ rel, { defaultFormatter = "auto", associations = {} } = {}) {
  if (FORMATTER_BY_ID[defaultFormatter]) {
    return FORMATTER_BY_ID[defaultFormatter];
  }
  return FORMATTERS[associatedLanguage(rel, associations) ?? extensionOf(rel)] ?? null;
}

/** Reads a formatter run: { status: "ok", text } | { status: "missing" } | { status: "error", error }. */
export function formatResult(/** @type {{ code: number, stdout: string, stderr: string } | null} */ result, /** @type {string} */ text, /** @type {string} */ name) {
  if (!result) {
    return { status: "error", error: `${name} did not run.` };
  }
  if (result.code === FORMAT_MISSING) {
    return { status: "missing" };
  }
  if (result.code !== 0 || (!result.stdout && text)) {
    return { status: "error", error: (result.stderr ?? "").trim() || `${name} failed (exit ${result.code}).` };
  }
  return { status: "ok", text: result.stdout };
}

/**
 * What the palette command File: Edit / Stop Editing does in one viewer. The command reaches every open file viewer,
 * so only the viewer whose pane has the focus acts: it stops when it is editing and starts when it is not.
 * @param {{ focusedPane: string | null | undefined, viewerPane: string | null | undefined, editing: boolean }} state
 * @returns {"start" | "stop" | "ignore"}
 */
export function fileEditCommandAction({ focusedPane, viewerPane, editing }) {
  if (!focusedPane || !viewerPane || focusedPane !== viewerPane) {
    return "ignore";
  }
  return editing ? "stop" : "start";
}
