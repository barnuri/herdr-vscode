// The web server's Host (shared/host.js) over node: child_process, fs/promises, fs.watch, the
// settings file and `hc`. UI members (notify, openFile, openUrl) go to the `emit` callback, which the
// server pushes to the browser; clipboard and pickFolder live in the browser, so `can` says no.
import { execFile } from "node:child_process";
import { watch as watchFs } from "node:fs";
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { createSharedHub, sortEntries, toTerminalInfo } from "../../shared/host.js";
import { mergeSettingsText, parseSettings, readSetting } from "../../shared/settings-core.js";

const MAX_BUFFER = 8 * 1024 * 1024;
const MAX_TIMEOUT = 10 * 60 * 1000;
const MAX_LIST_ENTRIES = 5000;
const WATCH_BATCH_MS = 150;
const SUPPORTED = new Set(["exec", "fs", "watch", "terminals"]);

/** @typedef {import("../../shared/host.js").Host} Host */
/** @typedef {import("../../shared/host.js").ExecResult} ExecResult */
/** @typedef {(event: string, payload: unknown) => void} Emit */

/** @param {string} what @param {string | null | undefined} on */
function localOnly(what, on) {
  if (on) {
    throw new Error(`${what}: the web host runs on this machine only (on: ${on})`);
  }
}

/** @param {string} command @param {string[]} args @param {{ cwd?: string, timeout?: number }} options @returns {Promise<ExecResult>} */
function run(command, args, { cwd, timeout } = {}) {
  const execute = (executable) => new Promise((resolve, reject) => {
    execFile(executable, args, { cwd, timeout: Math.min(timeout ?? MAX_TIMEOUT, MAX_TIMEOUT), maxBuffer: MAX_BUFFER, encoding: "utf8" }, (error, stdout, stderr) => {
      const code = /** @type {any} */ (error)?.code;
      if (error && typeof code !== "number") {
        reject(error);
        return;
      }
      resolve({ code: code ?? 0, stdout, stderr });
    });
  });
  return execute(command).catch((error) => {
    if (command !== "hc" || /** @type {NodeJS.ErrnoException} */ (error).code !== "ENOENT") {
      throw error;
    }
    return execute(path.join(homedir(), ".local/bin/hc"));
  });
}

/** @param {string} file */
async function readOrNull(file) {
  try {
    return await readFile(file, "utf8");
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
export function createNodeHost({ settingsPath = path.join(homedir(), ".config/herdr-vscode/settings.json"), emit = () => {}, hc = "hc" } = {}) {
  /** @type {Map<string, unknown>} */
  const sharedValues = new Map();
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
    exec: (command, args = [], { cwd, on = null, timeout } = {}) => {
      localOnly("exec", on);
      return run(command, args, { cwd, timeout });
    },
    fs: {
      read: async (file, { on = null } = {}) => {
        localOnly("fs.read", on);
        return readOrNull(file);
      },
      write: async (file, text, expected) => {
        const current = await readOrNull(file);
        if (current !== expected) {
          throw new Error(`${file} changed on disk since it was read`);
        }
        await mkdir(path.dirname(file), { recursive: true });
        const temp = `${file}.${process.pid}.tmp`;
        await writeFile(temp, text, "utf8");
        await rename(temp, file);
      },
      list: async (folder, { on = null } = {}) => {
        localOnly("fs.list", on);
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
        const { next, error } = mergeSettingsText(await readOrNull(settingsPath), section, { [key]: value });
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

