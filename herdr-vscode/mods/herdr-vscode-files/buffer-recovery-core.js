const MAX_RECOVERY_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** @param {string} path */
export const recoveryFile = (path) => encodeURIComponent(path).replace(/%/g, "_").slice(-180);

/** @param {{path?: unknown, saved?: unknown, text?: unknown, at?: unknown}} value */
export function validRecovery(value) {
  return Boolean(value && typeof value.path === "string" && typeof value.saved === "string" && typeof value.text === "string" && typeof value.at === "number");
}

/** @param {{path: string, saved: string, text: string, at: number}} record @param {string|null} disk @param {number} [now] */
export function recoverableBuffer(record, disk, now = Date.now()) {
  if (!validRecovery(record) || now - record.at > MAX_RECOVERY_AGE_MS || record.text === record.saved) {
    return null;
  }
  if (disk !== null && disk !== record.saved) {
    return { ...record, diskChanged: true };
  }
  return { ...record, diskChanged: false };
}

/** Untitled buffers have no real path, so path-based crash recovery must skip them. @param {{untitled?: boolean}|null|undefined} file */
export const usesRecovery = (file) => Boolean(file) && !file?.untitled;
