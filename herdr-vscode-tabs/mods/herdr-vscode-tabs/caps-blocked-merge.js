/* Assumed API: herdr.editorGroups() and herdr.setEditorGroupLayout(groupId, spec) with shared editor buffers. Upstream: herdr-app#1315 and #1239. */
/** @param {any} host */
export function mergeEditorCapability(host) {
  return typeof host?.editorGroups === "function" && typeof host?.setEditorGroupLayout === "function" ? { groups: host.editorGroups.bind(host), setLayout: host.setEditorGroupLayout.bind(host) } : null;
}
