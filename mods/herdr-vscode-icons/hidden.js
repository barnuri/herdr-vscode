// Rows whose kill was just sent. They leave the list at once, instead of after the next refresh.
// Shared across mods (the right-click menu is a popup copy), and expires after a short time: by then
// the terminal is gone from Herdr's data, or the kill failed and the row comes back.
import { shared, setShared } from "herdr";

const KEY = "herdr-vscode.running.hidden";
const TTL_MS = 15000;

export function markHidden(addresses) {
  const now = Date.now();
  const map = { ...(shared(KEY) ?? {}) };
  for (const address of addresses) {
    if (address) {
      map[address] = now;
    }
  }
  setShared(KEY, map);
}

// The original's title, kept in shared() so a mod reload keeps it.
const TITLES_KEY = "herdr-vscode.running.titles";

export function knownTitles() {
  const titles = () => shared(TITLES_KEY) ?? {};
  return {
    has: (address) => address in titles(),
    get: (address) => titles()[address],
    set: (address, title) => setShared(TITLES_KEY, { ...titles(), [address]: title }),
  };
}

export function hiddenSet() {
  const now = Date.now();
  return new Set(Object.entries(shared(KEY) ?? {}).filter(([, at]) => now - at < TTL_MS).map(([address]) => address));
}
