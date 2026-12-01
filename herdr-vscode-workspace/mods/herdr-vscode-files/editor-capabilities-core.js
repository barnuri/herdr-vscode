/** @typedef {{ start: number, end: number }} Range */
/** @typedef {{ anchor: number, active: number }} Selection */
/** @typedef {{ index: number, start: number, end: number, text: string }} Tabstop */

const BRACKETS = /** @type {const} */ ({ "(": ")", "[": "]", "{": "}" });
const CLOSERS = new Set(Object.values(BRACKETS));
const WORD = /[\p{L}\p{N}_]/u;
function markedUnicode(character) {
  const codePoint = character.codePointAt(0) ?? 0;
  return codePoint > 0x7f || (codePoint < 0x20 && codePoint !== 0x09 && codePoint !== 0x0a && codePoint !== 0x0d) || codePoint === 0x7f;
}

function clamp(/** @type {number} */ value, /** @type {number} */ length) {
  return Math.max(0, Math.min(length, Math.trunc(Number.isFinite(value) ? value : 0)));
}

function selectionFrom(/** @type {Selection | Range} */ selection, /** @type {number} */ length) {
  if ("anchor" in selection) {
    return { anchor: clamp(selection.anchor, length), active: clamp(selection.active, length) };
  }
  return { anchor: clamp(selection.start, length), active: clamp(selection.end, length) };
}

/** @param {(Selection | Range)[]} selections @param {number} length */
export function normalizeSelections(selections, length) {
  const normalized = selections.map((selection) => selectionFrom(selection, length));
  normalized.sort((left, right) => Math.min(left.anchor, left.active) - Math.min(right.anchor, right.active));
  const result = [];
  for (const selection of normalized) {
    const previous = result.at(-1);
    const start = Math.min(selection.anchor, selection.active);
    const end = Math.max(selection.anchor, selection.active);
    const previousEnd = previous ? Math.max(previous.anchor, previous.active) : -1;
    if (previous && start <= previousEnd) {
      if (end > previousEnd) {
        previous.active = end;
      }
      continue;
    }
    result.push(selection);
  }
  return result;
}

/** @param {string} text @param {Selection[]} selections @param {string} insert */
export function applyMultiSelectionEdit(text, selections, insert) {
  const normalized = normalizeSelections(selections, text.length);
  const edits = normalized.map((selection) => ({ start: Math.min(selection.anchor, selection.active), end: Math.max(selection.anchor, selection.active) })).sort((left, right) => right.start - left.start);
  let output = text;
  const next = [];
  let shift = 0;
  for (const edit of edits.toReversed()) {
    output = output.slice(0, edit.start) + insert + output.slice(edit.end);
    next.push({ anchor: edit.start + shift + insert.length, active: edit.start + shift + insert.length });
    shift += insert.length - (edit.end - edit.start);
  }
  return { text: output, selections: next };
}

/** @param {string} text @param {string} needle @param {{ wholeWord?: boolean, caseSensitive?: boolean }} [options] */
export function occurrenceRanges(text, needle, options = {}) {
  if (!needle) {
    return [];
  }
  const source = options.caseSensitive === false ? text.toLocaleLowerCase() : text;
  const target = options.caseSensitive === false ? needle.toLocaleLowerCase() : needle;
  const ranges = [];
  let at = 0;
  while ((at = source.indexOf(target, at)) !== -1) {
    const end = at + needle.length;
    if (!options.wholeWord || ((!at || !WORD.test(text[at - 1])) && (end === text.length || !WORD.test(text[end])))) {
      ranges.push({ start: at, end });
    }
    at += Math.max(1, needle.length);
  }
  return ranges;
}

/** @param {string} text @param {{ line: number, column: number }} anchor @param {{ line: number, column: number }} active */
export function boxSelectionRanges(text, anchor, active) {
  const lines = text.split("\n");
  const first = Math.max(0, Math.min(anchor.line, active.line));
  const last = Math.min(lines.length - 1, Math.max(anchor.line, active.line));
  const left = Math.max(0, Math.min(anchor.column, active.column));
  const right = Math.max(left, Math.max(anchor.column, active.column));
  const ranges = [];
  let offset = 0;
  for (let line = 0; line < lines.length; line++) {
    const content = lines[line].endsWith("\r") ? lines[line].slice(0, -1) : lines[line];
    if (line >= first && line <= last) {
      const start = offset + Math.min(left, content.length);
      const end = offset + Math.min(right, content.length);
      ranges.push({ start, end });
    }
    offset += lines[line].length + 1;
  }
  return ranges;
}

/** @param {string} text @param {number} offset */
export function bracketPairAt(text, offset) {
  const caret = clamp(offset, text.length);
  const character = text[caret] ?? text[caret - 1];
  const at = text[caret] && (BRACKETS[text[caret]] || CLOSERS.has(text[caret])) ? caret : Math.max(0, caret - 1);
  const stack = [];
  let pending = null;
  for (let index = 0; index < text.length; index++) {
    const current = text[index];
    if (BRACKETS[current]) {
      stack.push({ char: current, index });
    } else if (CLOSERS.has(current)) {
      const open = stack.pop();
      if (open && BRACKETS[open.char] === current && (open.index === at || index === at)) {
        pending = { open: open.index, close: index, depth: stack.length, inner: { start: open.index + 1, end: index }, outer: { start: open.index, end: index + 1 } };
      }
    }
  }
  if (!pending && character === BRACKETS[character]) {
    return null;
  }
  return pending;
}

/** @param {string} text */
export function bracketDecorationDescriptors(text) {
  const descriptors = [];
  const stack = [];
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (BRACKETS[char]) {
      stack.push({ char, index });
    } else if (CLOSERS.has(char)) {
      const open = stack.pop();
      if (open && BRACKETS[open.char] === char) {
        descriptors.push({ kind: "bracket-pair", range: { start: open.index, end: open.index + 1 }, depth: stack.length });
        descriptors.push({ kind: "bracket-pair", range: { start: index, end: index + 1 }, depth: stack.length });
      }
    }
  }
  return descriptors.sort((left, right) => left.range.start - right.range.start);
}

/** @param {string} text @param {string} needle @param {{ wholeWord?: boolean, caseSensitive?: boolean, activeRange?: Range }} [options] */
export function occurrenceDecorationDescriptors(text, needle, options = {}) {
  const active = options.activeRange;
  return occurrenceRanges(text, needle, options).map((range) => ({
    kind: "occurrence",
    range,
    active: Boolean(active && range.start === active.start && range.end === active.end),
  }));
}

/** @param {string} text */
export function unicodeDecorationDescriptors(text) {
  const descriptors = [];
  let index = 0;
  for (const character of text) {
    if (markedUnicode(character)) {
      descriptors.push({ kind: "unicode", range: { start: index, end: index + character.length }, codePoint: character.codePointAt(0), value: character });
    }
    index += character.length;
  }
  return descriptors;
}

/** @param {string} text @param {number} [tabSize] */
export function indentGuideDescriptors(text, tabSize = 4) {
  const lines = text.split("\n");
  const guides = [];
  let offset = 0;
  for (let line = 0; line < lines.length; line++) {
    let columns = 0;
    for (const char of lines[line]) {
      if (char === " ") {
        columns += 1;
      } else if (char === "\t") {
        columns += tabSize - (columns % tabSize);
      } else {
        break;
      }
    }
    for (let level = 1; level * tabSize <= columns; level++) {
      guides.push({ kind: "indent-guide", line, start: offset, column: level * tabSize, depth: level });
    }
    offset += lines[line].length + 1;
  }
  return guides;
}

/** @param {string} text @param {Range} visibleRange @param {number} [maxContexts] */
export function stickyScrollContext(text, visibleRange, maxContexts = 3) {
  const contexts = [];
  const lines = text.split("\n");
  let offset = 0;
  for (let line = 0; line < lines.length; line++) {
    const end = offset + lines[line].length;
    if (offset >= visibleRange.start && offset <= visibleRange.end && /^[\t ]*[^\s].*[{[:(]?\s*$/.test(lines[line].replace(/\r$/, ""))) {
      contexts.push({ line, range: { start: offset, end }, text: lines[line].replace(/\r$/, "") });
    }
    offset = end + 1;
  }
  return contexts.slice(0, maxContexts);
}

/** @param {string} text @param {{ width: number, height: number, lineHeight?: number }} options */
export function minimapModel(text, options) {
  const lines = text.split("\n");
  const lineHeight = Math.max(1, options.lineHeight ?? 2);
  const visibleLines = Math.max(0, Math.floor(options.height / lineHeight));
  return {
    width: Math.max(0, options.width),
    height: Math.max(0, options.height),
    lineHeight,
    totalLines: lines.length,
    visibleLines,
    rows: lines.slice(0, visibleLines).map((line, index) => ({ line: index, density: line.replace(/\s/g, "").length / Math.max(1, line.length) })),
  };
}

/** @param {string} text @param {Range} range @param {string} insert */
export function applyOvertype(text, range, insert) {
  const start = clamp(Math.min(range.start, range.end), text.length);
  const end = clamp(Math.max(range.start, range.end), text.length);
  if (start !== end) {
    return { text: text.slice(0, start) + insert + text.slice(end), start: start + insert.length, end: start + insert.length };
  }
  const available = text.slice(start).search(/[\r\n]/);
  const replaceEnd = available === -1 ? text.length : start + available;
  const overtyped = Math.min(insert.length, replaceEnd - start);
  return { text: text.slice(0, start) + insert + text.slice(start + overtyped), start: start + insert.length, end: start + insert.length };
}

/** @param {string} snippet */
export function parseSnippet(snippet) {
  const tokens = [];
  const pattern = /\$\{(\d+)(?::([^}]*))?\}|\$(\d+)/g;
  let end = 0;
  for (const match of snippet.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > end) {
      tokens.push({ type: "text", value: snippet.slice(end, index) });
    }
    tokens.push({ type: "tabstop", index: Number(match[1] ?? match[3]), value: match[2] ?? "" });
    end = index + match[0].length;
  }
  if (end < snippet.length) {
    tokens.push({ type: "text", value: snippet.slice(end) });
  }
  return tokens;
}

/** @param {string} snippet @param {Record<number, string>} [values] */
export function expandSnippet(snippet, values = {}) {
  let text = "";
  /** @type {Tabstop[]} */
  const tabstops = [];
  for (const token of parseSnippet(snippet)) {
    const value = token.type === "text" ? token.value : values[token.index] ?? token.value;
    const start = text.length;
    text += value;
    if (token.type === "tabstop") {
      tabstops.push({ index: token.index, start, end: start + value.length, text: value });
    }
  }
  tabstops.sort((left, right) => (left.index === 0 ? Infinity : left.index) - (right.index === 0 ? Infinity : right.index) || left.start - right.start);
  return { text, tabstops };
}

/** @param {string} abbreviation */
export function parseEmmetAbbreviation(abbreviation) {
  const match = /^([a-zA-Z][\w:-]*)(?:#([\w-]+))?((?:\.[\w-]+)*)?(?:\{([^{}]*)\})?((?:\*\d+)?)$/.exec(abbreviation.trim());
  if (!match) {
    throw new SyntaxError(`Invalid Emmet abbreviation: ${abbreviation}`);
  }
  return {
    tag: match[1],
    id: match[2] ?? null,
    classes: match[3] ? match[3].slice(1).split(".") : [],
    text: match[4] ?? "",
    repeat: match[5] ? Number(match[5].slice(1)) : 1,
  };
}

/** @param {string} abbreviation */
export function expandEmmetAbbreviation(abbreviation) {
  const parsed = parseEmmetAbbreviation(abbreviation);
  const attributes = [parsed.id ? ` id="${parsed.id}"` : "", parsed.classes.length ? ` class="${parsed.classes.join(" ")}"` : ""].join("");
  const single = `<${parsed.tag}${attributes}>${parsed.text || "$1"}</${parsed.tag}>`;
  return expandSnippet(Array.from({ length: parsed.repeat }, () => single).join(""));
}

/** @param {string} text @param {{ spaces?: string, tabs?: string, lineEnd?: string, enabled?: boolean }} [options] */
export function whitespaceMarkDescriptors(text, options = {}) {
  if (options.enabled === false) {
    return [];
  }
  const descriptors = [];
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === " ") {
      descriptors.push({ kind: "whitespace", type: "space", mark: options.spaces ?? "·", range: { start: index, end: index + 1 } });
    } else if (char === "\t") {
      descriptors.push({ kind: "whitespace", type: "tab", mark: options.tabs ?? "→", range: { start: index, end: index + 1 } });
    } else if (char === "\n") {
      descriptors.push({ kind: "whitespace", type: "line-end", mark: options.lineEnd ?? "↵", range: { start: index > 0 && text[index - 1] === "\r" ? index - 1 : index, end: index + 1 } });
    }
  }
  return descriptors;
}

/** @param {{ width: number, tabSize: number, rulers: number[] }} options */
export function rulerGuideLocations(options) {
  return options.rulers.filter((column) => column > 0 && Number.isFinite(column)).map((column) => ({ column: Math.trunc(column), x: Math.trunc(column) * options.width, tabSize: options.tabSize }));
}
