/** @param {any} host */
export function partialEditorCapability(host) {
  const methods = [host?.editorEvents, host?.formatEditorRange, host?.setEditorDecorations, host?.editorTextAt];
  if (methods.some((method) => typeof method !== "function")) {
    return null;
  }
  return {
    events: host.editorEvents.bind(host),
    format: host.formatEditorRange.bind(host),
    apply: host.setEditorDecorations.bind(host),
    overview: (text) => host.setEditorDecorations(host.editorTextAt(), { kind: "overview", text }),
    links: (text, path) => host.setEditorDecorations(host.editorTextAt(), { kind: "links", text, path }),
    blame: (text, line) => host.setEditorDecorations(host.editorTextAt(), { kind: "blame", text, line }),
  };
}
