// Merge conflict blocks in a file's text, as VS Code's merge-conflict extension reads them:
// `<<<<<<<` current, optional `|||||||` base sections (diff3), `=======`, incoming, `>>>>>>>`.
// Offsets are UTF-16 code units, the same as the editor's selected_range(). Line numbers are 1-based.

const START = "<<<<<<<";
const BASE = "|||||||";
const SPLITTER = "=======";
const END = ">>>>>>>";

export const CURRENT = "current";
export const INCOMING = "incoming";
export const BOTH = "both";

// VS Code's code lens labels and command titles (category "Merge Conflict").
/** @type {Record<string, string>} */
export const ACCEPT_LABELS = { [CURRENT]: "Accept Current Change", [INCOMING]: "Accept Incoming Change", [BOTH]: "Accept Both Changes" };
/** @type {Record<string, string>} */
export const ACCEPT_ALL_LABELS = { [CURRENT]: "Accept All Current", [INCOMING]: "Accept All Incoming", [BOTH]: "Accept All Both" };

/** @typedef {{ start: number, end: number, line: number, header: string, content: string }} Section */
/**
 * @typedef {{ start: number, end: number, startLine: number, endLine: number,
 *   current: Section, base: Section[], incoming: Section, splitterLine: number }} Conflict
 */

// Each line as { start, end, next, text }: `end` before the line break, `next` after it, `text` without `\r`.
/** @param {string} text */
function linesOf(text) {
  const lines = [];
  let start = 0;
  while (start < text.length) {
    const lineBreak = text.indexOf("\n", start);
    const next = lineBreak < 0 ? text.length : lineBreak + 1;
    const end = lineBreak < 0 ? text.length : lineBreak;
    lines.push({ start, end, next, text: text.slice(start, end).replace(/\r$/, "") });
    start = next;
  }
  return lines;
}

/** @param {{ start: number, text: string }} line @param {number} index @param {string} marker */
function markerLine(line, index, marker) {
  return { start: line.start, line: index + 1, header: line.text.slice(marker.length).trim() };
}

/** @param {string} text @param {number} from @param {number} to */
const between = (text, from, to) => text.slice(from, to);

/**
 * Every complete conflict block, in order. Like VS Code, a start marker inside an open block stops
 * the scan (blocks after it are not trusted), and a block without `=======` is skipped.
 * @param {string} text
 * @returns {Conflict[]}
 */
export function parseConflicts(text) {
  const source = String(text ?? "");
  /** @type {Conflict[]} */
  const conflicts = [];
  const lines = linesOf(source);
  /** @type {{ start: any, bases: any[], splitter: any } | null} */
  let open = null;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (line.text.startsWith(START)) {
      if (open) {
        break;
      }
      open = { start: { ...markerLine(line, index, START), next: line.next }, bases: [], splitter: null };
    } else if (open && !open.splitter && line.text.startsWith(BASE)) {
      open.bases.push({ ...markerLine(line, index, BASE), next: line.next });
    } else if (open && !open.splitter && line.text === SPLITTER) {
      open.splitter = { line: index + 1, start: line.start, next: line.next };
    } else if (open && line.text.startsWith(END)) {
      if (open.splitter) {
        conflicts.push(blockOf(source, open, { ...markerLine(line, index, END), next: line.next }));
      }
      open = null;
    }
  }
  return conflicts;
}

/** @param {string} source @param {any} open @param {any} end @returns {Conflict} */
function blockOf(source, open, end) {
  const { start, bases, splitter } = open;
  const currentEnd = bases.length ? bases[0].start : splitter.start;
  const base = bases.map((/** @type {any} */ marker, /** @type {number} */ i) => {
    const to = i + 1 < bases.length ? bases[i + 1].start : splitter.start;
    return { start: marker.next, end: to, line: marker.line, header: marker.header, content: between(source, marker.next, to) };
  });
  return {
    start: start.start,
    end: end.next,
    startLine: start.line,
    endLine: end.line,
    current: { start: start.next, end: currentEnd, line: start.line, header: start.header, content: between(source, start.next, currentEnd) },
    base,
    incoming: { start: splitter.next, end: end.start, line: end.line, header: end.header, content: between(source, splitter.next, end.start) },
    splitterLine: splitter.line,
  };
}

/** @param {string} text */
export const hasConflicts = (text) => parseConflicts(text).length > 0;

// The text that replaces the block for a choice. A block that ends the file without a line break
// keeps the file without a trailing line break.
/** @param {string} text @param {Conflict} conflict @param {string} choice */
export function resolution(text, conflict, choice) {
  /** @type {Record<string, string>} */
  const parts = { [CURRENT]: conflict.current.content, [INCOMING]: conflict.incoming.content, [BOTH]: conflict.current.content + conflict.incoming.content };
  const out = parts[choice];
  if (out === undefined) {
    throw new Error(`unknown conflict choice: ${choice}`);
  }
  const endsFile = conflict.end === text.length && !text.endsWith("\n");
  return endsFile ? out.replace(/\r?\n$/, "") : out;
}

// The text with one block resolved.
/** @param {string} text @param {Conflict} conflict @param {string} choice */
export function resolveConflict(text, conflict, choice) {
  return text.slice(0, conflict.start) + resolution(text, conflict, choice) + text.slice(conflict.end);
}

// The text with every block resolved the same way, and how many blocks changed.
/** @param {string} text @param {string} choice @returns {{ text: string, count: number }} */
export function resolveAll(text, choice) {
  const conflicts = parseConflicts(text);
  let out = text;
  // From the last block back, so earlier offsets stay valid.
  for (let i = conflicts.length - 1; i >= 0; i--) {
    out = resolveConflict(out, conflicts[i], choice);
  }
  return { text: out, count: conflicts.length };
}

// The block that holds the offset (from its start marker to its end marker line), or -1.
/** @param {Conflict[]} conflicts @param {number} offset */
export function conflictIndexAt(conflicts, offset) {
  return conflicts.findIndex((conflict) => offset >= conflict.start && offset < Math.max(conflict.end, conflict.start + 1));
}

// The same for a 1-based line number.
/** @param {Conflict[]} conflicts @param {number} line */
export function conflictIndexAtLine(conflicts, line) {
  return conflicts.findIndex((conflict) => line >= conflict.startLine && line <= conflict.endLine);
}

/**
 * Next or previous block from a position, wrapping around like VS Code's merge-conflict.next and
 * .previous: next is the first block that starts after the position, previous the last one that
 * starts before it. `at` is an offset, or a line with { lines: true }. Returns -1 without blocks.
 * @param {Conflict[]} conflicts @param {number} at @param {{ backward?: boolean, lines?: boolean }} [options]
 */
export function stepConflict(conflicts, at, { backward = false, lines = false } = {}) {
  if (!conflicts.length) {
    return -1;
  }
  const startOf = (/** @type {Conflict} */ conflict) => (lines ? conflict.startLine : conflict.start);
  if (backward) {
    for (let i = conflicts.length - 1; i >= 0; i--) {
      if (startOf(conflicts[i]) < at) {
        return i;
      }
    }
    return conflicts.length - 1;
  }
  const next = conflicts.findIndex((conflict) => startOf(conflict) > at);
  return next < 0 ? 0 : next;
}

// The block to act on from a position: the one that holds it, else the next one (VS Code's
// accept commands without a code lens act on the block at the cursor).
/** @param {Conflict[]} conflicts @param {number} offset */
export function conflictForOffset(conflicts, offset) {
  const inside = conflictIndexAt(conflicts, offset);
  if (inside >= 0) {
    return inside;
  }
  const next = conflicts.findIndex((conflict) => conflict.start >= offset);
  return next >= 0 ? next : conflicts.length - 1;
}

// The 1-based line of an offset.
/** @param {string} text @param {number} offset */
export function lineOfOffset(text, offset) {
  let line = 1;
  for (let at = text.indexOf("\n"); at >= 0 && at < offset; at = text.indexOf("\n", at + 1)) {
    line++;
  }
  return line;
}
