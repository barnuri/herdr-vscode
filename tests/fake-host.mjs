// An in-memory Host for unit tests: files, shared values, settings and terminals live in plain maps,
// and every outward call (exec, notify, openFile, ...) is recorded in `calls`.
import { CAPABILITIES, createSharedHub, sortEntries } from "../shared/host.js";

/** @typedef {import("../shared/host.js").Host} Host */
/** @typedef {import("../shared/host.js").ExecResult} ExecResult */
/** @typedef {import("../shared/host.js").TerminalInfo} TerminalInfo */

const OK = Object.freeze({ code: 0, stdout: "", stderr: "" });

/**
 * @param {{
 *   files?: Record<string, string>,
 *   shared?: Record<string, unknown>,
 *   settings?: Record<string, Record<string, unknown>>,
 *   terminals?: TerminalInfo[],
 *   screens?: Record<string, string>,
 *   exec?: (command: string, args: string[], options: object) => Partial<ExecResult> | Promise<Partial<ExecResult>>,
 *   capabilities?: string[],
 *   clipboard?: string | null,
 *   pickedFolder?: string | null,
 *   app?: Record<string, unknown>,
 * }} [seed]
 */
export function createFakeHost(seed = {}) {
  const files = new Map(Object.entries(seed.files ?? {}));
  const sharedValues = new Map(Object.entries(seed.shared ?? {}));
  const settings = structuredClone(seed.settings ?? {});
  const terminalList = [...(seed.terminals ?? [])];
  const screens = { ...seed.screens };
  const capabilities = new Set(seed.capabilities ?? CAPABILITIES);
  /** @type {Set<{ path: string, resolve: (paths: string[]) => void }>} */
  const watchers = new Set();
  /** @type {Array<{ type: string, args: unknown[] }>} */
  const calls = [];
  let clipboard = seed.clipboard ?? null;
  let nextNotificationId = 1;
  const hub = createSharedHub((key) => sharedValues.get(key));

  const record = (/** @type {string} */ type, /** @type {unknown[]} */ ...args) => calls.push({ type, args });

  /** @param {string} path */
  function fireWatchers(path) {
    for (const watcher of watchers) {
      if (path === watcher.path || path.startsWith(`${watcher.path}/`)) {
        watchers.delete(watcher);
        watcher.resolve([path]);
      }
    }
  }

  /** @param {string} dir */
  function listDir(dir) {
    const prefix = dir.endsWith("/") ? dir : `${dir}/`;
    /** @type {Map<string, boolean>} */
    const entries = new Map();
    for (const path of files.keys()) {
      if (path.startsWith(prefix)) {
        const [name, ...rest] = path.slice(prefix.length).split("/");
        entries.set(name, entries.get(name) || rest.length > 0);
      }
    }
    if (!entries.size) {
      throw new Error(`list ${dir}: no such folder`);
    }
    return sortEntries([...entries].map(([name, isDir]) => ({ name, dir: isDir })));
  }

  /** @type {Host} */
  const host = {
    app: seed.app ?? {},
    exec: async (command, args = [], options = {}) => {
      record("exec", command, args, options);
      return { ...OK, ...(await seed.exec?.(command, args, options)) };
    },
    fs: {
      read: async (path) => files.get(path) ?? null,
      write: async (path, text, expected) => {
        if ((files.get(path) ?? null) !== expected) {
          throw new Error(`write ${path}: the file changed since it was read`);
        }
        files.set(path, text);
        fireWatchers(path);
      },
      list: async (path) => listDir(path),
      watch: (path) => {
        /** @type {{ path: string, resolve: (paths: string[]) => void }} */
        const watcher = { path, resolve: () => {} };
        const promise = new Promise((resolve) => {
          watcher.resolve = resolve;
        });
        watchers.add(watcher);
        return Object.assign(promise, {
          cancel: () => {
            watchers.delete(watcher);
            watcher.resolve([]);
          },
        });
      },
    },
    shared: {
      get: (key) => sharedValues.get(key),
      set: (key, value) => {
        sharedValues.set(key, value);
        hub.sync();
      },
      on: hub.on,
    },
    settings: {
      get: (section, key, fallback) => settings[section]?.[key] ?? fallback,
      set: async (section, key, value) => {
        settings[section] = { ...settings[section], [key]: value };
      },
      whenReady: async () => {},
    },
    terminals: {
      list: () => [...terminalList],
      open: (options = {}) => {
        record("terminals.open", options);
      },
      send: async (address, text) => {
        record("terminals.send", address, text);
      },
      read: async (address) => {
        if (!(address in screens)) {
          throw new Error(`hc read ${address}: no such terminal`);
        }
        return screens[address];
      },
      kill: (address) => {
        record("terminals.kill", address);
        const index = terminalList.findIndex((terminal) => terminal.address === address);
        if (index >= 0) {
          terminalList[index] = { ...terminalList[index], live: false };
        }
      },
    },
    notify: (notification) => {
      record("notify", notification);
      return `n${nextNotificationId++}`;
    },
    openFile: async (path, line = null) => {
      record("openFile", path, line);
    },
    openUrl: async (url) => {
      record("openUrl", url);
    },
    clipboard: {
      read: async () => clipboard,
      write: async (text) => {
        clipboard = text;
      },
    },
    pickFolder: async () => {
      record("pickFolder");
      return seed.pickedFolder ?? null;
    },
    can: (capability) => capabilities.has(capability),
  };

  return Object.assign(host, {
    calls,
    files,
    // A change made outside this host (another mod or a browser tab) to a shared value.
    /** @param {string} key @param {unknown} value */
    setSharedFromOutside(key, value) {
      sharedValues.set(key, value);
      hub.sync();
    },
  });
}
