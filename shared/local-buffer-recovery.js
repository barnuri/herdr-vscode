import { appHome, exec, readTextFile, writeTextFile } from "herdr";
import { recoveryFile, recoverableBuffer } from "./buffer-recovery-core.js";
import { logError } from "./log.js";

// Herdr reloads the editor when files inside the mod directory change.
const RECOVERY_DIR = `${appHome()}/data/herdr-vscode-recovery`;
const LEGACY_RECOVERY_DIR = `${appHome()}/mods/herdr-vscode-files/recovery`;
const LOG_MOD = "buffer-recovery";

/** @param {string} path */
export async function loadRecovery(path) {
  const disk = await readTextFile(path).catch(/** @returns {null} */ () => null);
  const name = `${recoveryFile(path)}.json`;
  const raw = await readTextFile(`${RECOVERY_DIR}/${name}`).catch(/** @returns {null} */ () => null)
    ?? await readTextFile(`${LEGACY_RECOVERY_DIR}/${name}`).catch(/** @returns {null} */ () => null);
  if (!raw) {
    return null;
  }
  try {
    return recoverableBuffer(JSON.parse(raw), disk);
  } catch {
    return null;
  }
}

/** @param {string} path @param {string} saved @param {string} text */
export async function saveRecovery(path, saved, text) {
  try {
    await exec("mkdir", ["-p", RECOVERY_DIR]);
    const target = `${RECOVERY_DIR}/${recoveryFile(path)}.json`;
    const expected = await readTextFile(target).catch(/** @returns {null} */ () => null);
    const record = { path, saved, text, at: Date.now() };
    await writeTextFile(target, JSON.stringify(record), expected);
    return true;
  } catch (error) {
    await logError(LOG_MOD, "buffer recovery save failed", `${path}: ${error}`);
    return false;
  }
}

/** @param {string} path */
export async function clearRecovery(path) {
  const name = `${recoveryFile(path)}.json`;
  await exec("sh", ["-c", 'for target do test ! -e "$target" || rm -f -- "$target"; done', "herdr-vscode-recovery", `${RECOVERY_DIR}/${name}`, `${LEGACY_RECOVERY_DIR}/${name}`]).catch(/** @returns {null} */ () => null);
}
