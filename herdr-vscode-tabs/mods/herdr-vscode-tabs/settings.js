// Every user setting of the herdr-vscode mods lives in ~/.config/herdr-vscode/settings.json, one
// section per feature. Reads are synchronous from a shared() cache that loadSettings() fills;
// setSetting() updates the cache and writes the file (read-modify-write, so other keys stay).
import { shared, setShared, home, exec, readTextFile, writeTextFile, checking, watchFolder } from "herdr";
import { logError } from "./log.js";
import { parseSettings, readSetting, withSettings, mergeSettingsText, layerSettings, languageSettings, profileSettings, exportSettings, importSettings } from "./settings-core.js";

const MOD = "herdr-vscode-settings";
const CACHE_KEY = "herdr-vscode.settings";
// Workspace settings (ST-02), set by the workspace mod from the open workspace: read-only here.
const WORKSPACE_CACHE_KEY = "herdr-vscode.settings.workspace";
const LANGUAGE_CACHE_KEY = "herdr-vscode.settings.language";
const SETTINGS_DIR = ".config/herdr-vscode";
const SETTINGS_FILE = "settings.json";
export const SETTINGS_BACKUP_FILE = "settings-export.json";
const MKDIR_TIMEOUT_MS = 5000;
const SAVE_ATTEMPTS = 3;

/** @type {Promise<any> | null} */
let loading = null;
let writing = Promise.resolve();

export const settingsDir = () => `${home()}/${SETTINGS_DIR}`;
export const settingsPath = () => `${settingsDir()}/${SETTINGS_FILE}`;
export const settingsBackupPath = () => `${settingsDir()}/${SETTINGS_BACKUP_FILE}`;

async function readSettingsFile() {
  const text = await readTextFile(settingsPath()).catch(/** @returns {null} */ () => null);
  const { settings, error } = parseSettings(text);
  if (error) {
    logError(MOD, "settings.json is not valid JSON", error);
  }
  return { text, settings, error };
}

// Fills the cache from the file once; `force` re-reads it (the activity mod does at startup).
export function loadSettings({ force = false } = {}) {
  const cached = shared(CACHE_KEY);
  if (cached && !force) {
    return Promise.resolve(cached);
  }
  loading ??= readSettingsFile()
    .then(({ settings }) => {
      setShared(CACHE_KEY, settings);
      return settings;
    })
    .finally(() => {
      loading = null;
    });
  return loading;
}

// For a view's init: loads the settings, then runs `apply` (to copy settings into the view) and re-renders.
/**
 * @param {any} cx
 * @param {(cx: any) => void} [apply]
 */
export function whenSettings(cx, apply = () => {}) {
  if (checking()) {
    return;
  }
  cx.spawn(async (/** @type {any} */ cx) => {
    await loadSettings();
    apply(cx);
    cx.notify();
  });
}

export const settingsLoaded = () => Boolean(shared(CACHE_KEY));

// The whole cached file ({ section: { key: value } }), for the Settings editor.
/** @returns {Record<string, any>} */
export const allSettings = () => /** @type {Record<string, any>} */ (shared(CACHE_KEY) ?? {});

/**
 * @param {string} section
 * @param {string} key
 * @param {unknown} [fallback]
 */
export const getSetting = (section, key, fallback) => {
  const user = shared(CACHE_KEY);
  const profile = profileSettings(user, String(readSetting(user, "profiles", "active", "")));
  const language = languageSettings(profile, /** @type {string | null} */ (shared(LANGUAGE_CACHE_KEY)));
  return readSetting(layerSettings(language, shared(WORKSPACE_CACHE_KEY)), section, key, fallback);
};

/** @param {string | null | undefined} language */
export const setLanguage = (language) => setShared(LANGUAGE_CACHE_KEY, language || null);

// Sets the workspace layer ({ section: { key: value } } or null); getSetting() reads it over the user file.
/** @param {Record<string, any>|null} values */
export const setWorkspaceSettings = (values) => setShared(WORKSPACE_CACHE_KEY, values && Object.keys(values).length ? values : null);

// terminal.inPanel: terminals show in the bottom panel, not in the editor tab bar.
export const terminalsInPanel = () => getSetting("terminal", "inPanel", true) !== false;

/** @param {string} key */
export const featureEnabled = (key) => getSetting("features", key, true) !== false;

/** @param {string} key @param {number} fallback @param {number} [minimum] */
export const pollInterval = (key, fallback, minimum = 100) => {
  const value = Number(getSetting("polling", key, fallback));
  return Number.isFinite(value) ? Math.max(minimum, value) : fallback;
};

/** @param {any} cx @param {string} feature @param {string} setting @param {number} fallback @param {(cx: any) => void} callback @param {number} [tickMs] */
export const livePoll = (cx, feature, setting, fallback, callback, tickMs = 250) => {
  let lastRunAt = 0;
  cx.timer.every(tickMs, (/** @type {any} */ timerCx) => {
    const now = Date.now();
    if (featureEnabled(feature) && now - lastRunAt >= pollInterval(setting, fallback)) {
      lastRunAt = now;
      callback(timerCx);
    }
  });
};

// The write is refused when another mod changed the file since it was read; the next attempt
// reads again and merges `values` onto the new content.
/**
 * @param {string} section
 * @param {Record<string, unknown>} values
 */
async function writeSettings(section, values) {
  for (let attempt = 1; attempt <= SAVE_ATTEMPTS; attempt++) {
    try {
      const text = await readTextFile(settingsPath()).catch(/** @returns {null} */ () => null);
      const { next, error } = mergeSettingsText(text, section, values);
      if (error || next === null) {
        logError(MOD, "settings.json is not valid JSON", error);
        return;
      }
      await exec("mkdir", ["-p", settingsDir()], { timeout: MKDIR_TIMEOUT_MS });
      await writeTextFile(settingsPath(), next, text);
      return;
    } catch (error) {
      logError(MOD, `could not save settings.json (attempt ${attempt} of ${SAVE_ATTEMPTS})`, String(/** @type {Error} */ (error)?.message ?? error));
    }
  }
}

/**
 * @param {string} section
 * @param {Record<string, unknown>} values
 */
export function setSettings(section, values) {
  const loaded = settingsLoaded();
  setShared(CACHE_KEY, withSettings(shared(CACHE_KEY) ?? {}, section, values));
  if (checking()) {
    return Promise.resolve();
  }
  writing = writing.then(() => writeSettings(section, values));
  if (!loaded) {
    // The cache held only this change: refill it with the rest of the file.
    writing = writing.then(() => loadSettings({ force: true }));
  }
  return writing;
}

/**
 * @param {string} section
 * @param {string} key
 * @param {unknown} value
 */
export const setSetting = (section, key, value) => setSettings(section, { [key]: value });

export async function exportUserSettings() {
  const exported = exportSettings(allSettings());
  if ("error" in exported) {
    return exported.error;
  }
  const expected = await readTextFile(settingsBackupPath()).catch(/** @returns {null} */ () => null);
  await writeTextFile(settingsBackupPath(), `${JSON.stringify(exported, null, 2)}\n`, expected);
  return null;
}

export async function importUserSettings() {
  const text = await readTextFile(settingsBackupPath()).catch(/** @returns {null} */ () => null);
  const imported = importSettings(text);
  if (imported.error || !imported.settings) {
    return imported.error ?? "settings export is empty";
  }
  const expected = await readTextFile(settingsPath()).catch(/** @returns {null} */ () => null);
  await writeTextFile(settingsPath(), `${JSON.stringify(imported.settings, null, 2)}\n`, expected);
  setShared(CACHE_KEY, imported.settings);
  return null;
}

// Re-reads settings.json when it changes on disk (a hand edit, the VS Code importer), so every
// view that reads getSetting() at render follows at once. One mod (activity) runs this.
/** @param {any} cx */
export function watchSettings(cx) {
  if (checking()) {
    return;
  }
  cx.spawn(async () => {
    await exec("mkdir", ["-p", settingsDir()], { timeout: MKDIR_TIMEOUT_MS }).catch(/** @returns {null} */ () => null);
    for (;;) {
      try {
        await watchFolder(settingsDir());
      } catch {
        return;
      }
      await loadSettings({ force: true });
    }
  });
}
