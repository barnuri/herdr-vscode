// Future Herdr API: herdr.notebooks.openKernel(spec) -> stream session, and herdr.webview.render(html, sandbox).
// The adapter requires both capabilities because notebooks need kernel streaming and rendered rich outputs.
// Today neither API exists, so this adapter returns null and starts no process or renderer.

/** @param {unknown} host */
export function notebookCapability(host) {
  const api = /** @type {{ notebooks?: { openKernel?: Function }, webview?: { render?: Function } }} */ (host ?? {});
  if (typeof api.notebooks?.openKernel !== "function" || typeof api.webview?.render !== "function") {
    return null;
  }
  return { openKernel: api.notebooks.openKernel, render: api.webview.render };
}
