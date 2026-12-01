/* Assumed API: herdr.extensions.query(query), install/uninstall/setEnabled/importPackage(spec). Upstream issue and PR are unknown. */
/** @param {any} host */
export function extensionLifecycleCapability(host) {
  const extensions = host?.extensions;
  if (!extensions || [extensions.query, extensions.install, extensions.uninstall, extensions.setEnabled, extensions.importPackage].some((method) => typeof method !== "function")) {
    return null;
  }
  return {
    query: extensions.query.bind(extensions),
    install: extensions.install.bind(extensions),
    uninstall: extensions.uninstall.bind(extensions),
    setEnabled: extensions.setEnabled.bind(extensions),
    importPackage: extensions.importPackage.bind(extensions),
  };
}
