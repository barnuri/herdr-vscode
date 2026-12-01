// Future Herdr API: herdr.editor {onDidChangeSelection, positionOf(editor), setDecorations(editor, decorations)}.
// Decoration: {kind: "gutter" | "inline", line, text?, className?}. Selection: {editor, path, line, column}.
// Today EditorState has one range and no decoration or selection event API, so this adapter returns null.

/** @param {unknown} host */
export function editorIntegrationsCapability(host) {
  const api = /** @type {{ editor?: { onDidChangeSelection?: Function, positionOf?: Function, setDecorations?: Function } }} */ (host ?? {}).editor;
  if (typeof api?.onDidChangeSelection !== "function" || typeof api.positionOf !== "function" || typeof api.setDecorations !== "function") {
    return null;
  }
  return { subscribe: api.onDidChangeSelection, positionOf: api.positionOf, setDecorations: api.setDecorations };
}
