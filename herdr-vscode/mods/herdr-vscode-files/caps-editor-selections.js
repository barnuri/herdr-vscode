// Future host shape: selectedRanges(editor): Range[], setSelectedRanges(editor, ranges): void.
function resolveHost(/** @type {any} */ host) {
  return typeof host === "function" ? host() : host;
}

export function getEditorSelectionsCapability(/** @type {any} */ host) {
  const target = resolveHost(host);
  if (!target || typeof target.selectedRanges !== "function" || typeof target.setSelectedRanges !== "function") {
    return null;
  }
  return {
    selectedRanges: target.selectedRanges.bind(target),
    setSelectedRanges: target.setSelectedRanges.bind(target),
  };
}
