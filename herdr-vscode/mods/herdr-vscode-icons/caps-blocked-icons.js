/* Assumed API: herdr.productIconTheme() -> Record<string,string>. Upstream issue and PR are unknown. */
/** @param {any} host */
export function productIconCapability(host) {
  return typeof host?.productIconTheme === "function" ? { icons: host.productIconTheme.bind(host) } : null;
}
