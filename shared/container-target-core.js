// A running Docker container as a place to work (Dev Container target): a terminal, file reads, file
// writes and folder listings all run through `docker exec`. Pure logic: callers pass their own `run`
// for the local `docker` program. A container is addressed as `on: "docker:<name>"`, next to the
// machine names that `on` already holds.
import { parseDockerContainers } from "./parity-workarounds.js";
import { writeRemoteFile } from "./remote-files-core.js";

/** @typedef {import("./remote-files-core.js").RunResult} RunResult */

export const CONTAINER_PREFIX = "docker:";

const CONTAINER_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;

/** Starts bash when the container has it, else sh. The shell stays the container's main process. */
const SHELL_SCRIPT = 'if command -v bash >/dev/null 2>&1; then exec bash -l; else exec sh; fi';

/** @param {string} name @returns {string} the `on` value that targets the container */
export const containerTarget = (name) => `${CONTAINER_PREFIX}${name}`;

/** @param {unknown} on @returns {string | null} the container name, or null when `on` is no container target */
export function containerName(on) {
  if (typeof on !== "string" || !on.startsWith(CONTAINER_PREFIX)) {
    return null;
  }
  const name = on.slice(CONTAINER_PREFIX.length);
  if (!CONTAINER_NAME.test(name)) {
    throw new Error(`invalid container name: ${JSON.stringify(name)}`);
  }
  return name;
}

/**
 * The arguments of the local `docker` program that run `command` in the container.
 * @param {string} container @param {string} command @param {string[]} args @param {{ cwd?: string }} [options]
 */
export const dockerExecArgs = (container, command, args, { cwd } = {}) => ["exec", ...(cwd ? ["-w", cwd] : []), container, command, ...args];

/** The argv of a terminal that holds a shell inside the container. @param {string} container @param {string} [cwd] @returns {string[]} */
export const containerShellArgv = (container, cwd) => ["docker", "exec", "-it", ...(cwd ? ["-w", cwd] : []), container, "sh", "-c", SHELL_SCRIPT];

/**
 * Wraps a herdr-style `exec(command, args, { cwd, on, timeout })` so that `on: "docker:<name>"` runs the
 * program in the container (`docker exec` on this computer). Any other `on` passes through unchanged.
 * @template {(command: string, args?: string[], options?: any) => Promise<any>} Exec
 * @param {Exec} exec @returns {Exec}
 */
export const routeExec = (exec) => /** @type {Exec} */ ((command, args = [], options = {}) => {
  const container = containerName(options.on);
  return container ? exec("docker", dockerExecArgs(container, command, args, { cwd: options.cwd }), { timeout: options.timeout }) : exec(command, args, options);
});

/**
 * The `space.new` arguments that open a space with a shell inside the container.
 * @param {string} container @returns {{ name: string, argv: string[] }}
 */
export const containerSpaceArgs = (container) => ({ name: `docker: ${container}`, argv: containerShellArgv(container) });

/**
 * Names of the running containers.
 * @param {(command: string, args: string[]) => Promise<RunResult>} run runs a program on this computer
 */
export async function listRunningContainers(run) {
  const result = await run("docker", ["ps", "--format", "{{.Names}}"]);
  if (result.code !== 0) {
    throw new Error(`docker ps: ${result.stderr.trim() || `exit ${result.code}`}`);
  }
  return parseDockerContainers(result.stdout).containers;
}

/**
 * Binds a local `run` to a container: the program runs in it through `docker exec`.
 * @param {(command: string, args: string[]) => Promise<RunResult>} run runs a program on this computer
 * @param {string} container @param {{ cwd?: string }} [options]
 * @returns {import("./remote-files-core.js").RunOn}
 */
export const containerRun = (run, container, options) => (command, args) => run("docker", dockerExecArgs(container, command, args, options));

/**
 * The file's text in the container, or null when it does not exist.
 * @param {import("./remote-files-core.js").RunOn} run bound to the container
 * @param {string} file
 */
export async function readContainerFile(run, file) {
  const result = await run("cat", ["--", file]);
  if (result.code === 0) {
    return result.stdout;
  }
  const message = result.stderr.trim();
  if (/no such file/i.test(message)) {
    return null;
  }
  throw new Error(message || `cat ${file} exited with code ${result.code}`);
}

/**
 * Writes the file in the container only if it still holds `expected` (null: it must not exist).
 * @param {import("./remote-files-core.js").RunOn} run bound to the container
 * @param {string} file @param {Uint8Array} bytes @param {string | null} current the text now in the file, null when absent
 * @param {string | null} expected
 */
export async function writeContainerFile(run, file, bytes, current, expected) {
  if (current !== expected) {
    throw new Error(`${file} changed on disk since it was read`);
  }
  await writeRemoteFile(run, file, bytes);
}
