/* Assumed API: herdr.modalInput(state, text) -> result and herdr.modalInputState() -> state. Upstream: herdr-app#1398. */
/** @param {any} host */
export function modalInputCapability(host) {
  return typeof host?.modalInput === "function" && typeof host?.modalInputState === "function"
    ? { state: host.modalInputState.bind(host), send: host.modalInput.bind(host) }
    : null;
}
