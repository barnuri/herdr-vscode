/** @param {any} host */
export function rebaseLaunchpadCapability(host) {
  return typeof host?.rebase?.openLaunchpad === "function" && typeof host?.rebase?.applyTodo === "function"
    ? { open: host.rebase.openLaunchpad.bind(host.rebase), apply: host.rebase.applyTodo.bind(host.rebase) }
    : null;
}
