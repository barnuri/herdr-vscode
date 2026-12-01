/** @param {any} host */
export function extensionDetailsCapability(host) {
  const extensions = host?.extensions;
  return typeof extensions?.details === "function" && typeof extensions?.setEnabled === "function" && typeof extensions?.restart === "function"
    ? { details: extensions.details.bind(extensions), setEnabled: extensions.setEnabled.bind(extensions), restart: extensions.restart.bind(extensions), apply: extensions.setEnabled.bind(extensions) }
    : null;
}
