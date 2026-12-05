// Stands in for the `herdr` module so shared/prepared/host-herdr.js loads in node tests. `exec` runs real
// programs; every other call is recorded in `stub.calls` and answered from `stub`.
import { execFile } from "node:child_process";

export const stub = {
  /** @type {Array<{ name: string, args: unknown[] }>} */
  calls: [],
  /** @type {Map<string, unknown>} */
  shared: new Map(),
  /** @type {Map<string, string>} */
  files: new Map(),
  /** @type {Record<string, any>[]} */
  terminals: [],
  spaces: [],
  panes: [],
  hcResult: { code: 0, stdout: "", stderr: "" },
  pickedFolder: /** @type {string | null} */ (null),
};

const record = (/** @type {string} */ name, /** @type {unknown[]} */ ...args) => stub.calls.push({ name, args });

/** @param {string} command @param {string[]} [args] @param {{ cwd?: string }} [options] */
export function exec(command, args = [], options = {}) {
  record("exec", command, args, options);
  return new Promise((resolve, reject) => {
    execFile(command, args, { cwd: options.cwd, encoding: "utf8" }, (error, stdout, stderr) => {
      if (error && typeof error.code !== "number") {
        reject(error);
        return;
      }
      resolve({ code: typeof error?.code === "number" ? error.code : 0, stdout, stderr });
    });
  });
}

/** @param {string[]} args */
export async function hc(args) {
  record("hc", args);
  return stub.hcResult;
}

export const home = () => "/home/test";
export const appHome = () => "/home/test/.config/herdr-app";
export const checking = () => true;

/** @param {string} path */
export async function readTextFile(path, options = {}) {
  record("readTextFile", path, options);
  return stub.files.get(path) ?? null;
}

/** @param {string} path @param {string} text @param {string | null} expected */
export async function writeTextFile(path, text, expected) {
  record("writeTextFile", path, text, expected);
  if ((stub.files.get(path) ?? null) !== expected) {
    throw new Error("stale snapshot");
  }
  stub.files.set(path, text);
  return null;
}

/** @param {string} path */
export function watchFolder(path) {
  record("watchFolder", path);
  return Object.assign(Promise.resolve([`${path}/changed`]), { cancel: () => record("cancel", path) });
}

/** @param {string} key */
export const shared = (key) => stub.shared.get(key);
/** @param {string} key @param {unknown} value */
export function setShared(key, value) {
  stub.shared.set(key, value);
  return null;
}

export const terminals = () => stub.terminals;
export const spaces = () => stub.spaces;
export const panes = () => stub.panes;
export const focused = () => null;

/** @param {string} name @param {Record<string, unknown>} [args] */
export function run(name, args) {
  record("run", name, args);
  return null;
}

/** @param {Record<string, unknown>} notification */
export function notify(notification) {
  record("notify", notification);
  return "toast-1";
}

export async function pickFolder(options = {}) {
  record("pickFolder", options);
  return stub.pickedFolder;
}
