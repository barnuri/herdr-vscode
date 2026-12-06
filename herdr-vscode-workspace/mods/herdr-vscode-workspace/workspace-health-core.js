// Decides whether the open workspace still exists on disk. Pure: the caller reads the disk.

// loadWorkspace throws "<file> is gone" when the .code-workspace file no longer exists.
/** @param {unknown} error @returns {boolean} */
export const isGoneError = (error) => /\bis gone$/.test(String(/** @type {any} */ (error)?.message ?? error ?? ""));

// The local folders of a workspace worth testing on disk (a root on another machine cannot be tested here).
/** @param {any} ws @returns {string[]} */
export const localRootPaths = (ws) => (ws?.roots ?? []).filter((/** @type {any} */ root) => root?.path && !root.on).map((/** @type {any} */ root) => root.path);

/**
 * "drop": close the workspace without remembering a close (views resume following the focused folder).
 * "keep": leave it as is. `missing` lists the local roots that are gone either way.
 * @param {any} ws
 * @param {{ fileGone?: boolean, existingDirs?: Set<string> | null }} [disk]
 *   fileGone: the .code-workspace file was read and is gone.
 *   existingDirs: the local root folders that exist, or null when they were not checked.
 * @returns {{ action: "keep" | "drop", reason: "file-gone" | "roots-missing" | null, missing: string[] }}
 */
export function workspaceHealth(ws, { fileGone = false, existingDirs = null } = {}) {
  if (!ws) {
    return { action: "keep", reason: null, missing: [] };
  }
  const local = localRootPaths(ws);
  const missing = existingDirs ? local.filter((path) => !existingDirs.has(path)) : [];
  if (ws.file && fileGone) {
    return { action: "drop", reason: "file-gone", missing };
  }
  // Every root must be local and missing: one root on another machine, or one folder still there, keeps the workspace.
  if (existingDirs && local.length > 0 && local.length === (ws.roots ?? []).length && missing.length === local.length) {
    return { action: "drop", reason: "roots-missing", missing };
  }
  return { action: "keep", reason: null, missing };
}
