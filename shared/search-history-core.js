/** @param {unknown} value @returns {string[]} */
export function normalizeSearchHistory(value) {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item) => typeof item === "string").filter(Boolean);
}

/** @param {string[]} history @param {string} query @param {number} max @returns {string[]} */
export function rememberSearch(history, query, max) {
  const text = query.trim();
  if (!text) {
    return normalizeSearchHistory(history).slice(0, max);
  }
  return [text, ...normalizeSearchHistory(history).filter((item) => item !== text)].slice(0, max);
}

/** @param {string[]} history @param {number} index @param {"up"|"down"} key @returns {{index: number, query: string}} */
export function stepSearchHistory(history, index, key) {
  const delta = key === "up" ? 1 : -1;
  const next = Math.max(-1, Math.min(history.length - 1, index + delta));
  return { index: next, query: next < 0 ? "" : history[next] ?? "" };
}
