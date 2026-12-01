// Future host shape: visibleRange(editor) and onVisibleRangeChange(editor, listener) -> unsubscribe.
function resolveHost(/** @type {any} */ host) {
  return typeof host === "function" ? host() : host;
}

export function getEditorViewportCapability(/** @type {any} */ host) {
  const target = resolveHost(host);
  if (!target || typeof target.visibleRange !== "function" || typeof target.onVisibleRangeChange !== "function") {
    return null;
  }
  return {
    visibleRange: target.visibleRange.bind(target),
    onVisibleRangeChange: target.onVisibleRangeChange.bind(target),
  };
}
