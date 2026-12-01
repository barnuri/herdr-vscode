/* Assumed API: herdr.setEditorDecorations(editor, ranges) -> null and decoration events use {kind,start,end}. Upstream: herdr-app#1239. */
/** @param {any} host */
export function editorDecorationsCapability(host) {
  return typeof host?.setEditorDecorations === "function" ? { set: host.setEditorDecorations.bind(host) } : null;
}

/** @param {string} feature @param {boolean} enabled @param {any} host */
export function editorDecorationsEnabled(feature, enabled, host) {
  return feature === "blockedEditorDecorations" && enabled && editorDecorationsCapability(host) !== null;
}
