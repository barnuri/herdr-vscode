/* Assumed API: herdr.accessibility() -> {screenReader,dimUnfocused}; herdr.accessibleView(items) -> null. Upstream issue and PR are unknown. */
/** @param {any} host */
export function accessibilityCapability(host) {
  return typeof host?.accessibility === "function" && typeof host?.accessibleView === "function" ? { state: host.accessibility.bind(host), show: host.accessibleView.bind(host) } : null;
}
