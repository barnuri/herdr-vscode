const STATES = Object.freeze(["enabled", "disabled", "installing", "uninstalling"]);

/** @param {any} item */
export function normalizeGalleryItem(item) {
  if (!item || typeof item !== "object") {
    return null;
  }
  const id = typeof item.id === "string" ? item.id.trim() : "";
  const name = typeof item.name === "string" ? item.name.trim() : "";
  return id && name ? { id, name, description: typeof item.description === "string" ? item.description : "", version: typeof item.version === "string" ? item.version : "", prerelease: item.prerelease === true } : null;
}

/** @param {any} response */
export function mapGalleryResponse(response) {
  const items = Array.isArray(response) ? response : (response && Array.isArray(response.items) ? response.items : []);
  return items.map(normalizeGalleryItem).filter(Boolean);
}

/** @param {unknown} id @param {unknown} action */
export function extensionCommand(id, action) {
  const extensionId = typeof id === "string" ? id.trim() : "";
  const allowed = ["install", "uninstall", "enable", "disable", "update"];
  return extensionId && typeof action === "string" && allowed.includes(action) ? { action, id: extensionId } : null;
}

/** @param {unknown} state @returns {string} */
export function extensionState(state) {
  return typeof state === "string" && STATES.includes(state) ? state : "disabled";
}

/** @param {string} extensionId @param {string} version @param {boolean} prerelease */
export function packageImportSpec(extensionId, version, prerelease = false) {
  return extensionId && version ? { id: extensionId, version, channel: prerelease ? "prerelease" : "stable" } : null;
}
