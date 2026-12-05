#!/usr/bin/env node
// The herdr-vscode web server: static files from web/client and shared/, and a WebSocket JSON-RPC
// endpoint (/rpc) that runs the Host calls of web/client/host-ws.js on host-node.js.
// Every request needs the random token printed at start (kept in a cookie after the first visit),
// a browser Origin must name this server (a token-free server also refuses /rpc without Origin), and it binds 127.0.0.1 unless --allow-remote is passed.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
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
import { handleBrowserRequest } from "./browser-proxy.js";
import { createNodeHost } from "./host-node.js";
import { createPortProxy } from "./port-proxy.mjs";
import { createTerminalService } from "./terminal-service.mjs";

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** @typedef {ReturnType<typeof createNodeHost>} NodeHost */

// One table from RPC method to the Host call; params are the call's positional arguments.
/** @param {NodeHost} host @returns {Record<string, (...args: any[]) => unknown>} */
const handlers = (host) => ({
  exec: (command, args, options) => host.exec(String(command), Array.isArray(args) ? args.map(String) : [], options ?? {}),
  "fs.read": (file, options) => host.fs.read(String(file), options ?? {}),
  "fs.write": (file, text, expected, options) => host.fs.write(String(file), String(text), expected ?? null, options ?? {}),
  "fs.list": (folder, options) => host.fs.list(String(folder), options ?? {}),
  "shared.set": (key, value) => host.shared.set(String(key), value),
  "settings.set": (section, key, value) => host.settings.set(String(section), String(key), value),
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

/**
 * @param {{ port?: number, host?: string | null, allowRemote?: boolean, token?: string, noToken?: boolean, settingsPath?: string, root?: string, proxyPorts?: number[] }} [options]
 *   `port` 0 picks a free port.
 */
export async function startServer({ port = DEFAULT_PORT, host = null, allowRemote = false, token, noToken = false, settingsPath, root = repoRoot, proxyPorts = Array.from({ length: 20 }, (_, index) => 3340 + index) } = {}) {
  token = token || (noToken ? "" : randomBytes(24).toString("base64url"));
  const bind = resolveBindHost({ host, allowRemote });
  /** @type {Set<import("ws").WebSocket>} */
  const clients = new Set();
  const broadcast = (/** @type {string} */ event, /** @type {unknown} */ payload) => {
    const text = JSON.stringify(rpcNotification(event, payload));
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
    if (await handleBrowserRequest(request, response)) {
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

  const sockets = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 });
  server.on("upgrade", (request, socket, head) => {
    const pathname = new URL(request.url ?? "/", "http://localhost").pathname;
    // RPC can run commands: without a token, only a browser page of this server (it sends Origin) may call it.
    if (pathname === "/rpc" && !isAllowedOrigin(request.headers.origin, request.headers.host, { required: noToken })) {
      socket.end("HTTP/1.1 403 Forbidden\r\nconnection: close\r\ncontent-length: 0\r\n\r\n");
      return;
    }
    if (pathname !== "/rpc" || !authorized(request).ok) {
      socket.end("HTTP/1.1 401 Unauthorized\r\nconnection: close\r\ncontent-length: 0\r\n\r\n");
      return;
    }
    sockets.handleUpgrade(request, socket, head, (client) => serveClient(client, request.headers.host));
  });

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
      reply(rpcNotification("hello", { version, capabilities: ["exec", "fs", "watch", "terminals"].filter((name) => nodeHost.can(/** @type {any} */ (name))), settings: nodeHost.settingsSnapshot(), shared: nodeHost.sharedSnapshot(), terminals, app: { cwd: root } }));
    });
  }

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, bind, () => resolve(undefined));
  });
  const address = /** @type {import("node:net").AddressInfo} */ (server.address());
  proxy = createPortProxy({ bind, pool: proxyPorts, selfPort: address.port });
  const urlHost = bind.includes(":") ? `[${bind}]` : bind;
  const origin = `http://${urlHost}:${address.port}`;
  return {
    token,
    port: address.port,
    origin,
    url: noToken ? `${origin}/` : `${origin}/?token=${encodeURIComponent(token)}`,
    host: nodeHost,
    close: async () => {
      for (const client of clients) {
        client.terminate();
      }
      await proxy.closeAll();
      await new Promise((resolve) => {
        sockets.close();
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
