/** @param {any} host */
export function settingsSyncCapability(host) {
  return typeof host?.settingsSync?.merge === "function" && typeof host?.settingsSync?.push === "function" && typeof host?.settingsSync?.pull === "function"
    ? { merge: host.settingsSync.merge.bind(host.settingsSync), push: host.settingsSync.push.bind(host.settingsSync), pull: host.settingsSync.pull.bind(host.settingsSync), apply: host.settingsSync.merge.bind(host.settingsSync) }
    : null;
}
