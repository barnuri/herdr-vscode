// View-model code reaches the outside world only through a Host, never through `herdr` or `gpui-kit`,
// so the same code runs in the desktop mods, the web version and node tests.

/**
 * @typedef {{ code: number, stdout: string, stderr: string }} ExecResult
 * @typedef {{ cwd?: string, on?: string | null, timeout?: number }} ExecOptions
 * @typedef {{ on?: string | null }} MachineOptions
 * @typedef {{ name: string, dir: boolean }} DirEntry
 * @typedef {Promise<string[]> & { cancel(): void }} FolderWatch
 *
 * @typedef {object} HostFs
 * @property {(path: string, options?: MachineOptions & { encoding?: string }) => Promise<string | null>} read
 *   UTF-8 text, or null when the file is absent. `encoding` (shared/encoding-core.js id) reads the file in that
 *   encoding; "base64" returns the bytes. The desktop host reads UTF-8 only.
 * @property {(path: string, text: string, expected: string | null, options?: MachineOptions & { encoding?: string, expectedEncoding?: string }) => Promise<void>} write
 *   Writes only if the file still holds `expected` (null: the file must not exist). Rejects on a stale snapshot.
 *   `encoding` writes the text in that encoding; `expectedEncoding` (default: `encoding`) is the one the file is
 *   read with for the stale check. The desktop host writes UTF-8 only.
 * @property {(path: string, options?: MachineOptions) => Promise<DirEntry[]>} list
 *   The folder's entries, folders first, in natural name order.
 * @property {(path: string) => FolderWatch} watch
 *   Resolves with the changed absolute paths of the next batch; `cancel()` resolves it with [].
 *
 * @typedef {(value: unknown, previous: unknown) => void} SharedListener
 * @typedef {object} HostShared
 * @property {(key: string) => unknown} get
 * @property {(key: string, value: unknown) => void} set
 * @property {(key: string, listener: SharedListener) => () => void} on
 *   Calls `listener` when the key's value changes; returns the unsubscribe function.
 *
 * @typedef {object} HostSettings
 * @property {(section: string, key: string, fallback?: unknown) => unknown} get
 * @property {(section: string, key: string, value: unknown) => Promise<void>} set
 * @property {() => Promise<void>} whenReady Resolves once the settings file is read.
 *
 * @typedef {{ address: string, name: string | null, cwd: string | null, status: string | null, live: boolean, agent: boolean }} TerminalInfo
 * @typedef {{ argv?: string[], folder?: string, place?: "tab" | "right" | "down" }} TerminalOpenOptions
 * @typedef {object} HostTerminals
 * @property {() => TerminalInfo[]} list
 * @property {() => Promise<TerminalInfo[]>} [refresh] Reads the terminals again and resolves with the fresh list. `list` may be a step behind.
 * @property {(options?: TerminalOpenOptions) => void} open
 * @property {(address: string, text: string) => Promise<void>} send Pastes the text and presses Enter.
 * @property {(address: string, options?: { lines?: number }) => Promise<string>} read
 *   The screen, plus `lines` lines of history above it.
 * @property {(address: string) => void} kill
 *
 * @typedef {{ name: string, args?: Record<string, unknown> }} NotifyAction
 * @typedef {{ title: string, body?: string, level?: "info" | "success" | "warning" | "error", timeout?: number, action?: NotifyAction }} Notification
 *
 * @typedef {object} HostClipboard
 * @property {() => Promise<string | null>} read
 * @property {(text: string) => Promise<void>} write
 *
 * @typedef {"exec" | "fs" | "watch" | "terminals" | "clipboard" | "openUrl" | "pickFolder" | "panes" | "dragPaths" | "machines"} Capability
 *
 * @typedef {object} Host
 * @property {(command: string, args?: string[], options?: ExecOptions) => Promise<ExecResult>} exec
 *   Rejects when the program can't start; a non-zero exit resolves with its code.
 * @property {HostFs} fs
 * @property {HostShared} shared
 * @property {HostSettings} settings
 * @property {HostTerminals} terminals
 * @property {(notification: Notification) => string} notify Returns the notification's id.
 * @property {(path: string, line?: number | null) => Promise<void>} openFile Opens an absolute path in the file editor.
 * @property {(url: string) => Promise<void>} openUrl
 * @property {HostClipboard} clipboard
 * @property {() => Promise<string | null>} pickFolder The chosen folder, or null when cancelled.
 * @property {(capability: Capability) => boolean} can
 *   False for what this host can't do: a renderer hides the action instead of calling it.
 */

/** @type {readonly Capability[]} */
export const CAPABILITIES = Object.freeze(["exec", "fs", "watch", "terminals", "clipboard", "openUrl", "pickFolder", "panes", "dragPaths", "machines"]);

const naturalOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** @param {DirEntry} left @param {DirEntry} right */
const byFolderThenName = (left, right) => Number(right.dir) - Number(left.dir) || naturalOrder.compare(left.name, right.name);

/** @param {DirEntry[]} entries @returns {DirEntry[]} */
// oxlint-disable-next-line unicorn/no-array-sort -- sorts a copy; the shared typecheck targets ES2022, which has no toSorted
export const sortEntries = (entries) => [...entries].sort(byFolderThenName);

// Reads the `d\0name\0f\0name\0...` output of a folder-listing script.
/** @param {string} stdout @returns {DirEntry[]} */
export function parseListing(stdout) {
  const fields = stdout.split("\0");
  /** @type {DirEntry[]} */
  const entries = [];
  for (let index = 0; index + 1 < fields.length; index += 2) {
    entries.push({ name: fields[index + 1], dir: fields[index] === "d" });
  }
  return sortEntries(entries);
}

// Maps one terminal as `hc ls --json` (or herdr's terminals()) describes it.
/** @param {Record<string, any>} raw @returns {TerminalInfo} */
export function toTerminalInfo(raw) {
  const report = raw.program ?? null;
  return {
    address: String(raw.address),
    name: raw.name ?? null,
    cwd: raw.cwd ?? null,
    status: typeof raw.status === "string" ? raw.status : null,
    live: (raw.state ?? "live") === "live",
    agent: Boolean(report?.agent ?? (typeof raw.status === "string")),
  };
}

// Change listeners for a key-value store that only says "something changed": `sync()` compares
// every watched key with its last value and calls the listeners of the keys that changed.
/** @param {(key: string) => unknown} read */
export function createSharedHub(read) {
  /** @type {Map<string, { last: unknown, listeners: Set<SharedListener> }>} */
  const watched = new Map();

  /** @param {string} key @param {SharedListener} listener */
  function on(key, listener) {
    let entry = watched.get(key);
    if (!entry) {
      entry = { last: read(key), listeners: new Set() };
      watched.set(key, entry);
    }
    entry.listeners.add(listener);
    return () => {
      entry.listeners.delete(listener);
      if (!entry.listeners.size) {
        watched.delete(key);
      }
    };
  }

  function sync() {
    for (const [key, state] of Array.from(watched)) {
      const value = read(key);
      if (Object.is(value, state.last)) {
        continue;
      }
      const previous = state.last;
      state.last = value;
      for (const listener of Array.from(state.listeners)) {
        listener(value, previous);
      }
    }
  }

  return { on, sync };
}
