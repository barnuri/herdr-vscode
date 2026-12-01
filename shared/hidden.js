// Rows whose kill was just sent. They leave the list at once, instead of after the next refresh.
// Shared across mods (the right-click menu is a popup copy), and expires after a short time: by then
// the terminal is gone from Herdr's data, or the kill failed and the row comes back.
import { shared, setShared, terminals } from "herdr";
import { pruneByAddress, pruneExpired } from "./prune-core.js";

export const HIDDEN_KEY = "herdr-vscode.running.hidden";
const TTL_MS = 15000;

/** @param {string[]} addresses */
export function markHidden(addresses) {
  const now = Date.now();
  const stored = /** @type {Record<string, number> | undefined} */ (shared(HIDDEN_KEY));
  // Expired entries are dropped here, so the map holds only the last TTL_MS of kills.
  const map = /** @type {Record<string, number>} */ ({ ...(pruneExpired(stored, now, TTL_MS) ?? stored) });
  for (const address of addresses) {
    if (address) {
      map[address] = now;
    }
  }
  setShared(HIDDEN_KEY, map);
}

// The original's title, kept in shared() so a mod reload keeps it.
export const TITLES_KEY = "herdr-vscode.running.titles";

// The addresses Herdr knows now, both full ("machine/w1-2") and bare ("w1-2").
const liveAddresses = () => (terminals() ?? []).flatMap((terminal) => {
  const address = String(terminal.address ?? "");
  return address ? [address, address.split("/").pop() ?? address] : [];
});

export function knownTitles() {
  const stored = /** @type {Record<string, string>} */ (shared(TITLES_KEY) ?? {});
  const pruned = pruneByAddress(stored, liveAddresses());
  if (pruned) {
    setShared(TITLES_KEY, pruned);
  }
  /** @returns {Record<string, string>} */
  const titles = () => /** @type {Record<string, string>} */ (shared(TITLES_KEY) ?? {});
  return {
    has: (/** @type {string} */ address) => address in titles(),
    get: (/** @type {string} */ address) => titles()[address],
    // Each write also drops the titles of terminals that closed.
    set: (/** @type {string} */ address, /** @type {string} */ title) => {
      const current = titles();
      setShared(TITLES_KEY, { ...(pruneByAddress(current, liveAddresses()) ?? current), [address]: title });
    },
  };
}

export function hiddenSet() {
  const now = Date.now();
  const hidden = /** @type {Record<string, number>} */ (shared(HIDDEN_KEY) ?? {});
  return new Set(Object.entries(hidden).filter(([, at]) => now - at < TTL_MS).map(([address]) => address));
}
