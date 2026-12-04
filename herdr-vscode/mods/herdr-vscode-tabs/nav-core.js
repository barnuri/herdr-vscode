// A history is { list: [tab ids], at }: visiting a tab drops anything after `at` (like a
// browser), moves the tab to the end, and caps the list.

export const NAV_MAX = 50;
/** @returns {{list: string[], at: number}} */
export const emptyNav = () => ({ list: [], at: -1 });

/** @param {{list: string[], at: number}} history @param {string} tab */
export function navVisit(history, tab) {
  if (history.list[history.at] === tab) {
    return history;
  }
  const list = [...history.list.slice(0, history.at + 1).filter((id) => id !== tab), tab].slice(-NAV_MAX);
  return { list, at: list.length - 1 };
}

// The next place `step` (-1 back, +1 forward) away whose tab still exists, or null.
/** @param {{list: string[], at: number}} history @param {number} step @param {Set<string>} live */
export function navStep(history, step, live) {
  /** @param {number} index */
  const inRange = (index) => index >= 0 && index < history.list.length;
  let at = history.at + step;
  while (inRange(at) && !live.has(history.list[at])) {
    at += step;
  }
  return inRange(at) ? { list: history.list, at } : null;
}

// Shared keys: the history per space, the last line per viewer tab, and the closed editors.
export const NAV_KEY = "herdr-vscode.nav.locations";
export const NAV_LINE_KEY = "herdr-vscode.nav.line";
export const CLOSED_KEY = "herdr-vscode.tabs.closed";
export const CLOSED_MAX = 20;

// A line is kept only for the file it was read from: { [tabId]: { file, line } }, file = "<on>|<root>/<rel>".
/** @param {{ root: string, rel: string, on?: string | null }} value */
export const navFileKey = (value) => `${value.on ?? ""}|${value.root}/${value.rel}`;

/** @param {{ file: string, line: number | null } | undefined} record @param {string} file */
export function restoredLine(record, file) {
  return record && record.file === file && Number.isInteger(record.line) ? record.line : null;
}

/** @typedef {{tab?: string, pane?: string, key?: string, value?: any, name?: string, line?: number|null}} Location */

/** @param {Location|undefined} a @param {Location} b */
export function sameLocation(a, b) {
  return a && (a.key && b.key ? a.key === b.key && a.line === b.line : !a.key && !b.key && a.tab === b.tab);
}

/** @param {{list: Location[], at: number}} history @param {Location} location @param {boolean} [jump] */
export function visitLocation(history, location, jump = false) {
  const current = history.list[history.at];
  if (sameLocation(current, location)) {
    return history;
  }
  if (!jump && current?.key && current.key === location.key) {
    return { ...history, list: history.list.map((entry, index) => index === history.at ? location : entry) };
  }
  const list = [...history.list.slice(0, history.at + 1), location].slice(-NAV_MAX);
  return { list, at: list.length - 1 };
}

/** @param {{list: Location[], at: number}} history @param {number} step @param {Set<string>} live */
export function stepLocation(history, step, live) {
  const at = history.at + step;
  const list = history.list;
  for (let index = at; index >= 0 && index < list.length; index += step) {
    const entry = list[index];
    if (entry.value || (entry.tab && live.has(entry.tab))) {
      return { list, at: index };
    }
  }
  return null;
}

// 1-based line of a UTF-16 offset in text.
/** @param {string} text @param {number} offset */
export function lineAtOffset(text, offset) {
  let line = 1;
  for (let at = text.indexOf("\n"); at !== -1 && at < offset; at = text.indexOf("\n", at + 1)) {
    line++;
  }
  return line;
}

// UTF-16 offset of the start of a 1-based line; past the end gives the last line's start.
/** @param {string} text @param {number} line */
export function offsetOfLine(text, line) {
  let offset = 0;
  for (let current = 1; current < line; current++) {
    const next = text.indexOf("\n", offset);
    if (next === -1) {
      break;
    }
    offset = next + 1;
  }
  return offset;
}

// Closed editors, oldest first: { space, name, mod, value: { root, on, rel }, line }.
/** @param {Array<any>} stack @param {any} entry */
export function closedPush(stack, entry) {
  return [...stack, entry].slice(-CLOSED_MAX);
}

/** @param {Array<any>} stack @returns {{ entry: any | null, stack: Array<any> }} */
export function closedPop(stack) {
  if (stack.length === 0) {
    return { entry: null, stack: [] };
  }
  return { entry: stack[stack.length - 1], stack: stack.slice(0, -1) };
}

// The file tabs seen last time that no space has any more, in tab order: the ones just closed.
/** @param {Map<string, any>} before tab id → closed-editor entry @param {Set<string>} live every tab id now */
export function closedSince(before, live) {
  return [...before].filter(([id]) => !live.has(id)).map(([, entry]) => entry);
}
