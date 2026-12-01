// Server side of the web terminal panel: list, open, read, type in and kill hc terminals.
// `runHc(args)` runs `hc` and resolves { code, stdout, stderr }; the W1 server mounts these methods
// on its JSON-RPC socket, shell-server.mjs mounts them on POST /api/rpc.
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import path from "node:path";
import { isAddress, openArgs, opArgs } from "../../shared/web-terminal-core.js";
import { toTerminalInfo } from "../../shared/host.js";

/** @typedef {{ code: number, stdout: string, stderr: string }} RunResult */
/** @typedef {(args: string[]) => Promise<RunResult>} RunHc */

export const hcFallbackPath = () => path.join(homedir(), ".local/bin/hc");

/** @param {string} executable @param {string[]} args */
function runHcAt(executable, args) {
  return new Promise((resolve, reject) => {
    execFile(executable, args, { maxBuffer: 8 * 1024 * 1024, timeout: 60_000 }, (error, stdout, stderr) => {
      if (error && typeof error.code !== "number") {
        reject(error);
        return;
      }
      resolve({ code: error ? Number(error.code) : 0, stdout, stderr });
    });
  });
}

/** @type {RunHc} */
export const runHc = async (args) => {
  try {
    return await runHcAt("hc", args);
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code !== "ENOENT") {
      throw error;
    }
    return runHcAt(hcFallbackPath(), args);
  }
};

/** @param {RunResult} result */
function parseJson(result) {
  const body = result.stdout.trim() ? JSON.parse(result.stdout) : {};
  if (result.code !== 0 || body.error) {
    throw new Error(body.error?.message ?? (result.stderr.trim() || `hc exited with code ${result.code}`));
  }
  return body;
}

/** @param {unknown} address */
function checkAddress(address) {
  if (!isAddress(address)) {
    throw new Error(`bad terminal address: ${String(address)}`);
  }
  return address;
}

/** @param {RunHc} [run] */
export function createTerminalService(run = runHc) {
  return {
    "terminals.list": async () => parseJson(await run(["ls", "--json"])).terminals.map(toTerminalInfo),
    /** @param {{ argv?: string[], folder?: string | null }} [params] */
    "terminals.open": async (params = {}) => {
      const argv = Array.isArray(params.argv) ? params.argv.map(String) : [];
      const folder = typeof params.folder === "string" && params.folder ? params.folder : null;
      return toTerminalInfo(parseJson(await run(openArgs({ argv, folder }))));
    },
    /** @param {{ address: string, lines?: number }} params */
    "terminals.read": async ({ address, lines = 0 }) => {
      const count = Math.max(0, Math.min(5000, Math.trunc(Number(lines) || 0)));
      return String(parseJson(await run(["read", checkAddress(address), "--lines", String(count), "--json"])).text ?? "");
    },
    /** @param {{ address: string, ops: import("../../shared/web-terminal-core.js").TerminalOp[] }} params */
    "terminals.input": async ({ address, ops }) => {
      checkAddress(address);
      for (const op of Array.isArray(ops) ? ops : []) {
        const valid = (op?.type === "send" && typeof op.text === "string") || (op?.type === "keys" && Array.isArray(op.keys) && op.keys.every((key) => typeof key === "string"));
        if (!valid) {
          throw new Error("bad terminal input");
        }
        parseJson(await run([...opArgs(address, op), "--json"]));
      }
      return true;
    },
    /** @param {{ address: string }} params */
    "terminals.kill": async ({ address }) => {
      parseJson(await run(["kill", checkAddress(address), "--json"]));
      return true;
    },
  };
}
