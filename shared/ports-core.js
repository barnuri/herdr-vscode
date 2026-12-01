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
