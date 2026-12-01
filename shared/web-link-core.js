const DEFAULT_PORT = 3333;

/** @param {string | null | undefined} value */
function trimUrl(value) {
  return String(value ?? "").trim().replace(/\/$/u, "");
}

/** @param {string | null | undefined} setting @param {any} tailscaleJson @param {number} [port] */
export function webBaseUrl(setting, tailscaleJson, port = DEFAULT_PORT) {
  const override = trimUrl(setting);
  if (override) {
    return override;
  }
  const dnsName = String(tailscaleJson?.Self?.DNSName ?? "").replace(/\.$/u, "");
  return dnsName ? `http://${dnsName}:${port}` : "";
}

/** @param {string} base @param {number} port */
export function phoneLink(base, port) {
  return trimUrl(base) ? `${trimUrl(base)}/#browser=${encodeURIComponent(String(port))}` : "";
}

/** @param {{ up: boolean, deployedSha?: string | null, masterSha?: string | null }} input */
export function webServerItem({ up, deployedSha, masterSha }) {
  if (!up) {
    return { label: "Web ○", tone: "muted", tip: "Web server is unavailable · open Web server output" };
  }
  const deployed = String(deployedSha ?? "").trim();
  const master = String(masterSha ?? "").trim();
  const current = deployed && master ? deployed === master : true;
  return {
    label: current ? "Web ●" : "Web ▲",
    tone: current ? "success" : "warning",
    tip: current ? "Web server is running at the deployed version · open Web server output" : "Web server is behind master · open Web server output",
  };
}
