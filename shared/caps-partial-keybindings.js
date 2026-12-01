/** @param {any} host */
export function keybindingsCapability(host) {
  return typeof host?.keybindings?.evaluate === "function" && typeof host?.keybindings?.update === "function" && typeof host?.keybindings?.conflicts === "function"
    ? { evaluate: host.keybindings.evaluate.bind(host.keybindings), update: host.keybindings.update.bind(host.keybindings), conflicts: host.keybindings.conflicts.bind(host.keybindings), apply: host.keybindings.update.bind(host.keybindings) }
    : null;
}
