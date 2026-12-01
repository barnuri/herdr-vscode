// Future host shape: renderEmbeddedHtml(container, html, options?): RenderHandle.
function resolveHost(/** @type {any} */ host) {
  return typeof host === "function" ? host() : host;
}

export function getWebviewCapability(/** @type {any} */ host) {
  const target = resolveHost(host);
  if (!target || typeof target.renderEmbeddedHtml !== "function") {
    return null;
  }
  return { renderEmbeddedHtml: target.renderEmbeddedHtml.bind(target) };
}
