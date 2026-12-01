// INTERIM stand-in for web/client/host-ws.js (owned by the w1-server node). Delete after that merge.
// A browser Host whose exec is a POST /rpc call. Members the SCM vm does not use are left out.

/** @param {string} method @param {unknown[]} [args] */
export async function rpc(method, args = []) {
  const response = await fetch("/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ method, args }) });
  if (!response.ok) {
    throw new Error(`${method}: HTTP ${response.status} ${await response.text()}`);
  }
  return response.json();
}

export function createHttpHost() {
  return {
    /** @param {string} command @param {string[]} [args] @param {object} [options] */
    exec: (command, args = [], options = {}) => rpc("exec", [command, args, options]),
    /** @param {string} capability */
    can: (capability) => capability === "exec",
  };
}
