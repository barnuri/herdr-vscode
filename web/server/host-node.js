// The web server's Host (shared/host.js) over node: child_process, fs/promises, fs.watch, the
// settings file and `hc`. UI members (notify, openFile, openUrl) go to the `emit` callback, which the
// server pushes to the browser; clipboard and pickFolder live in the browser, so `can` says no.
import { execFile } from "node:child_process";
import { statSync, watch as watchFs } from "node:fs";
import { mkdir, readFile, readdir, realpath, rename, stat, unlink, writeFile } from "node:fs/promises";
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
const SETTINGS_WATCH_MS = 100;
const SETTINGS_COMMIT_ATTEMPTS = 3;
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
 * @typedef {{ write: boolean, value?: unknown, result?: any }} SettingsOutcome What a settings transaction decides: write `value` (undefined removes the key) or leave the file alone.
 * @typedef {{ settings: Record<string, any>, error: string | null }} SettingsState
 */

/**
 * @param {{ settingsPath?: string, emit?: Emit, hc?: string }} [options]
 *   `settingsPath`: defaults to ~/.config/herdr-vscode/settings.json.
 *   `emit`: receives "shared", "settings", "notify", "openFile" and "openUrl" events for the clients.
 * @returns {Host & {
 *   settingsSnapshot(): Record<string, any>,
 *   sharedSnapshot(): Record<string, unknown>,
 *   refreshTerminals(): Promise<import("../../shared/host.js").TerminalInfo[]>,
 *   close(): void,
 *   settings: Host["settings"] & {
 *     update(section: string, key: string, mutate: (current: unknown, all: Record<string, any>) => SettingsOutcome): Promise<any>,
 *     refresh(): Promise<boolean>,
 *     status(): { error: string | null },
 *     onChange(listener: (state: SettingsState) => void): () => void,
 *   },
 * }}
 */
export function createNodeHost({ settingsPath = path.join(homedir(), ".config/herdr-vscode/settings.json"), emit = () => {}, hc = resolveHc() } = {}) {
  /** @type {Map<string, unknown>} */
  // The Projects, Pending and Updates views read config files under this folder (the app mods use home() from "herdr").
  // "herdr-vscode.settingsPath" is the real settings.json path: the web Settings editor opens it as a file tab.
  const sharedValues = new Map([["herdr-vscode.home", homedir()], ["herdr-vscode.settingsPath", settingsPath]]);
  const hub = createSharedHub((key) => sharedValues.get(key));
  /** @type {Record<string, any>} */
  let settings = {};
  /** @type {Promise<void> | null} */
  let settingsLoad = null;
  // The text of settings.json last read or written (null: the file is absent), the reason it cannot be used, and the
  // single queue every settings write and disk re-read goes through.
  /** @type {string | null | undefined} */
  let settingsText;
  /** @type {string | null} */
  let settingsError = null;
  /** @type {Promise<unknown>} */
  let settingsQueue = Promise.resolve();
  let tempCounter = 0;
  /** @type {Set<(state: SettingsState) => void>} */
  const settingsListeners = new Set();
  /** @type {import("node:fs").FSWatcher[]} */
  let settingsWatchers = [];
  /** @type {ReturnType<typeof setTimeout> | null} */
  let settingsTimer = null;
  /** @type {import("../../shared/host.js").TerminalInfo[]} */
  let terminalCache = [];
  let notificationId = 1;

  /** @template T @param {() => Promise<T>} task @returns {Promise<T>} */
  function enqueueSettings(task) {
    const result = settingsQueue.then(task);
    settingsQueue = result.catch(() => {});
    return result;
  }

  /** @param {string | null} text Takes the text read from disk as the current settings. Resolves true when the state changed. */
  function observeSettings(text) {
    const { settings: parsed, error } = parseSettings(text);
    const message = error ? `${settingsPath}: ${error}` : null;
    const changed = text !== settingsText || message !== settingsError;
    settingsText = text;
    settingsError = message;
    if (!error) {
      settings = parsed;
    }
    if (changed) {
      emit("settings", settings);
      for (const listener of settingsListeners) {
        try {
          listener({ settings, error: settingsError });
        } catch {}
      }
    }
    return changed;
  }

  /** An unreadable file (not just absent) is an error state: it fails closed, it is not "no settings". */
  async function readSettingsFile() {
    try {
      return { text: await readOrNull(settingsPath), failure: null };
    } catch (error) {
      return { text: null, failure: `${settingsPath}: ${/** @type {Error} */ (error).message}` };
    }
  }

  function refreshSettings() {
    return enqueueSettings(async () => {
      const { text, failure } = await readSettingsFile();
      if (failure) {
        const changed = failure !== settingsError;
        settingsError = failure;
        settingsText = undefined;
        if (changed) {
          for (const listener of settingsListeners) {
            try {
              listener({ settings, error: settingsError });
            } catch {}
          }
        }
        return changed;
      }
      return observeSettings(text);
    });
  }

  /** Watches the folder, not the file: an atomic replace swaps the file's inode. Never keeps the process alive. */
  async function startSettingsWatch() {
    if (settingsWatchers.length > 0) {
      return;
    }
    const folders = new Set([path.dirname(settingsPath)]);
    try {
      folders.add(path.dirname(await realpath(settingsPath)));
    } catch {}
    const name = path.basename(settingsPath);
    for (const folder of folders) {
      try {
        const watcher = watchFs(folder, { persistent: false }, (_event, changed) => {
          if (changed && !String(changed).startsWith(name)) {
            return;
          }
          clearTimeout(settingsTimer ?? undefined);
          settingsTimer = setTimeout(() => {
            settingsTimer = null;
            void refreshSettings().catch(() => {});
          }, SETTINGS_WATCH_MS);
        });
        watcher.on("error", () => {});
        settingsWatchers.push(watcher);
      } catch {}
    }
  }

  async function loadSettings() {
    const { text, failure } = await readSettingsFile();
    if (failure) {
      settingsError = failure;
      await startSettingsWatch();
      throw new Error(failure);
    }
    observeSettings(text);
    await startSettingsWatch();
    if (settingsError) {
      throw new Error(settingsError);
    }
  }

  /** Writes next over the file atomically (temp file in the same folder, then rename). False when the file changed meanwhile. @param {string} target @param {string} next @param {string | null} expected */
  async function replaceSettingsFile(target, next, expected) {
    await mkdir(path.dirname(target), { recursive: true });
    let mode = 0o600;
    try {
      mode = (await stat(target)).mode & 0o777;
    } catch {}
    const temp = `${target}.${process.pid}.${tempCounter++}.tmp`;
    try {
      await writeFile(temp, next, { encoding: "utf8", mode });
      // An outside writer is not locked out: if the file moved on since our read, retry on the new content.
      if ((await readOrNull(target)) !== expected) {
        await unlink(temp);
        return false;
      }
      await rename(temp, target);
      return true;
    } catch (error) {
      await unlink(temp).catch(() => {});
      throw error;
    }
  }

  /**
   * One serialized read-modify-write of `section.key`: read the file again, ask `mutate` (it must be pure: it can run again after an outside write) and
   * write the result atomically, keeping every other setting. A broken file is never overwritten.
   * @param {string} section @param {string} key @param {(current: unknown, all: Record<string, any>) => SettingsOutcome} mutate
   */
  function updateSetting(section, key, mutate) {
    return enqueueSettings(async () => {
      let target = settingsPath;
      try {
        target = await realpath(settingsPath);
      } catch {}
      for (let attempt = 0; attempt < SETTINGS_COMMIT_ATTEMPTS; attempt++) {
        const text = await readOrNull(target);
        const { settings: current, error } = parseSettings(text);
        if (error) {
          settingsError = `${settingsPath}: ${error}`;
          throw new Error(settingsError);
        }
        const outcome = mutate(readSetting(current, section, key), current);
        if (!outcome?.write) {
          observeSettings(text);
          return outcome?.result;
        }
        const { next, error: mergeError } = mergeSettingsText(text, section, { [key]: outcome.value });
        if (mergeError || next === null) {
          throw new Error(`${settingsPath}: ${mergeError}`);
        }
        if (await replaceSettingsFile(target, next, text)) {
          observeSettings(next);
          void startSettingsWatch();
          return outcome.result;
        }
      }
      throw new Error(`${settingsPath} keeps changing; try again`);
    });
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
      // JSON turns an undefined value (a reset) into null on the socket: null removes the key.
      set: async (section, key, value) => {
        await updateSetting(section, key, () => ({ write: true, value: value ?? undefined }));
      },
      update: updateSetting,
      refresh: refreshSettings,
      status: () => ({ error: settingsError }),
      onChange: (listener) => {
        settingsListeners.add(listener);
        return () => settingsListeners.delete(listener);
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
    close: () => {
      clearTimeout(settingsTimer ?? undefined);
      settingsTimer = null;
      for (const watcher of settingsWatchers) {
        watcher.close();
      }
      settingsWatchers = [];
      settingsListeners.clear();
    },
  };
}

