const SAFE_PORT = /^(?:[1-9]\d{0,4})$/;

/** @param {unknown} roots @param {string} path @returns {boolean} */
export function workspaceTrusted(roots, path) {
  if (!Array.isArray(roots) || !path) {
    return false;
  }
  return roots.some((root) => path === root || path.startsWith(`${root}/`));
}

/** @param {unknown} enabled @param {unknown} extensionIds @returns {string[]} */
export function disabledExtensions(enabled, extensionIds) {
  const ids = new Set(Array.isArray(extensionIds) ? extensionIds.map(String).filter(Boolean) : []);
  return (Array.isArray(enabled) ? enabled : []).map(String).filter((id) => !ids.has(id));
}

/** @param {unknown} ids @returns {{candidate: string[], disabled: string[]}[]} */
export function extensionBisectSteps(ids) {
  const unique = Array.isArray(ids) ? [...new Set(ids.map(String).filter(Boolean))] : [];
  if (unique.length < 2) {
    return unique.length ? [{ candidate: unique, disabled: [] }] : [];
  }
  const middle = Math.ceil(unique.length / 2);
  return [
    { candidate: unique.slice(0, middle), disabled: unique.slice(middle) },
    { candidate: unique.slice(middle), disabled: unique.slice(0, middle) },
  ];
}

/** @param {number | string} port @returns {{command: string, args: string[]}|null} */
export function sshForward(port) {
  const value = String(port);
  if (!SAFE_PORT.test(value) || Number(value) > 65535) {
    return null;
  }
  return { command: "ssh", args: ["-N", "-L", `${value}:127.0.0.1:${value}`] };
}

/** @param {unknown} stdout @returns {{available: boolean, containers: string[]}} */
export function parseDockerContainers(stdout) {
  const containers = typeof stdout === "string" ? stdout.split("\n").map((line) => line.trim()).filter(Boolean) : [];
  return { available: true, containers };
}

/** @param {unknown} platform @returns {{supported: boolean, reason: string|null}} */
export function wslSupport(platform) {
  return platform === "windows"
    ? { supported: true, reason: null }
    : { supported: false, reason: "WSL is available on Windows only." };
}
