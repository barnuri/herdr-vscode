// Undo and redo history for the web file editor's textarea. Pure: no DOM.
// The browser's own undo stack breaks when the page removes any DOM node between two key presses
// (the highlight layer does), so the editor keeps this stack and applies it itself.

const DEFAULT_LIMIT = 500;
const DEFAULT_GROUP_MS = 1000;

/**
 * @typedef {{ value: string, start: number, end: number }} TextSnapshot
 */

/** @param {string} value @param {number} [start] @param {number} [end] @returns {TextSnapshot} */
function snapshot(value, start, end) {
  const at = start ?? value.length;
  return { value, start: at, end: end ?? at };
}

/**
 * @param {{ value: string, start?: number, end?: number }} initial
 * @param {{ limit?: number, groupMs?: number }} [options]
 */
export function createTextHistory(initial, options = {}) {
  const limit = options.limit ?? DEFAULT_LIMIT;
  const groupMs = options.groupMs ?? DEFAULT_GROUP_MS;
  /** @type {TextSnapshot[]} */
  let undoStack = [];
  /** @type {TextSnapshot[]} */
  let redoStack = [];
  /** @type {TextSnapshot} */
  let current = snapshot(initial.value, initial.start, initial.end);
  /** @type {"insert" | "delete" | null} */
  let lastKind = null;
  let lastTime = 0;

  /** Typing continues the previous edit: same direction, next to the previous caret, soon enough. */
  function continues(/** @type {"insert" | "delete" | "other"} */ kind, /** @type {TextSnapshot} */ next, /** @type {number} */ now) {
    if (kind === "other" || kind !== lastKind || now - lastTime > groupMs || current.start !== current.end) {
      return false;
    }
    const delta = Math.abs(next.value.length - current.value.length);
    if (kind === "insert") {
      return next.start - delta === current.start;
    }
    return next.start === current.start || next.start === current.start - delta;
  }

  return {
    /** The text and caret the history believes the editor shows. */
    get current() {
      return current;
    },
    get canUndo() {
      return undoStack.length > 0;
    },
    get canRedo() {
      return redoStack.length > 0;
    },
    /** Record the editor's new text and caret after a user edit. */
    edit(/** @type {string} */ value, /** @type {number} */ start, /** @type {number} */ end, now = Date.now()) {
      if (value === current.value) {
        current = snapshot(value, start, end);
        return;
      }
      const next = snapshot(value, start, end);
      const kind = value.length > current.value.length ? "insert" : value.length < current.value.length ? "delete" : "other";
      if (!continues(kind, next, now)) {
        undoStack.push(current);
        if (undoStack.length > limit) {
          undoStack.shift();
        }
      }
      redoStack = [];
      current = next;
      lastKind = kind === "other" ? null : kind;
      lastTime = now;
    },
    /** Forget the history: the text was replaced from outside (file load, reopen, save). */
    reset(/** @type {string} */ value, /** @type {number} */ start, /** @type {number} */ end) {
      undoStack = [];
      redoStack = [];
      current = snapshot(value, start, end);
      lastKind = null;
    },
    /** The earlier state, or null when there is none. */
    undo() {
      const previous = undoStack.pop();
      if (!previous) {
        return null;
      }
      redoStack.push(current);
      current = previous;
      lastKind = null;
      return current;
    },
    /** The state the last undo left, or null when there is none. */
    redo() {
      const next = redoStack.pop();
      if (!next) {
        return null;
      }
      undoStack.push(current);
      current = next;
      lastKind = null;
      return current;
    },
  };
}

/**
 * Which history action a key press asks for: Cmd/Ctrl+Z undo, Cmd/Ctrl+Shift+Z or Ctrl+Y redo.
 * @param {{ key: string, metaKey?: boolean, ctrlKey?: boolean, shiftKey?: boolean, altKey?: boolean }} event
 * @returns {"undo" | "redo" | null}
 */
export function historyKeyAction(event) {
  if (event.altKey) {
    return null;
  }
  const key = String(event.key).toLowerCase();
  if ((event.metaKey || event.ctrlKey) && key === "z") {
    return event.shiftKey ? "redo" : "undo";
  }
  if (event.ctrlKey && !event.metaKey && !event.shiftKey && key === "y") {
    return "redo";
  }
  return null;
}
