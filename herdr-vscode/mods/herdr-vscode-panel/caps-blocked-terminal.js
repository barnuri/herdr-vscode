/* Assumed API: herdr.watchTerminal(terminal, onEvent) -> {cancel()}, events: commandStart, commandEnd, exitCode, output. Upstream: herdr-app#1597. */
/** @param {any} host */
export function terminalEventsCapability(host) {
  return typeof host?.watchTerminal === "function" ? { watch: host.watchTerminal.bind(host) } : null;
}
