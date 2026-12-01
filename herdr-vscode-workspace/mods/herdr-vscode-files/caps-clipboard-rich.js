// Future host shape: writeClipboardRich(data) and optional readDroppedPaths(drop): Promise<string[]>.
function resolveHost(/** @type {any} */ host) {
  return typeof host === "function" ? host() : host;
}

export function getClipboardRichCapability(/** @type {any} */ host) {
  const target = resolveHost(host);
  if (!target || typeof target.writeClipboardRich !== "function") {
    return null;
  }
  const capability = /** @type {{ writeClipboardRich: (...args: any[]) => any, readDroppedPaths?: (...args: any[]) => any }} */ ({ writeClipboardRich: target.writeClipboardRich.bind(target) });
  if (typeof target.readDroppedPaths === "function") {
    capability.readDroppedPaths = target.readDroppedPaths.bind(target);
  }
  return capability;
}
