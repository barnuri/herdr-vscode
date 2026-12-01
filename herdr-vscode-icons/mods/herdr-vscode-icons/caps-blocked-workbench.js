/* Assumed API: herdr.windows.open(spec), herdr.editorGroups(), and herdr.setEditorGroupState(id,state). Upstream issue and PR are unknown. */
/** @param {any} host */
export function workbenchLayoutCapability(host) {
  if (typeof host?.windows?.open !== "function" || typeof host?.editorGroups !== "function" || typeof host?.setEditorGroupState !== "function") {
    return null;
  }
  return { openWindow: host.windows.open.bind(host.windows), groups: host.editorGroups.bind(host), setGroupState: host.setEditorGroupState.bind(host) };
}
