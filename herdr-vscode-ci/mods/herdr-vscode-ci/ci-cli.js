import { exec } from "herdr";

const CLI_TIMEOUT_MS = 30000;
const ERROR_TAIL_LINES = 3;

/** @param {string} cmd @param {string[]} args @returns {Promise<any>} */
export async function cliJson(cmd, args) {
  const text = await cliText(cmd, args);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${cmd} returned something that isn't JSON`);
  }
}

// The raw stdout of a CLI call. Rejects with the last lines of stderr on a non-zero exit.
/** @param {string} cmd @param {string[]} args @returns {Promise<string>} */
export async function cliText(cmd, args) {
  const result = await exec(cmd, args, { timeout: CLI_TIMEOUT_MS });
  if (result.code !== 0) {
    const output = result.stderr || result.stdout || `${cmd} failed`;
    throw new Error(output.trim().split("\n").slice(-ERROR_TAIL_LINES).join(" "));
  }
  return result.stdout;
}

