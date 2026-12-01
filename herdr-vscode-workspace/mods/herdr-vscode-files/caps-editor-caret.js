// Future host shape: showCaretPopup(editor, content) and closeCaretPopup(editor).
function resolveHost(/** @type {any} */ host) {
  return typeof host === "function" ? host() : host;
}

export function getEditorCaretCapability(/** @type {any} */ host) {
  const target = resolveHost(host);
  if (!target || typeof target.showCaretPopup !== "function" || typeof target.closeCaretPopup !== "function") {
    return null;
  }
  return {
    showCaretPopup: target.showCaretPopup.bind(target),
    closeCaretPopup: target.closeCaretPopup.bind(target),
  };
}
