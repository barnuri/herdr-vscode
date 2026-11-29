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
