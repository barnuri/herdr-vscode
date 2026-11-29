import { exec } from "herdr";
import { git } from "./ws.js";
import { parseRemote, providerOf } from "./git-core.js";
import { GitLab } from "./gitlab.js";
import { GitHub } from "./github.js";
import { logError } from "./log.js";

// Resolves an SSH alias (a Host entry in ~/.ssh/config) to the host it connects to.
/** @param {string} alias @returns {Promise<string | null>} */
async function realHost(alias) {
  const result = /** @type {any} */ (await exec("ssh", ["-G", alias]).catch((/** @type {unknown} */ error) => /** @type {null} */ (null)));
  return /^hostname\s+(\S+)/m.exec(result?.stdout ?? "")?.[1] ?? null;
}

/** @param {string} host @returns {Promise<{host: string, provider: "github" | "gitlab" | null}>} */
async function resolveProvider(host) {
  const provider = providerOf(host);
  if (provider) {
    return { host, provider };
  }
  const real = await realHost(host);
  if (!real) {
    return { host, provider: null };
  }
  return { host: real, provider: providerOf(real) };
}

/** @param {string} top @param {string | null} on @returns {Promise<any>} */
export async function resolveProject(top, on) {
  const result = /** @type {any} */ (await git(["remote", "get-url", "origin"], { cwd: top, on }).catch((/** @type {unknown} */ error) => /** @type {null} */ (null)));
  if (result?.code !== 0) {
    return { error: "This repo has no origin remote." };
  }
  const remote = parseRemote(result.stdout.trim());
  if (!remote) {
    return { error: `Can't read the origin URL: ${result.stdout.trim()}` };
  }
  const { host, provider } = await resolveProvider(remote.host);
  if (!provider) {
    return { error: `${remote.host} is neither GitLab nor GitHub.` };
  }
  const isGitLab = provider === "gitlab";
  try {
    return isGitLab ? await GitLab.open(host, remote.path) : await GitHub.open(host, remote.path);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logError("herdr-vscode-ci", "provider discovery failed", message);
    return { error: `${isGitLab ? GitLab.CLI : GitHub.CLI}: ${message}`, provider };
  }
}
