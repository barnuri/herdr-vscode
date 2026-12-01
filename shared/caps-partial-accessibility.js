/** @param {any} host */
export function accessibilitySignalsCapability(host) {
  return typeof host?.accessibility?.signal === "function"
    ? { signal: host.accessibility.signal.bind(host.accessibility), apply: host.accessibility.signal.bind(host.accessibility) }
    : null;
}
