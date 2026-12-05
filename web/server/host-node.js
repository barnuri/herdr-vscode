// The web server's Host (shared/host.js) over node: child_process, fs/promises, fs.watch, the
// settings file and `hc`. UI members (notify, openFile, openUrl) go to the `emit` callback, which the
// server pushes to the browser; clipboard and pickFolder live in the browser, so `can` says no.
import { execFile } from "node:child_process";
import { statSync, watch as watchFs } from "node:fs";
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { containerName, dockerExecArgs } from "../../shared/container-target-core.js";
import { decodeBytes, encodeText } from "../../shared/encoding-core.js";
import { createSharedHub, parseListing, sortEntries, toTerminalInfo } from "../../shared/host.js";
import { LIST_SCRIPT, writeRemoteFile } from "../../shared/remote-files-core.js";
import { mergeSettingsText, parseSettings, readSetting } from "../../shared/settings-core.js";
import { resolveHc } from "./hc-path.mjs";

const MAX_BUFFER = 8 * 1024 * 1024;
const MAX_TIMEOUT = 10 * 60 * 1000;
const MAX_LIST_ENTRIES = 5000;
const WATCH_BATCH_MS = 150;
const SUPPORTED = new Set(["exec", "fs", "watch", "terminals"]);

/** @typedef {import("../../shared/host.js").Host} Host */
/** @typedef {import("../../shared/host.js").ExecResult} ExecResult */
/** @typedef {(event: string, payload: unknown) => void} Emit */

/** @param {string} folder */
function isFolder(folder) {
  try {
    return statSync(folder).isDirectory();
  } catch {
    return false;
  }
}

/** @param {string} command @param {string[]} args @param {{ cwd?: string, timeout?: number }} options @returns {Promise<ExecResult>} */
function run(command, args, { cwd, timeout } = {}) {
  // A deleted root makes spawn fail with "spawn git ENOENT"; name the folder instead.
  if (cwd && !isFolder(cwd)) {
    return Promise.reject(new Error(`folder not found: ${cwd}`));
  }
  return new Promise((resolve, reject) => {
    execFile(command, args, { cwd, timeout: Math.min(timeout ?? MAX_TIMEOUT, MAX_TIMEOUT), maxBuffer: MAX_BUFFER, encoding: "utf8" }, (error, stdout, stderr) => {
      const code = /** @type {any} */ (error)?.code;
      if (error && typeof code !== "number") {
        reject(error);
        return;
      }
      resolve({ code: code ?? 0, stdout, stderr });
    });
  });
}

/**
 * Runs a program in a container with `docker exec`; stdout and stderr stay raw bytes.
 * @param {string} container @param {string} command @param {string[]} args @param {{ cwd?: string, timeout?: number }} options
 * @returns {Promise<{ code: number, stdout: Buffer, stderr: Buffer, truncated: boolean }>}
 */
function runInContainer(container, command, args, { cwd, timeout } = {}) {
  return new Promise((resolve, reject) => {
    execFile("docker", dockerExecArgs(container, command, args, { cwd }), { timeout: Math.min(timeout ?? MAX_TIMEOUT, MAX_TIMEOUT), maxBuffer: MAX_BUFFER, encoding: "buffer" }, (error, stdout, stderr) => {
      const code = /** @type {any} */ (error)?.code;
      if (error && typeof code !== "number") {
        reject(error);
        return;
      }
      resolve({ code: code ?? 0, stdout, stderr, truncated: false });
    });
  });
}

/** @param {Buffer} bytes @param {string} encoding "base64" returns the bytes as base64 text; any other value is a shared/encoding-core.js encoding */
function bytesToText(bytes, encoding) {
  if (encoding === "base64") {
    return bytes.toString("base64");
  }
  return encoding === "utf8" ? bytes.toString("utf8") : decodeBytes(bytes, encoding);
}

/** @param {string} file @param {string} [encoding] see bytesToText */
async function readOrNull(file, encoding = "utf8") {
  try {
    return bytesToText(await readFile(file), encoding);
  } catch (error) {
    if (/** @type {any} */ (error)?.code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

/**
 * @param {{ settingsPath?: string, emit?: Emit, hc?: string }} [options]
 *   `settingsPath`: defaults to ~/.config/herdr-vscode/settings.json.
 *   `emit`: receives "shared", "settings", "notify", "openFile" and "openUrl" events for the clients.
 * @returns {Host & { settingsSnapshot(): Record<string, any>, sharedSnapshot(): Record<string, unknown>, refreshTerminals(): Promise<import("../../shared/host.js").TerminalInfo[]> }}
 */
export function createNodeHost({ settingsPath = path.join(homedir(), ".config/herdr-vscode/settings.json"), emit = () => {}, hc = resolveHc() } = {}) {
  /** @type {Map<string, unknown>} */
  // The Projects, Pending and Updates views read config files under this folder (the app mods use home() from "herdr").
  const sharedValues = new Map([["herdr-vscode.home", homedir()]]);
  const hub = createSharedHub((key) => sharedValues.get(key));
  /** @type {Record<string, any>} */
  let settings = {};
  /** @type {Promise<void> | null} */
  let settingsLoad = null;
  /** @type {import("../../shared/host.js").TerminalInfo[]} */
  let terminalCache = [];
  let notificationId = 1;

  async function loadSettings() {
    const { settings: parsed, error } = parseSettings(await readOrNull(settingsPath));
    if (error) {
      throw new Error(`${settingsPath}: ${error}`);
    }
    settings = parsed;
  }

  /** @param {string[]} args */
  async function hcRun(args) {
    const result = await run(hc, args);
    if (result.code !== 0) {
      throw new Error(result.stderr.trim() || `${hc} ${args[0]} exited with code ${result.code}`);
    }
    return result.stdout;
  }

  /**
   * Runs a program on another machine with `hc exec --on` (`on` "docker:<name>": in that container with `docker exec`), which prints one JSON object whose
   * stdout and stderr are base64. Resolves with the raw bytes; rejects when hc itself fails.
   * @param {string} on @param {string} command @param {string[]} args @param {{ cwd?: string, timeout?: number }} [options]
   * @returns {Promise<{ code: number, stdout: Buffer, stderr: Buffer, truncated: boolean }>}
   */
  async function execOnRaw(on, command, args, { cwd, timeout } = {}) {
    const container = containerName(on);
    if (container) {
      return runInContainer(container, command, args, { cwd, timeout });
    }
    const seconds = Math.min(Math.ceil((timeout ?? MAX_TIMEOUT) / 1000), MAX_TIMEOUT / 1000);
    const result = await run(hc, ["exec", "--json", "--on", on, ...(cwd ? ["--cwd", cwd] : []), "--timeout", String(seconds), "--", command, ...args]);
    /** @type {any} */
    let parsed = null;
    try {
      parsed = JSON.parse(result.stdout);
    } catch {}
    if (!parsed || parsed.error || typeof parsed.code !== "number") {
      throw new Error(parsed?.error?.message ?? (result.stderr.trim() || `hc exec on ${on} exited with code ${result.code}`));
    }
    return { code: parsed.code, stdout: Buffer.from(parsed.stdout ?? "", "base64"), stderr: Buffer.from(parsed.stderr ?? "", "base64"), truncated: Boolean(parsed.truncated) };
  }

  /** @param {string} on @param {string} command @param {string[]} args @param {{ cwd?: string, timeout?: number }} [options] @returns {Promise<ExecResult>} */
  async function execOn(on, command, args, options) {
    const { code, stdout, stderr } = await execOnRaw(on, command, args, options);
    return { code, stdout: stdout.toString("utf8"), stderr: stderr.toString("utf8") };
  }

  /** The file's text on another machine, or null when it is absent. @param {string} on @param {string} file @param {string} encoding */
  async function readOnOrNull(on, file, encoding) {
    const result = await execOnRaw(on, "cat", ["--", file]);
    if (result.code !== 0) {
      const message = result.stderr.toString("utf8").trim();
      if (/no such file/i.test(message)) {
        return null;
      }
      throw new Error(message || `cat ${file} on ${on} exited with code ${result.code}`);
    }
    if (result.truncated) {
      throw new Error(`${file} on ${on} is too large to read`);
    }
    return bytesToText(result.stdout, encoding);
  }

  async function refreshTerminals() {
    try {
      const raw = JSON.parse(await hcRun(["ls", "--json"]));
      terminalCache = (Array.isArray(raw) ? raw : raw?.terminals ?? []).map(toTerminalInfo);
    } catch {
      terminalCache = [];
    }
    return terminalCache;
  }

  return {
    exec: (command, args = [], { cwd, on = null, timeout } = {}) => (on ? execOn(on, command, args, { cwd, timeout }) : run(command, args, { cwd, timeout })),
    fs: {
      read: (file, { on = null, encoding = "utf8" } = {}) => (on ? readOnOrNull(on, file, encoding) : readOrNull(file, encoding)),
      write: async (file, text, expected, { encoding = "utf8", expectedEncoding = encoding, on = null } = {}) => {
        const current = on ? await readOnOrNull(on, file, expectedEncoding) : await readOrNull(file, expectedEncoding);
        if (current !== expected) {
          throw new Error(`${file} changed on disk since it was read`);
        }
        // Encode first: a character the encoding cannot hold must fail before the file is touched.
        const bytes = encodeText(text, encoding);
        if (on) {
          await writeRemoteFile((command, args) => execOn(on, command, args), file, bytes);
          return;
        }
        await mkdir(path.dirname(file), { recursive: true });
        const temp = `${file}.${process.pid}.tmp`;
        await writeFile(temp, bytes);
        await rename(temp, file);
      },
      list: async (folder, { on = null } = {}) => {
        if (on) {
          const result = await execOn(on, "sh", ["-c", LIST_SCRIPT, "herdr-vscode-host", folder]);
          if (result.code !== 0) {
            throw new Error(result.stderr.trim() || `list ${folder} on ${on} exited with code ${result.code}`);
          }
          return parseListing(result.stdout);
        }
        const entries = await readdir(folder, { withFileTypes: true });
        return sortEntries(entries.slice(0, MAX_LIST_ENTRIES).map((entry) => ({ name: entry.name, dir: entry.isDirectory() })));
      },
      watch: (folder) => {
        /** @type {Set<string>} */
        const changed = new Set();
        /** @type {(paths: string[]) => void} */
        let resolve = () => {};
        /** @type {ReturnType<typeof setTimeout> | null} */
        let timer = null;
        const promise = new Promise((done) => {
          resolve = done;
        });
        const watcher = watchFs(folder, { recursive: true }, (_event, name) => {
          changed.add(path.join(folder, String(name ?? "")));
          timer ??= setTimeout(() => finish([...changed]), WATCH_BATCH_MS);
        });
        /** @param {string[]} paths */
        const finish = (paths) => {
          if (timer) {
            clearTimeout(timer);
          }
          watcher.close();
          resolve(paths);
        };
        watcher.on("error", () => finish([]));
        return Object.assign(promise, { cancel: () => finish([]) });
      },
    },
    shared: {
      get: (key) => sharedValues.get(key),
      set: (key, value) => {
        sharedValues.set(key, value);
        hub.sync();
        emit("shared", { key, value });
      },
      on: hub.on,
    },
    settings: {
      get: (section, key, fallback) => readSetting(settings, section, key, fallback),
      set: async (section, key, value) => {
        // JSON turns an undefined value (a reset) into null on the socket: null removes the key.
        const { next, error } = mergeSettingsText(await readOrNull(settingsPath), section, { [key]: value ?? undefined });
        if (error || next === null) {
          throw new Error(`${settingsPath}: ${error}`);
        }
        await mkdir(path.dirname(settingsPath), { recursive: true });
        await writeFile(settingsPath, next, "utf8");
        settings = parseSettings(next).settings;
        emit("settings", settings);
      },
      whenReady: () => (settingsLoad ??= loadSettings()),
    },
    terminals: {
      list: () => terminalCache,
      open: ({ argv, folder } = {}) => {
        const args = ["run", "--bg", "--no-parent", "--outlive-parent", ...(folder ? ["--cwd", folder] : []), ...(argv?.length ? ["--", ...argv] : [])];
        void hcRun(args).then(refreshTerminals, () => {});
      },
      send: async (address, text) => {
        await hcRun(["send", address, text]);
      },
      read: (address, { lines = 0 } = {}) => hcRun(["read", address, "--lines", String(lines)]),
      kill: (address) => {
        void hcRun(["kill", address]).then(refreshTerminals, () => {});
      },
    },
    notify: (notification) => {
      const id = `web-${notificationId++}`;
      emit("notify", { id, ...notification });
      return id;
    },
    openFile: async (file, line = null) => {
      emit("openFile", { path: file, line });
    },
    openUrl: async (url) => {
      emit("openUrl", { url });
    },
    clipboard: {
      read: async () => null,
      write: async () => {
        throw new Error("clipboard: use the browser's clipboard");
      },
    },
    pickFolder: async () => null,
    can: (capability) => SUPPORTED.has(capability),
    settingsSnapshot: () => settings,
    sharedSnapshot: () => Object.fromEntries(sharedValues),
    refreshTerminals,
  };
}

