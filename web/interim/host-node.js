// INTERIM stand-in for web/server/host-node.js (owned by the w1-server node). Delete after that merge.
// Only `git`, only inside the served repo: this server is a shell for whoever has the token.
import { execFile } from "node:child_process";
import path from "node:path";

const MAX_BUFFER = 8 * 1024 * 1024;
const TIMEOUT = 10 * 60 * 1000;

/** @param {{ repo: string }} options */
export function createNodeHost({ repo }) {
  return {
    /** @param {string} command @param {string[]} [args] @param {{ cwd?: string }} [options] @returns {Promise<import("../../shared/host.js").ExecResult>} */
    exec(command, args = [], options = {}) {
      const cwd = path.resolve(repo, options.cwd ?? ".");
      if (command !== "git" || !(cwd === repo || cwd.startsWith(`${repo}/`))) {
        return Promise.resolve({ code: 126, stdout: "", stderr: `not allowed: ${command} in ${cwd}` });
      }
      return new Promise((resolve) => {
        execFile(command, args, { cwd, maxBuffer: MAX_BUFFER, timeout: TIMEOUT, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }, (error, stdout, stderr) => {
          const code = error ? (typeof error.code === "number" ? error.code : 1) : 0;
          resolve({ code, stdout: String(stdout), stderr: String(stderr) });
        });
      });
    },
  };
}
