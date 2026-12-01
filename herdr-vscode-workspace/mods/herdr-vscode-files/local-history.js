// GH-04 / GH-05 on the Herdr side: write and read the local history (rules in history-core.js).
// Local files only: the copies live on this Mac, so a file on another machine (`on`) has no history.
import { exec, home, readTextFile, writeTextFile } from "herdr";
import { writeText } from "./ws.js";
import { historyDir, entryFile, parseHistoryIndex, stringifyHistoryIndex, addHistoryEntry, HISTORY_INDEX } from "./history-core.js";
import { logError } from "./log.js";

const LOG_MOD = "local-history";

/** @param {string} path absolute file path */
export async function loadHistory(path) {
  const dir = historyDir(home(), path);
  const text = await readTextFile(`${dir}/${HISTORY_INDEX}`).catch(/** @returns {null} */ () => null);
  return { dir, entries: parseHistoryIndex(text) };
}

/**
 * Keeps a copy of `text` as the newest entry of `path`. Never throws: a failed copy must not fail the save.
 * @param {string} path absolute file path
 * @param {string} text
 * @param {string} [source] "save" | "autosave" | "restore"
 */
export async function recordSave(path, text, source = "save") {
  try {
    const { dir, entries } = await loadHistory(path);
    const added = addHistoryEntry(entries, text, Date.now(), { source });
    if (!added) {
      return null;
    }
    const made = await exec("mkdir", ["-p", dir]);
    if (made.code !== 0) {
      throw new Error(made.stderr.trim() || `mkdir ${dir} failed`);
    }
    await writeTextFile(entryFile(dir, added.entry.id), text, null);
    await writeText(`${dir}/${HISTORY_INDEX}`, stringifyHistoryIndex(path, added.entries));
    if (added.dropped.length) {
      await exec("rm", ["-f", "--", ...added.dropped.map((id) => entryFile(dir, id))]).catch(/** @returns {null} */ () => null);
    }
    return added.entry;
  } catch (error) {
    logError(LOG_MOD, "local history copy failed", `${path}: ${error}`);
    return null;
  }
}

/**
 * GH-05: writes entry `id` back to `path`. The current text is kept first as a "restore" entry, so a
 * restore can be undone from the same list. Throws when the copy is gone or the write fails.
 * @param {string} path
 * @param {string} id
 */
export async function restoreEntry(path, id) {
  const { dir } = await loadHistory(path);
  const text = await readTextFile(entryFile(dir, id));
  if (text === null) {
    throw new Error("This local history copy is gone.");
  }
  const current = await readTextFile(path).catch(/** @returns {null} */ () => null);
  if (current !== null) {
    if (current === text) {
      return false;
    }
    await recordSave(path, current, "restore");
  }
  await writeTextFile(path, text, current);
  return true;
}
