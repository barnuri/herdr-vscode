// Future host shape: setEditorOptions(editor, options): void.
function resolveHost(/** @type {any} */ host) {
  return typeof host === "function" ? host() : host;
}

export function getEditorOptionsCapability(/** @type {any} */ host) {
  const target = resolveHost(host);
  if (!target || typeof target.setEditorOptions !== "function") {
    return null;
  }
  return { setEditorOptions: target.setEditorOptions.bind(target) };
}
