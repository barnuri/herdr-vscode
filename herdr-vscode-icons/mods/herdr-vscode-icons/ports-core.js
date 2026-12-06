/** @typedef {{port: number, pid: number, cmd: string, hosts: string[]}} PortInfo */

/** @param {unknown} value @param {PortInfo} port @returns {boolean} */
export function portVisible(value, port) {
  if (!Array.isArray(value) || value.length === 0) {
    return true;
  }
  const rules = value.filter((item) => typeof item === "string").map((item) => item.trim()).filter(Boolean);
  return rules.length === 0 || rules.some((rule) => {
    if (/^\d+$/.test(rule)) {
      return port.port === Number(rule);
    }
    const ranges = /^(\d+)-(\d+)$/.exec(rule);
    if (ranges) {
      const from = Number(ranges[1]);
      const to = Number(ranges[2]);
      return port.port >= from && port.port <= to;
    }
    return port.cmd.toLowerCase().includes(rule.toLowerCase());
  });
}

// The Ports view only polls while it is shown, so its backoff cap stays short: a listener that
// starts or stops shows within about `PORTS_BACKOFF_CAP_MS` even after a long unchanged stretch.
export const PORTS_BACKOFF_CAP_MS = 5000;

/** @param {number} baseMs @returns {{baseMs: number, maxMs: number}} */
export function portsPollOptions(baseMs) {
  return { baseMs, maxMs: Math.max(baseMs, PORTS_BACKOFF_CAP_MS) };
}
