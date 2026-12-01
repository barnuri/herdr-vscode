// The browser's Host (shared/host.js): a proxy that sends each server-side call as a JSON-RPC
// request over a WebSocket to web/server/server.js. Synchronous members (shared.get, settings.get,
// terminals.list, can) read mirrors that the server fills with its "hello" message and keeps
// current with pushes. UI members (notify, openFile, openUrl, clipboard) run in the page.
// Runs in a browser and in node 22+ (global WebSocket), so tests use it too.
import { createSharedHub } from "../../shared/host.js";
import { CANCEL_METHOD, rpcRequest } from "../../shared/web-rpc-core.js";

/** @typedef {import("../../shared/host.js").Host} Host */
/** @typedef {import("../../shared/host.js").Notification} Notification */
/** @typedef {import("../../shared/host.js").TerminalInfo} TerminalInfo */

/**
 * @typedef {object} PageHooks
 * @property {(notification: Notification & { id: string }) => void} [notify] Shows a toast.
 * @property {(path: string, line: number | null) => void} [openFile] Routes to the file view.
 * @property {(url: string) => void} [openUrl]
 * @property {{ readText(): Promise<string>, writeText(text: string): Promise<void> } | null} [clipboard]
 */

const BROWSER_CAPABILITIES = ["clipboard", "openUrl"];

/**
 * Connects and resolves once the server's "hello" arrived.
 * @param {string} url `ws://127.0.0.1:7878/rpc` (a browser sends the cookie; node adds `?token=`).
 * @param {PageHooks} [hooks]
 * @returns {Promise<Host & { close(): void, call(method: string, ...params: unknown[]): Promise<any> }>}
 */
export async function connectWsHost(url, hooks = {}) {
  const socket = new WebSocket(url);
  let nextId = 1;
  /** @type {Map<number, { resolve: (value: any) => void, reject: (error: Error) => void, timer: ReturnType<typeof setTimeout> | null }>} */
  const pending = new Map();
  /** @type {Map<string, unknown>} */
  const sharedValues = new Map();
  const hub = createSharedHub((key) => sharedValues.get(key));
  /** @type {Record<string, any>} */
  let settings = {};
  /** @type {TerminalInfo[]} */
  let terminals = [];
  let app = {};
  /** @type {Set<string>} */
  let serverCapabilities = new Set();
  let nextNotificationId = 1;
  const clipboard = hooks.clipboard ?? globalThis.navigator?.clipboard ?? null;

  /** @type {(value?: unknown) => void} */
  let helloResolve = () => {};
  /** @type {(error: Error) => void} */
  let helloReject = () => {};
  const hello = new Promise((resolve, reject) => {
    helloResolve = resolve;
    helloReject = reject;
  });

  /** @param {string} method @param {any} params */
  function onPush(method, params) {
    if (method === "hello") {
      serverCapabilities = new Set(params.capabilities ?? []);
      settings = params.settings ?? {};
      terminals = params.terminals ?? [];
      app = params.app ?? {};
      for (const [key, value] of Object.entries(params.shared ?? {})) {
        sharedValues.set(key, value);
      }
      hub.sync();
      helloResolve();
    } else if (method === "shared") {
      sharedValues.set(params.key, params.value);
      hub.sync();
    } else if (method === "settings") {
      settings = params ?? {};
    } else if (method === "notify") {
      hooks.notify?.(params);
    } else if (method === "openFile") {
      hooks.openFile?.(params.path, params.line ?? null);
    } else if (method === "openUrl") {
      openUrlLocally(params.url);
    }
  }

  socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data));
    if (message.id === undefined || message.id === null) {
      if (message.method) {
        onPush(message.method, message.params);
      }
      return;
    }
    const waiter = pending.get(message.id);
    if (!waiter) {
      return;
    }
    pending.delete(message.id);
    if (waiter.timer) {
      clearTimeout(waiter.timer);
    }
    if (message.error) {
      waiter.reject(new Error(message.error.message));
    } else {
      waiter.resolve(message.result);
    }
  });

  const failAll = (/** @type {string} */ reason) => {
    const error = new Error(reason);
    helloReject(error);
    for (const waiter of pending.values()) {
      if (waiter.timer) {
        clearTimeout(waiter.timer);
      }
      waiter.reject(error);
    }
    pending.clear();
  };
  socket.addEventListener("close", () => failAll("web host: connection closed"));
  socket.addEventListener("error", () => failAll("web host: connection failed (wrong token or Origin?)"));

  /** @param {string} method @param {unknown[]} params @returns {{ id: number, promise: Promise<any> }} */
  function send(method, params) {
    const id = nextId++;
    const promise = new Promise((resolve, reject) => {
      if (socket.readyState !== WebSocket.OPEN) {
        reject(new Error("web host: not connected"));
        return;
      }
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`web host: ${method} timed out`));
      }, 15_000);
      pending.set(id, { resolve, reject, timer });
      socket.send(JSON.stringify(rpcRequest(id, method, params)));
    });
    return { id, promise };
  }

  /** @param {string} method @param {...unknown} params */
  const call = (method, ...params) => send(method, params).promise;

  /** @param {string} link */
  function openUrlLocally(link) {
    if (hooks.openUrl) {
      hooks.openUrl(link);
    } else {
      globalThis.open?.(link, "_blank", "noopener");
    }
  }

  await hello;

  return {
    app,
    exec: (command, args = [], options = {}) => call("exec", command, args, options),
    fs: {
      read: (path, options = {}) => call("fs.read", path, options),
      write: (path, text, expected) => call("fs.write", path, text, expected),
      list: (path, options = {}) => call("fs.list", path, options),
      watch: (path) => {
        const { id, promise } = send("fs.watch", [path]);
        return Object.assign(promise, {
          cancel: () => {
            void call(CANCEL_METHOD, id).catch(() => {});
          },
        });
      },
    },
    shared: {
      get: (key) => sharedValues.get(key),
      set: (key, value) => {
        sharedValues.set(key, value);
        hub.sync();
        void call("shared.set", key, value).catch(() => {});
      },
      on: hub.on,
    },
    settings: {
      get: (section, key, fallback) => settings?.[section]?.[key] ?? fallback,
      set: async (section, key, value) => {
        await call("settings.set", section, key, value);
        settings = { ...settings, [section]: { ...settings[section], [key]: value } };
      },
      whenReady: async () => {
        await hello;
      },
    },
    terminals: {
      // The last known list; each call also asks the server for a fresh one.
      list: () => {
        void call("terminals.refresh").then((fresh) => {
          terminals = fresh;
        }, () => {});
        return terminals;
      },
      open: (options = {}) => {
        void call("terminals.open", options).catch(() => {});
      },
      send: (address, text) => call("terminals.send", address, text),
      read: (address, options = {}) => call("terminals.read", address, options),
      kill: (address) => {
        void call("terminals.kill", address).catch(() => {});
      },
    },
    notify: (notification) => {
      const id = `page-${nextNotificationId++}`;
      hooks.notify?.({ id, ...notification });
      return id;
    },
    openFile: async (path, line = null) => {
      hooks.openFile?.(path, line);
    },
    openUrl: async (link) => {
      openUrlLocally(link);
    },
    proxy: {
      open: (target) => call("proxy.open", target),
      list: () => call("proxy.list"),
      close: (port) => call("proxy.close", port),
    },
    clipboard: {
      read: async () => (clipboard ? clipboard.readText() : null),
      write: async (text) => {
        if (!clipboard) {
          throw new Error("clipboard: not available in this page");
        }
        await clipboard.writeText(text);
      },
    },
    pickFolder: async () => null,
    can: (capability) => serverCapabilities.has(capability) || (BROWSER_CAPABILITIES.includes(capability) && (capability !== "clipboard" || Boolean(clipboard))),
    close: () => socket.close(),
    call,
  };
}
