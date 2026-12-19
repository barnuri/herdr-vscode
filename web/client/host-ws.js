import { createSharedHub } from "../../shared/host.js";
import { connectionState, reconnectDelay } from "../../shared/web-connection-core.js";
import { CANCEL_METHOD, rpcRequest, rpcTimeoutMs } from "../../shared/web-rpc-core.js";

/** @typedef {import("../../shared/host.js").Host} Host */
/** @typedef {import("../../shared/host.js").Notification} Notification */
/** @typedef {import("../../shared/host.js").TerminalInfo} TerminalInfo */

/**
 * @typedef {object} PageHooks
 * @property {(notification: Notification & { id: string }) => void} [notify]
 * @property {(path: string, line: number | null) => void} [openFile]
 * @property {(url: string) => void} [openUrl]
 * @property {(state: { state: string, attempt: number, delay: number, version?: string }) => void} [connection]
 * @property {{ readText(): Promise<string>, writeText(text: string): Promise<void> } | null} [clipboard]
 */

const BROWSER_CAPABILITIES = ["clipboard", "openUrl"];

export async function connectWsHost(url, hooks = {}) {
  let socket;
  let nextId = 1;
  let closed = false;
  let greeted = false;
  let reconnectTimer = 0;
  let socketGeneration = 0;
  let connection = { state: "connected", attempt: 0, delay: 0 };
  /** @type {Map<number, { resolve: (value: any) => void, reject: (error: Error) => void, timer: ReturnType<typeof setTimeout> | null }>} */
  const pending = new Map();
  /** @type {Map<string, { resolve: (paths: string[]) => void, requestId: number, generation: number }>} */
  const watches = new Map();
  /** @type {Map<string, unknown>} */
  const sharedValues = new Map();
  const hub = createSharedHub((key) => sharedValues.get(key));
  let settings = {};
  /** @type {Set<(settings: object) => void>} */
  const settingsListeners = new Set();
  /** @type {TerminalInfo[]} */
  let terminals = [];
  let app = {};
  let version = "";
  let serverCapabilities = new Set();
  let nextNotificationId = 1;
  const clipboard = hooks.clipboard ?? globalThis.navigator?.clipboard ?? null;
  let helloResolve = () => {};
  let helloReject = () => {};
  const hello = new Promise((resolve, reject) => {
    helloResolve = resolve;
    helloReject = reject;
  });

  function note(next) {
    connection = next;
    hooks.connection?.({ ...connection, version });
  }

  function failAll(reason) {
    const error = new Error(reason);
    for (const waiter of pending.values()) {
      if (waiter.timer) {
        clearTimeout(waiter.timer);
      }
      waiter.reject(error);
    }
    pending.clear();
  }

  function restoreWatches() {
    for (const [path, watcher] of watches) {
      const generation = ++watcher.generation;
      const { id, promise } = send("fs.watch", [path]);
      watcher.requestId = id;
      void promise.then((paths) => {
        if (watches.get(path) === watcher && watcher.generation === generation) {
          watcher.resolve(paths);
        }
      }, () => {});
    }
  }

  function onPush(method, params) {
    if (method === "hello") {
      const nextVersion = String(params.version ?? "");
      const changed = Boolean(version && nextVersion && version !== nextVersion);
      version = nextVersion;
      serverCapabilities = new Set(params.capabilities ?? []);
      settings = params.settings ?? {};
      terminals = params.terminals ?? [];
      app = params.app ?? {};
      for (const [key, value] of Object.entries(params.shared ?? {})) {
        sharedValues.set(key, value);
      }
      hub.sync();
      note(connectionState(connection, "connected"));
      restoreWatches();
      if (changed) {
        hooks.notify?.({ id: `version-${Date.now()}`, title: "New version", body: "Reload to use the latest web build.", action: "reload" });
      }
      if (!greeted) {
        greeted = true;
        helloResolve();
      }
    } else if (method === "shared") {
      sharedValues.set(params.key, params.value);
      hub.sync();
    } else if (method === "settings") {
      settings = params ?? {};
      hooks.settings?.(settings);
      for (const listener of Array.from(settingsListeners)) {
        listener(settings);
      }
    } else if (method === "notify") {
      hooks.notify?.(params);
    } else if (method === "openFile") {
      hooks.openFile?.(params.path, params.line ?? null);
    } else if (method === "openUrl") {
      openUrlLocally(params.url);
    }
  }

  function scheduleReconnect() {
    if (closed) {
      return;
    }
    failAll("web host: connection closed");
    connection = connectionState(connection, connection.state === "connected" ? "lost" : "retry");
    note(connection);
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(() => {
      connection = connectionState(connection, "retry");
      note(connection);
      openSocket();
    }, reconnectDelay(connection.attempt));
  }

  function openSocket() {
    reconnectTimer = 0;
    if (closed) {
      return;
    }
    const generation = ++socketGeneration;
    socket = new WebSocket(url);
    socket.addEventListener("message", (event) => {
      if (generation !== socketGeneration) {
        return;
      }
      let message;
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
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
    socket.addEventListener("close", () => {
      if (generation === socketGeneration) {
        if (!greeted) {
          helloReject(new Error("web host: connection failed (wrong token or Origin?)"));
          closed = true;
          return;
        }
        scheduleReconnect();
      }
    });
    socket.addEventListener("error", () => {
      if (generation === socketGeneration && !greeted) {
        helloReject(new Error("web host: connection failed (wrong token or Origin?)"));
      }
    });
  }

  function send(method, params) {
    const id = nextId++;
    const promise = new Promise((resolve, reject) => {
      if (!socket || socket.readyState !== WebSocket.OPEN) {
        reject(new Error("web host: not connected"));
        return;
      }
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`web host: ${method} timed out`));
      }, rpcTimeoutMs(method, params));
      pending.set(id, { resolve, reject, timer });
      socket.send(JSON.stringify(rpcRequest(id, method, params)));
    });
    return { id, promise };
  }

  const call = (method, ...params) => send(method, params).promise;

  function openUrlLocally(link) {
    if (hooks.openUrl) {
      hooks.openUrl(link);
    } else {
      globalThis.open?.(link, "_blank", "noopener");
    }
  }

  function watch(path) {
    const request = send("fs.watch", [path]);
    let resolve = () => {};
    const promise = new Promise((done) => {
      resolve = done;
    });
    const watcher = { resolve, requestId: request.id, generation: 0 };
    watches.set(path, watcher);
    void request.promise.then(resolve, () => {});
    return Object.assign(promise, {
      cancel: () => {
        if (watcher.requestId) {
          void call(CANCEL_METHOD, watcher.requestId).catch(() => {});
        }
        watcher.generation++;
        if (watches.get(path) === watcher) {
          watches.delete(path);
        }
        resolve([]);
      },
    });
  }

  openSocket();
  await hello.catch((error) => {
    if (!greeted) {
      throw error;
    }
  });

  return {
    app,
    exec: (command, args = [], options = {}) => call("exec", command, args, options),
    fs: {
      read: (path, options = {}) => call("fs.read", path, options),
      write: (path, text, expected, options = {}) => call("fs.write", path, text, expected, options),
      list: (path, options = {}) => call("fs.list", path, options),
      watch,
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
        for (const listener of Array.from(settingsListeners)) {
          listener(settings);
        }
      },
      whenReady: async () => hello,
      on: (listener) => {
        settingsListeners.add(listener);
        return () => settingsListeners.delete(listener);
      },
    },
    terminals: {
      list: () => {
        void call("terminals.refresh").then((fresh) => { terminals = fresh; }, () => {});
        return terminals;
      },
      refresh: async () => {
        terminals = await call("terminals.refresh");
        return terminals;
      },
      open: (options = {}) => { void call("terminals.open", options).catch(() => {}); },
      send: (address, text) => call("terminals.send", address, text),
      read: (address, options = {}) => call("terminals.read", address, options),
      kill: (address) => { void call("terminals.kill", address).catch(() => {}); },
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
    reconnect: () => {
      clearTimeout(reconnectTimer);
      socketGeneration++;
      socket?.close();
      connection = connectionState(connection, "retry");
      note(connection);
      openSocket();
    },
    close: () => {
      closed = true;
      socketGeneration++;
      clearTimeout(reconnectTimer);
      reconnectTimer = 0;
      failAll("web host: closed");
      for (const watcher of watches.values()) {
        watcher.resolve([]);
      }
      watches.clear();
      socket?.close();
    },
    call,
  };
}
