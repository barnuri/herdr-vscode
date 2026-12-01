// Future Herdr API: herdr.openDebugAdapter(options) -> {send, receive, close}; receive resolves with Uint8Array | string chunks.
// Today Herdr exposes only one-shot exec(), so this adapter returns null without starting work.

/** @param {unknown} host */
export function debugAdapterCapability(host) {
  const api = /** @type {{ openDebugAdapter?: Function }} */ (host ?? {});
  if (typeof api.openDebugAdapter !== "function") {
    return null;
  }
  return {
    /** @param {Record<string, unknown>} options */
    open: (options) => api.openDebugAdapter?.(options),
  };
}
