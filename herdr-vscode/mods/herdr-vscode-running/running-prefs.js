// Shares ~/.local/state/herdr-folders/state.json with herdr-folders, so a setting changed in one
// shows in the other. Only keys of the right type are read; every other key is kept on write.
import { home, readTextFile, writeTextFile } from "herdr";
import { getSetting } from "./settings.js";
import { pickPrefs, DEFAULT_PREFS } from "./running-web-core.js";
import { logError } from "./log.js";

export { DEFAULT_PREFS };

const STATE_FILE = ".local/state/herdr-folders/state.json";
const SAVE_ATTEMPTS = 3;
const statePath = () => `${home()}/${STATE_FILE}`;

/** @returns {Promise<{sort: string, grouping: string, spacing: string, confirmKill: boolean, collapsible: boolean, collapsed: Record<string, boolean>, cardBackgrounds: boolean, hideOrchTerminals: boolean}>} */
export async function loadPrefs() {
  try {
    const text = await readTextFile(statePath());
    const prefs = pickPrefs(text ? JSON.parse(text) : null);
    // Use setting from settings.json if available
    const confirmKill = getSetting("running", "confirmKill", prefs.confirmKill);
    return { ...prefs, confirmKill };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

// The write is refused when the file changed since it was read; the next attempt reads again.
/** @param {Partial<{sort: string, grouping: string, spacing: string, confirmKill: boolean, collapsible: boolean, collapsed: Record<string, boolean>, cardBackgrounds: boolean, hideOrchTerminals: boolean}>} patch @returns {Promise<boolean>} */
export async function savePrefs(patch) {
  for (let attempt = 0; attempt < SAVE_ATTEMPTS; attempt++) {
    try {
      const text = await readTextFile(statePath());
      const next = /** @type {Record<string, unknown>} */ ({ ...(text ? JSON.parse(text) : {}), ...patch });
      await writeTextFile(statePath(), `${JSON.stringify(next, null, 2)}\n`, text);
      return true;
    } catch (error) {
      logError("herdr-vscode-running", "saving state.json failed", String(error instanceof Error ? error.message : error));
    }
  }
  return false;
}
