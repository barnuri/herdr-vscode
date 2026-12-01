// Future host shape: setEditorDecorations(editor, decorations) and clearEditorDecorations(editor).
function resolveHost(/** @type {any} */ host) {
  return typeof host === "function" ? host() : host;
}

export function getEditorDecorationsCapability(/** @type {any} */ host) {
  const target = resolveHost(host);
  if (!target || typeof target.setEditorDecorations !== "function" || typeof target.clearEditorDecorations !== "function") {
    return null;
  }
  return {
    setEditorDecorations: target.setEditorDecorations.bind(target),
    clearEditorDecorations: target.clearEditorDecorations.bind(target),
  };
}
