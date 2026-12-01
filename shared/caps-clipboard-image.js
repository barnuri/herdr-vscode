// Future host shape: readClipboardImage(): Promise<ImageData | null>.
function resolveHost(/** @type {any} */ host) {
  return typeof host === "function" ? host() : host;
}

export function getClipboardImageCapability(/** @type {any} */ host) {
  const target = resolveHost(host);
  if (!target || typeof target.readClipboardImage !== "function") {
    return null;
  }
  return { readClipboardImage: target.readClipboardImage.bind(target) };
}
