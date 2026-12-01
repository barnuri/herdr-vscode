// Rows whose kill was just sent. They leave the list at once, instead of after the next refresh.
// Shared across mods (the right-click menu is a popup copy), and expires after a short time: by then
// the terminal is gone from Herdr's data, or the kill failed and the row comes back.
import { shared, setShared } from "herdr";

export const HIDDEN_KEY = "herdr-vscode.running.hidden";
const TTL_MS = 15000;

/** @param {string[]} addresses */
export function markHidden(addresses) {
  const now = Date.now();
  // oxlint-disable-next-line unicorn/no-useless-fallback-in-spread -- tsc rejects spreading a possibly-undefined value
  const map = /** @type {Record<string, number>} */ ({ .../** @type {Record<string, number>} */ (shared(HIDDEN_KEY) ?? {}) });
  for (const address of addresses) {
    if (address) {
      map[address] = now;
    }
  }
  setShared(HIDDEN_KEY, map);
}

// The original's title, kept in shared() so a mod reload keeps it.
export const TITLES_KEY = "herdr-vscode.running.titles";

export function knownTitles() {
  /** @returns {Record<string, string>} */
  const titles = () => /** @type {Record<string, string>} */ (shared(TITLES_KEY) ?? {});
  return {
    has: (/** @type {string} */ address) => address in titles(),
    get: (/** @type {string} */ address) => titles()[address],
    set: (/** @type {string} */ address, /** @type {string} */ title) => setShared(TITLES_KEY, { ...titles(), [address]: title }),
  };
}

export function hiddenSet() {
  const now = Date.now();
  const hidden = /** @type {Record<string, number>} */ (shared(HIDDEN_KEY) ?? {});
  return new Set(Object.entries(hidden).filter(([, at]) => now - at < TTL_MS).map(([address]) => address));
}
