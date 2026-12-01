/** @param {any} host */
export function pathCompletionCapability(host) {
  return typeof host?.editorCompletion?.complete === "function"
    ? { complete: host.editorCompletion.complete.bind(host.editorCompletion) }
    : null;
}
