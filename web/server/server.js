#!/usr/bin/env node
// The herdr-vscode web server: static files from web/client and shared/, and a WebSocket JSON-RPC
// endpoint (/rpc) that runs the Host calls of web/client/host-ws.js on host-node.js.
// Every request needs the random token printed at start (kept in a cookie after the first visit),
// a browser Origin must name this server (a token-free server also refuses /rpc without Origin), and it binds 127.0.0.1 unless --allow-remote is passed.
// The terminal panel streams over GET /term/ws (hc attach under a pty). It has the /rpc guard and never reaches /rpc.
// The Browser has its own routes, /browser/ws and POST /browser/favorites. They pass the Browser access guard and never reach /rpc.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { readFile, realpath } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { FAVORITES_SECTION, MAX_FAVORITES_BODY_BYTES } from "../../shared/browser-favorites-core.js";
import { MAX_CONTROL_BYTES } from "../../shared/browser-stream-core.js";
import { isAddress } from "../../shared/web-terminal-core.js";
import { parseSettings } from "../../shared/settings-core.js";
import {
  CANCEL_METHOD,
  DEFAULT_PORT,
  SERVER_ERROR,
  isAllowedOrigin,
  parseRequest,
  requestToken,
  resolveBindHost,
  rpcError,
  rpcNotification,
  rpcResult,
  sameToken,
  staticFile,
  tokenCookie,
} from "../../shared/web-rpc-core.js";
import { createBrowserAccess, isLoopbackAddress, normalizeAddress, tailscaleStatusReader } from "./browser-access.js";
import { createBrowserEngine } from "./browser-engine.js";
import { handleFavoritesBody, isBrowserEnabled } from "./browser-favorites.js";
import { createBrowserStream } from "./browser-stream.js";
import { createNodeHost } from "./host-node.js";
import { createPortProxy } from "./port-proxy.mjs";
import { createTerminalService } from "./terminal-service.mjs";
import { createTerminalStreams } from "./terminal-stream.mjs";

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");
const BROWSER_WS_PATH = "/browser/ws";
const TERMINAL_WS_PATH = "/term/ws";
const TERMINAL_MAX_PAYLOAD = 64 * 1024;
const BROWSER_FAVORITES_PATH = "/browser/favorites";
const BROWSER_RECHECK_MS = 5000;
const CLOSE_POLICY = 1008;
const TAILNET_RETRY_MS = 5000;
const ALL_PEERS = "*";
const NO_PEER = "invalid-browser-tailnet-peers";
const GENERIC_BROWSER_KEY = "enabled";
const BROWSER_API_ONLY = "Browser settings change through the Browser API only";
const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" };

/** @param {unknown} value @returns {value is Record<string, any>} */
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** Generic clients see `browser.enabled` only: favorites and peers stay behind the Browser routes. @param {Record<string, any>} settings */
function publicSettings(settings) {
  const { [FAVORITES_SECTION]: section, ...others } = settings ?? {};
  const enabled = isRecord(section) ? section[GENERIC_BROWSER_KEY] : undefined;
  return enabled === undefined ? others : { ...others, [FAVORITES_SECTION]: { [GENERIC_BROWSER_KEY]: enabled } };
}

/** @param {string | null} text */
function browserSettingsBesidesEnabled(text) {
  const section = parseSettings(text).settings[FAVORITES_SECTION];
  const { [GENERIC_BROWSER_KEY]: _enabled, ...rest } = isRecord(section) ? section : {};
  return rest;
}

/** @param {string} file */
const resolveReal = (file) => realpath(file).catch(() => path.resolve(file));

/** @param {unknown} section @param {unknown} key */
function assertGenericSettingWrite(section, key) {
  if (section === FAVORITES_SECTION && key !== GENERIC_BROWSER_KEY) {
    throw new Error(BROWSER_API_ONLY);
  }
}

/** @param {NodeHost} host @param {string} file @param {string | null} text @param {string | null} expected @param {{ on?: string | null }} options */
async function assertGenericFileWrite(host, file, text, expected, options) {
  if (options.on) {
    return;
  }
  const [target, settingsFile] = await Promise.all([resolveReal(file), resolveReal(String(host.sharedSnapshot()["herdr-vscode.settingsPath"]))]);
  if (target === settingsFile && !isDeepStrictEqual(browserSettingsBesidesEnabled(expected), browserSettingsBesidesEnabled(text))) {
    throw new Error(BROWSER_API_ONLY);
  }
}

/** @typedef {ReturnType<typeof createNodeHost>} NodeHost */
/**
 * @typedef {{
 *   access?: { admit(request: any, context: any): Promise<any>, recheck(admission: any): Promise<any> },
 *   stream?: ReturnType<typeof createBrowserStream>,
 *   engine?: Parameters<typeof createBrowserStream>[0]["engine"],
 *   readTailscaleStatus?: (context: { signal?: AbortSignal }) => Promise<unknown>,
 *   recheckMs?: number,
 *   log?: (message: string) => void,
 * }} BrowserOptions
 */

// One table from RPC method to the Host call; params are the call's positional arguments.
/** @param {NodeHost} host @returns {Record<string, (...args: any[]) => unknown>} */
const handlers = (host) => ({
  exec: (command, args, options) => host.exec(String(command), Array.isArray(args) ? args.map(String) : [], options ?? {}),
  "fs.read": (file, options) => host.fs.read(String(file), options ?? {}),
  "fs.write": async (file, text, expected, options) => {
    await assertGenericFileWrite(host, String(file), String(text), expected ?? null, options ?? {});
    return host.fs.write(String(file), String(text), expected ?? null, options ?? {});
  },
  "fs.list": (folder, options) => host.fs.list(String(folder), options ?? {}),
  "shared.set": (key, value) => host.shared.set(String(key), value),
  "settings.set": (section, key, value) => {
    assertGenericSettingWrite(String(section), String(key));
    return host.settings.set(String(section), String(key), value);
  },
  "terminals.refresh": () => host.refreshTerminals(),
  "terminals.open": (options) => host.terminals.open(options ?? {}),
  "terminals.send": (address, text) => host.terminals.send(String(address), String(text)),
  "terminals.read": (address, options) => host.terminals.read(String(address), options ?? {}),
  "terminals.kill": (address) => host.terminals.kill(String(address)),
  ...webTerminalHandlers,
});

// The web terminal panel (W5): one params object per call, see terminal-service.mjs.
const webTerminalHandlers = Object.fromEntries(
  Object.entries(createTerminalService()).map(([name, handler]) => [name.replace(/^terminals\./u, "webterm."), (/** @type {any} */ params) => handler(params ?? {})]),
);

/** @param {unknown} raw */
const parseStatus = (raw) => (typeof raw === "string" ? JSON.parse(raw) : raw);

/** Adds one peer, named "*", that holds the address of every real peer. @param {(context: { signal?: AbortSignal }) => Promise<unknown>} read */
const withAllPeers = (read) => async (context) => {
  const status = parseStatus(await read(context));
  const peers = Object.values(status?.Peer ?? {});
  return { ...status, Peer: { ...status.Peer, [ALL_PEERS]: { DNSName: ALL_PEERS, TailscaleIPs: peers.flatMap((peer) => peer?.TailscaleIPs ?? []) } } };
};

/** The http origins at which a tailnet client reaches this machine. @param {any} status @param {number} port */
function tailnetOriginsOf(status, port) {
  const name = String(status?.Self?.DNSName ?? "").trim().toLowerCase().replace(/\.$/u, "");
  const addresses = (status?.Self?.TailscaleIPs ?? []).map(normalizeAddress).filter((/** @type {string | null} */ address) => address && !isLoopbackAddress(address));
  const hosts = [name, ...addresses.map((/** @type {string} */ address) => (address.includes(":") ? `[${address}]` : address))].filter(Boolean);
  return hosts.flatMap((host) => {
    try {
      return [new URL(`http://${host}:${port}`).origin];
    } catch {
      return [];
    }
  });
}

/** The `browser.tailnetPeers` setting. Empty means every peer. A malformed value allows nobody. @param {Record<string, any>} settings @returns {string[]} */
function configuredPeers(settings) {
  const value = settings?.[FAVORITES_SECTION]?.tailnetPeers;
  if (value === undefined) {
    return [];
  }
  const peers = Array.isArray(value) ? value.map((peer) => (typeof peer === "string" ? peer.trim() : "")) : [];
  return peers.length > 0 && peers.every(Boolean) ? peers : peers.length === 0 && Array.isArray(value) ? [] : [NO_PEER];
}

/**
 * The Browser access guard for this server, rebuilt when the configured peers change. The tailnet origins come from
 * Tailscale status, read again when a read failed or found no address.
 * @param {{ port: number, readTailscaleStatus: (context: { signal?: AbortSignal }) => Promise<unknown>, getPeers: () => string[] }} options
 */
function createTailnetAccess({ port, readTailscaleStatus, getPeers }) {
  /** @type {{ key: string, access: ReturnType<typeof createBrowserAccess>, hasTailnet: boolean, at: number } | null} */
  let current = null;
  /** @type {Promise<NonNullable<typeof current>> | null} */
  let building = null;

  /** @param {string[]} peers */
  async function build(peers) {
    const read = peers.length > 0 ? readTailscaleStatus : withAllPeers(readTailscaleStatus);
    /** @type {string[]} */
    let tailnetOrigins = [];
    try {
      tailnetOrigins = tailnetOriginsOf(parseStatus(await read({})), port);
    } catch {
      tailnetOrigins = [];
    }
    return { key: peers.join("\n"), at: Date.now(), hasTailnet: tailnetOrigins.length > 0, access: createBrowserAccess({ port, tailnetOrigins, tailnetPeers: peers.length > 0 ? peers : [ALL_PEERS], readTailscaleStatus: read }) };
  }

  async function currentAccess() {
    const peers = getPeers();
    if (current && current.key === peers.join("\n") && (current.hasTailnet || Date.now() - current.at < TAILNET_RETRY_MS)) {
      return current.access;
    }
    building ??= build(peers).finally(() => {
      building = null;
    });
    current = await building;
    return current.access;
  }

  return {
    admit: async (/** @type {any} */ request, /** @type {any} */ context) => (await currentAccess()).admit(request, context),
    recheck: async (/** @type {any} */ admission) => (await currentAccess()).recheck(admission),
  };
}

/** @param {import("node:http").ServerResponse} response @param {number} status @param {Record<string, unknown>} body */
const sendJson = (response, status, body) => response.writeHead(status, JSON_HEADERS).end(JSON.stringify(body));

/** @param {import("node:http").IncomingMessage} request @param {number} limit @returns {Promise<string | null>} null when the body is larger than `limit` bytes */
function readBoundedBody(request, limit) {
  return new Promise((resolve, reject) => {
    if (Number(request.headers["content-length"]) > limit) {
      resolve(null);
      return;
    }
    /** @type {Buffer[]} */
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        chunks.length = 0;
        request.removeAllListeners("data");
        resolve(null);
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}

/**
 * @param {{ port?: number, host?: string | null, allowRemote?: boolean, token?: string, noToken?: boolean, settingsPath?: string, root?: string, proxyPorts?: number[], browser?: BrowserOptions }} [options]
 *   `port` 0 picks a free port.
 *   `browser` replaces the Browser parts: `access` (the guard), `stream` or `engine`, `readTailscaleStatus`, `recheckMs` and `log`.
 *   `terminal` sets the terminal stream options: `spawn` (a pty spawn, for tests), `hcPath`, `maxStreams`, `log`.
 */
export async function startServer({ port = DEFAULT_PORT, host = null, allowRemote = false, token, noToken = false, settingsPath, root = repoRoot, proxyPorts = Array.from({ length: 20 }, (_, index) => 3340 + index), browser = {}, terminal = {} } = {}) {
  token = token || (noToken ? "" : randomBytes(24).toString("base64url"));
  const bind = resolveBindHost({ host, allowRemote });
  /** @type {Set<import("ws").WebSocket>} */
  const clients = new Set();
  const broadcast = (/** @type {string} */ event, /** @type {any} */ payload) => {
    const text = JSON.stringify(rpcNotification(event, event === "settings" ? publicSettings(payload) : payload));
    for (const client of clients) {
      client.send(text);
    }
  };
  const nodeHost = createNodeHost({ settingsPath, emit: broadcast });
  await nodeHost.settings.whenReady().catch((error) => console.error(`settings: ${error.message}`));
  const table = handlers(nodeHost);
  /** @type {ReturnType<typeof createPortProxy>} */
  let proxy;
  let version = "";
  try {
    version = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  } catch {
    version = "";
  }

  /** @param {import("node:http").IncomingMessage} request */
  const authorized = (request) => {
    const { token: given, fromQuery } = requestToken({ url: request.url ?? "/", cookie: request.headers.cookie, authorization: request.headers.authorization });
    if (noToken) {
      return { ok: isAllowedOrigin(request.headers.origin, request.headers.host), fromQuery: false };
    }
    return { ok: Boolean(given) && sameToken(String(given), token) && isAllowedOrigin(request.headers.origin, request.headers.host), fromQuery };
  };

  const server = createServer(async (request, response) => {
    const { ok, fromQuery } = authorized(request);
    if (!ok) {
      response.writeHead(401, { "content-type": "text/plain; charset=utf-8" }).end("401: open the URL with ?token= that the server printed at start\n");
      return;
    }
    const url = new URL(request.url ?? "/", "http://localhost");
    if (fromQuery) {
      // Keep the token in a cookie and drop it from the address bar and history.
      url.searchParams.delete("token");
      response.writeHead(303, { "set-cookie": tokenCookie(token), location: `${url.pathname}${url.search}` }).end();
      return;
    }
    if (url.pathname === BROWSER_FAVORITES_PATH || url.pathname.startsWith("/browser/")) {
      await serveBrowserRequest(request, response, url.pathname);
      return;
    }
    const target = request.method === "GET" || request.method === "HEAD" ? staticFile(url.pathname) : null;
    if (!target) {
      response.writeHead(404).end();
      return;
    }
    try {
      const body = await readFile(path.join(root, target.file));
      response.writeHead(200, { "content-type": target.type, "cache-control": "no-store", "x-content-type-options": "nosniff" }).end(request.method === "HEAD" ? undefined : body);
    } catch {
      response.writeHead(404).end();
    }
  });

  /** @param {import("node:http").IncomingMessage} request @param {import("node:http").ServerResponse} response @param {string} pathname */
  async function serveBrowserRequest(request, response, pathname) {
    if (pathname !== BROWSER_FAVORITES_PATH) {
      response.writeHead(404).end();
      return;
    }
    if (request.method !== "POST") {
      response.writeHead(405, { allow: "POST" }).end();
      return;
    }
    const admission = await access.admit(request, { auth: authorized(request) });
    if (!admission.ok) {
      log(`browser favorites refused: ${admission.reason}`);
      sendJson(response, 403, { ok: false, code: "forbidden", message: "browser access refused" });
      return;
    }
    if (!/^application\/json(?:\s*;|$)/iu.test(String(request.headers["content-type"] ?? ""))) {
      sendJson(response, 415, { ok: false, code: "bad-request", message: "content-type must be application/json" });
      return;
    }
    const body = await readBoundedBody(request, MAX_FAVORITES_BODY_BYTES);
    if (body === null) {
      sendJson(response, 413, { ok: false, code: "too-large", message: "request body is too large" });
      return;
    }
    const result = await handleFavoritesBody(nodeHost, body);
    sendJson(response, result.status, result.body);
  }

  const sockets = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 });
  const browserSocketServer = new WebSocketServer({ noServer: true, maxPayload: MAX_CONTROL_BYTES });
  const terminalSocketServer = new WebSocketServer({ noServer: true, maxPayload: TERMINAL_MAX_PAYLOAD });
  const terminalStreams = createTerminalStreams(terminal);
  server.on("upgrade", (request, socket, head) => {
    const pathname = new URL(request.url ?? "/", "http://localhost").pathname;
    if (pathname === BROWSER_WS_PATH) {
      void admitBrowserSocket(request, socket, head);
      return;
    }
    // RPC and terminal streams can run commands: without a token, only a browser page of this server (it sends Origin) may call them.
    if ((pathname === "/rpc" || pathname === TERMINAL_WS_PATH) && !isAllowedOrigin(request.headers.origin, request.headers.host, { required: noToken })) {
      socket.end("HTTP/1.1 403 Forbidden\r\nconnection: close\r\ncontent-length: 0\r\n\r\n");
      return;
    }
    if ((pathname !== "/rpc" && pathname !== TERMINAL_WS_PATH) || !authorized(request).ok) {
      socket.end("HTTP/1.1 401 Unauthorized\r\nconnection: close\r\ncontent-length: 0\r\n\r\n");
      return;
    }
    if (pathname === TERMINAL_WS_PATH) {
      const query = new URL(request.url ?? "/", "http://localhost").searchParams;
      const address = query.get("address");
      if (!isAddress(address)) {
        socket.end("HTTP/1.1 400 Bad Request\r\nconnection: close\r\ncontent-length: 0\r\n\r\n");
        return;
      }
      const cols = query.get("cols") ?? 80;
      const rows = query.get("rows") ?? 24;
      terminalSocketServer.handleUpgrade(request, socket, head, (ws) => {
        void terminalStreams.attach(ws, { address, cols: Number(cols), rows: Number(rows) });
      });
      return;
    }
    sockets.handleUpgrade(request, socket, head, (client) => serveClient(client, request.headers.host));
  });

  /** @param {import("node:http").IncomingMessage} request @param {import("node:stream").Duplex} socket @param {Buffer} head */
  async function admitBrowserSocket(request, socket, head) {
    const refuse = (/** @type {string} */ status) => socket.end(`HTTP/1.1 ${status}\r\nconnection: close\r\ncontent-length: 0\r\n\r\n`);
    try {
      const auth = authorized(request);
      if (!auth.ok) {
        refuse("401 Unauthorized");
        return;
      }
      const admission = await access.admit(request, { auth });
      if (!admission.ok) {
        log(`browser socket refused: ${admission.reason}`);
        refuse("403 Forbidden");
        return;
      }
      browserSocketServer.handleUpgrade(request, socket, head, (ws) => {
        browserSockets.set(ws, admission);
        ws.once("close", () => browserSockets.delete(ws));
        stream.attach(ws);
      });
    } catch (failure) {
      log(`browser socket failed: ${/** @type {Error} */ (failure)?.message}`);
      refuse("500 Internal Server Error");
    }
  }

  /** @param {import("ws").WebSocket} client */
  function serveClient(client, requestHost) {
    clients.add(client);
    /** @type {Map<number | string, { cancel(): void }>} */
    const watches = new Map();
    const ownedProxyPorts = new Set();
    const reply = (/** @type {unknown} */ message) => client.readyState === client.OPEN && client.send(JSON.stringify(message));
    client.on("close", () => {
      clients.delete(client);
      for (const watch of watches.values()) {
        watch.cancel();
      }
      void Promise.all([...ownedProxyPorts].map((proxyPort) => proxy.close(proxyPort)));
    });
    client.on("message", async (data) => {
      const { request, error } = parseRequest(String(data));
      if (error) {
        reply(error);
        return;
      }
      if (request.method === CANCEL_METHOD) {
        watches.get(/** @type {any} */ (request.params[0]))?.cancel();
        reply(rpcResult(request.id, null));
        return;
      }
      try {
        if (request.method === "fs.watch") {
          const watch = nodeHost.fs.watch(String(request.params[0]));
          watches.set(request.id, watch);
          const paths = await watch;
          watches.delete(request.id);
          reply(rpcResult(request.id, paths));
          return;
        }
        const requestHostname = String(requestHost ?? "localhost").replace(/^\[([^\]]+)\](?::\d+)?$/u, "$1").replace(/:\d+$/u, "");
        const mappedPhoneUrl = (mapping) => ({
          ...mapping,
          url: `http://${requestHostname.includes(":") ? `[${requestHostname}]` : requestHostname}:${mapping.port}`,
        });
        if (request.method === "proxy.open") {
          const mapping = mappedPhoneUrl(await proxy.open(request.params[0]));
          ownedProxyPorts.add(mapping.port);
          reply(rpcResult(request.id, mapping));
          return;
        }
        if (request.method === "proxy.list") {
          reply(rpcResult(request.id, proxy.list().filter((mapping) => ownedProxyPorts.has(mapping.port)).map(mappedPhoneUrl)));
          return;
        }
        if (request.method === "proxy.close") {
          const proxyPort = Number(request.params[0]);
          const closed = ownedProxyPorts.has(proxyPort) && await proxy.close(proxyPort);
          ownedProxyPorts.delete(proxyPort);
          reply(rpcResult(request.id, closed));
          return;
        }
        reply(rpcResult(request.id, await table[request.method](...request.params)));
      } catch (failure) {
        reply(rpcError(request.id, SERVER_ERROR, String(/** @type {Error} */ (failure)?.message ?? failure)));
      }
    });
    void nodeHost.refreshTerminals().then((terminals) => {
      reply(rpcNotification("hello", { version, capabilities: ["exec", "fs", "watch", "terminals"].filter((name) => nodeHost.can(/** @type {any} */ (name))), settings: publicSettings(nodeHost.settingsSnapshot()), shared: nodeHost.sharedSnapshot(), terminals, app: { cwd: root } }));
    });
  }

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, bind, () => resolve(undefined));
  });
  const address = /** @type {import("node:net").AddressInfo} */ (server.address());
  proxy = createPortProxy({ bind, pool: proxyPorts, selfPort: address.port });
  const log = browser.log ?? (() => {});
  const stream = browser.stream ?? createBrowserStream({ engine: browser.engine ?? createBrowserEngine({ log, workbenchPort: address.port }), log });
  const access = browser.access ?? createTailnetAccess({ port: address.port, readTailscaleStatus: browser.readTailscaleStatus ?? tailscaleStatusReader(), getPeers: () => configuredPeers(nodeHost.settingsSnapshot()) });
  /** @type {Map<import("ws").WebSocket, any>} */
  const browserSockets = new Map();

  /** Close the Browser sockets whose admission no longer holds. */
  async function recheckBrowserSockets() {
    await Promise.all([...browserSockets].map(async ([ws, admission]) => {
      const verdict = await access.recheck(admission).catch(() => ({ ok: false, reason: "recheck-failed" }));
      if (!verdict.ok && browserSockets.delete(ws)) {
        log(`browser access ended: ${verdict.reason}`);
        ws.close(CLOSE_POLICY, "browser access ended");
      }
    }));
  }

  let browserOn = true;
  /** Browser settings changed: turn the Browser engine off or on to match `browser.enabled`. */
  async function syncBrowserEnabled() {
    const next = isBrowserEnabled(nodeHost);
    if (next === browserOn) {
      return;
    }
    browserOn = next;
    if (next) {
      stream.enable();
    } else {
      await stream.disable();
    }
  }
  const stopSettingsWatch = nodeHost.settings.onChange(() => void syncBrowserEnabled().catch((failure) => log(`browser settings sync failed: ${failure?.message}`)));
  const recheckTimer = setInterval(() => void recheckBrowserSockets(), browser.recheckMs ?? BROWSER_RECHECK_MS);
  recheckTimer.unref();
  if (!isBrowserEnabled(nodeHost)) {
    browserOn = false;
    void stream.disable().catch((failure) => log(`browser disable failed: ${failure?.message}`));
  }
  const urlHost = bind.includes(":") ? `[${bind}]` : bind;
  const origin = `http://${urlHost}:${address.port}`;
  return {
    token,
    port: address.port,
    origin,
    url: noToken ? `${origin}/` : `${origin}/?token=${encodeURIComponent(token)}`,
    host: nodeHost,
    close: async () => {
      clearInterval(recheckTimer);
      stopSettingsWatch();
      for (const client of clients) {
        client.terminate();
      }
      browserSockets.clear();
      terminalStreams.closeAll();
      await stream.shutdown();
      await proxy.closeAll();
      await new Promise((resolve) => {
        sockets.close();
        terminalSocketServer.close();
        server.closeAllConnections();
        server.close(() => resolve(undefined));
      });
    },
  };
}

// A service restarts on every deploy: a token kept in a file (mode 600, created once) keeps the browser cookie valid.
/** @param {string} file */
function tokenFromFile(file) {
  if (existsSync(file)) {
    return readFileSync(file, "utf8").trim();
  }
  const token = randomBytes(24).toString("base64url");
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${token}\n`, { mode: 0o600 });
  return token;
}

/** @param {string[]} argv */
function parseArgs(argv) {
  /** @type {{ port?: number, host?: string, allowRemote?: boolean, token?: string, noToken?: boolean, proxyPorts?: number[] }} */
  const options = {};
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--port") {
      options.port = Number(argv[++index]);
    } else if (arg === "--host") {
      options.host = argv[++index];
    } else if (arg === "--allow-remote") {
      options.allowRemote = true;
    } else if (arg === "--proxy-ports") {
      const [first, last] = String(argv[++index]).split("-").map(Number);
      if (!Number.isInteger(first) || !Number.isInteger(last) || first < 1 || last > 65_535 || first > last) {
        throw new Error("--proxy-ports requires a valid A-B range");
      }
      options.proxyPorts = Array.from({ length: last - first + 1 }, (_, index) => first + index);
    } else if (arg === "--no-token") {
      options.noToken = true;
    } else if (arg === "--token-file") {
      options.token = tokenFromFile(argv[++index]);
    } else {
      throw new Error(`unknown option ${arg} (use --port N, --host ADDRESS, --allow-remote, --proxy-ports A-B, --no-token, --token-file PATH)`);
    }
  }
  return options;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = parseArgs(process.argv.slice(2));
    const started = await startServer(options);
    console.log(`herdr-vscode web: ${started.url}`);
    if (!options.noToken) {
      console.log("Open that URL once; the token is then kept in a cookie. Anyone with the token can run commands as you.");
    }
  } catch (error) {
    console.error(String(/** @type {Error} */ (error)?.message ?? error));
    process.exit(1);
  }
}
