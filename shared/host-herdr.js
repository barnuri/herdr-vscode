// The desktop Host: each member maps onto a herdr API. A view calls `host.sync()` in render(),
// because Herdr re-renders every mod on a shared() change but has no per-key change event.
import { exec, hc, readTextFile, writeTextFile, watchFolder, shared, setShared, terminals, run, notify, pickFolder } from "herdr";
import { CAPABILITIES, createSharedHub, parseListing, toTerminalInfo } from "./host.js";
import { getSetting, setSetting, loadSettings } from "./settings.js";
import { openPath } from "./links.js";

const MAX_LIST_ENTRIES = 5000;
const LIST_SCRIPT = `cd -- "$1" || exit 2; n=0; for p in * .[!.]* ..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; if [ -d "$p" ]; then printf 'd\\0%s\\0' "$p"; else printf 'f\\0%s\\0' "$p"; fi; n=$((n+1)); [ $n -ge ${MAX_LIST_ENTRIES} ] && break; done; exit 0`;
const NEEDS_APP = new Set(["clipboard", "openUrl"]);

/** @typedef {import("./host.js").Host} Host */
/** @typedef {{ open_url(url: string): void, read_from_clipboard(): string | undefined, write_to_clipboard(text: string): void }} AppContext */

/** @param {string} what @param {import("./host.js").ExecResult} result */
function checkResult(what, result) {
  if (result.code !== 0) {
    throw new Error(result.stderr.trim() || `${what} exited with code ${result.code}`);
  }
  return result;
}

/**
 * @param {{ app?: () => AppContext | null }} [options]
 *   `app`: the latest gpui App context (the `cx` of a render or callback); clipboard and openUrl need one.
 * @returns {Host & { sync(): void }}
 */
export function createHerdrHost({ app = () => null } = {}) {
  const hub = createSharedHub(shared);

  const requireApp = (/** @type {string} */ what) => {
    const context = app();
    if (!context) {
      throw new Error(`${what} needs an app context: pass createHerdrHost({ app })`);
    }
    return context;
  };

  return {
    exec: (command, args = [], options = {}) => exec(command, args, options),
    fs: {
      read: (path, { on = null } = {}) => readTextFile(path, { on }),
      write: async (path, text, expected) => {
        await writeTextFile(path, text, expected);
      },
      list: async (path, { on = null } = {}) => parseListing(checkResult(`list ${path}`, await exec("sh", ["-c", LIST_SCRIPT, "herdr-vscode-host", path], { on })).stdout),
      watch: (path) => watchFolder(path),
    },
    shared: {
      get: (key) => shared(key),
      set: (key, value) => {
        setShared(key, value);
        hub.sync();
      },
      on: hub.on,
    },
    settings: {
      get: (section, key, fallback) => getSetting(section, key, fallback),
      set: (section, key, value) => setSetting(section, key, value),
      whenReady: async () => {
        await loadSettings();
      },
    },
    terminals: {
      list: () => terminals().map(toTerminalInfo),
      open: (options = {}) => {
        run("terminal.open", { ...options });
      },
      send: async (address, text) => {
        checkResult(`hc send ${address}`, await hc(["send", address, text]));
      },
      read: async (address, { lines = 0 } = {}) => checkResult(`hc read ${address}`, await hc(["read", address, "--lines", String(lines)])).stdout,
      kill: (address) => {
        run("terminal.kill", { terminal: address });
      },
    },
    notify: (notification) => notify(notification),
    openFile: async (path, line = null) => { await openPath(path, line); },
    openUrl: async (url) => {
      requireApp("openUrl").open_url(url);
    },
    clipboard: {
      read: async () => requireApp("clipboard.read").read_from_clipboard() ?? null,
      write: async (text) => {
        requireApp("clipboard.write").write_to_clipboard(text);
      },
    },
    pickFolder: () => pickFolder(),
    can: (capability) => CAPABILITIES.includes(capability) && (!NEEDS_APP.has(capability) || Boolean(app())),
    sync: hub.sync,
  };
}
