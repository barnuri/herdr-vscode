// Pure helpers of the web server (web/server) and its client proxy (web/client/host-ws.js):
// token and Origin checks, bind address rules, static path mapping and the JSON-RPC message shapes.
// No node or browser imports, so node tests cover it.

export const TOKEN_COOKIE = "herdr_vscode_token";
export const DEFAULT_PORT = 7878;

// Host methods a client may call on the server. Everything else is a client-side member
// (notify, openFile, openUrl, clipboard, pickFolder, can) or rejected.
export const RPC_METHODS = Object.freeze([
  "exec",
  "fs.read",
  "fs.write",
  "fs.list",
  "fs.watch",
  "shared.set",
  "settings.set",
  "terminals.refresh",
  "terminals.open",
  "terminals.send",
  "terminals.read",
  "terminals.kill",
  // The web terminal panel (W5, web/server/terminal-service.mjs).
  "webterm.list",
  "webterm.open",
  "webterm.read",
  "webterm.input",
  "webterm.putFile",
  "webterm.kill",
  "proxy.open",
  "proxy.list",
  "proxy.close",
]);

// Client → server: cancels an earlier `fs.watch` request by its id.
export const CANCEL_METHOD = "$cancel";

const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);

/** @param {string} host */
export const isLoopback = (host) => LOOPBACK.has(host.replace(/^\[|\]$/g, ""));

// Refuses a non-loopback bind address unless the user passed the explicit flag.
/** @param {{ host?: string | null, allowRemote?: boolean }} options @returns {string} */
export function resolveBindHost({ host = null, allowRemote = false } = {}) {
  const bind = host || "127.0.0.1";
  if (!isLoopback(bind) && !allowRemote) {
    throw new Error(`refusing to bind ${bind}: the server runs commands for its clients; pass --allow-remote to bind a non-loopback address`);
  }
  return bind;
}

/** @param {string | null | undefined} header @returns {Record<string, string>} */
export function parseCookies(header) {
  /** @type {Record<string, string>} */
  const cookies = {};
  for (const part of (header ?? "").split(";")) {
    const index = part.indexOf("=");
    if (index < 0) {
      continue;
    }
    const name = part.slice(0, index).trim();
    if (name) {
      cookies[name] = decodeURIComponent(part.slice(index + 1).trim());
    }
  }
  return cookies;
}

// Compares in constant time for equal lengths, so a timing probe can't guess the token byte by byte.
/** @param {string} left @param {string} right */
export function sameToken(left, right) {
  if (typeof left !== "string" || typeof right !== "string" || left.length !== right.length || !left.length) {
    return false;
  }
  let diff = 0;
  for (let index = 0; index < left.length; index++) {
    diff |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return diff === 0;
}

// The token a request carries: `?token=`, a Bearer header or the cookie, in that order.
// `fromQuery` says whether the page should set the cookie and drop the token from the URL.
/**
 * @param {{ url: string, cookie?: string | null, authorization?: string | null }} request
 * @returns {{ token: string | null, fromQuery: boolean }}
 */
export function requestToken({ url, cookie = null, authorization = null }) {
  const query = new URL(url, "http://localhost").searchParams.get("token");
  if (query) {
    return { token: query, fromQuery: true };
  }
  const bearer = /^Bearer\s+(\S+)$/i.exec(authorization ?? "");
  if (bearer) {
    return { token: bearer[1], fromQuery: false };
  }
  return { token: parseCookies(cookie)[TOKEN_COOKIE] ?? null, fromQuery: false };
}

// A browser always sends Origin on a WebSocket and on a cross-site fetch: it must name this server.
// Non-browser clients (node, curl) send none; the token guards them. A token-free server has no such
// guard, so its RPC endpoint passes `required: true` and refuses a request without Origin.
/** @param {string | null | undefined} origin @param {string | null | undefined} hostHeader @param {{ required?: boolean }} [options] */
export function isAllowedOrigin(origin, hostHeader, { required = false } = {}) {
  if (!origin) {
    return !required;
  }
  try {
    return Boolean(hostHeader) && new URL(origin).host === hostHeader;
  } catch {
    return false;
  }
}

/** @param {string} token */
export const tokenCookie = (token) => `${TOKEN_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/`;

const STATIC_ROOTS = Object.freeze({ shared: "shared", "": "web/client" });
const ICON_ASSET_PREFIX = "mods/herdr-vscode-icons/icons/";
const CONTENT_TYPES = Object.freeze({
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
});

// Maps a URL path to a repo-relative file: `/shared/x.js` → `shared/x.js`, anything else under
// `web/client/`, `/` → `web/client/index.html`. Null for `..`, a dotfile or an encoded slash.
/** @param {string} urlPath @returns {{ file: string, type: string } | null} */
export function staticFile(urlPath) {
  let path;
  try {
    path = decodeURIComponent(urlPath.split("?")[0]);
  } catch {
    return null;
  }
  if (!path.startsWith("/") || path.includes("\\") || path.includes("\0")) {
    return null;
  }
  const parts = path.split("/").filter(Boolean);
  if (parts.some((part) => part.startsWith("."))) {
    return null;
  }
  if (path === "/mods/herdr-vscode-icons/icons.json") {
    return { file: "mods/herdr-vscode-icons/icons.json", type: CONTENT_TYPES[".json"] };
  }
  const joined = parts.join("/");
  if (joined.startsWith(ICON_ASSET_PREFIX)) {
    const iconName = joined.slice(ICON_ASSET_PREFIX.length);
    return /^[a-z0-9_-]+\.svg$/u.test(iconName) ? { file: joined, type: CONTENT_TYPES[".svg"] } : null;
  }
  if (joined.startsWith("mods/")) {
    return null;
  }
  const rootKey = parts[0] === "shared" ? "shared" : "";
  const rest = rootKey ? parts.slice(1) : parts;
  const name = rest.length ? rest.join("/") : rootKey ? "" : "index.html";
  if (!name) {
    return null;
  }
  const dot = name.lastIndexOf(".");
  const extension = dot < 0 ? "" : name.slice(dot);
  const type = CONTENT_TYPES[/** @type {keyof typeof CONTENT_TYPES} */ (extension)];
  return type ? { file: `${STATIC_ROOTS[rootKey]}/${name}`, type } : null;
}

// ---- JSON-RPC 2.0 message shapes ----

/** @typedef {{ jsonrpc: "2.0", id: number | string, method: string, params: unknown[] }} RpcRequest */
/** @typedef {{ jsonrpc: "2.0", method: string, params: unknown }} RpcNotification */

/** @param {number | string} id @param {string} method @param {unknown[]} params @returns {RpcRequest} */
export const rpcRequest = (id, method, params) => ({ jsonrpc: "2.0", id, method, params });

/** @param {number | string | null} id @param {unknown} result */
export const rpcResult = (id, result) => ({ jsonrpc: "2.0", id, result: result === undefined ? null : result });

/** @param {number | string | null} id @param {number} code @param {string} message */
export const rpcError = (id, code, message) => ({ jsonrpc: "2.0", id, error: { code, message } });

/** @param {string} method @param {unknown} params @returns {RpcNotification} */
export const rpcNotification = (method, params) => ({ jsonrpc: "2.0", method, params });

export const PARSE_ERROR = -32700;
export const INVALID_REQUEST = -32600;
export const METHOD_NOT_FOUND = -32601;
export const SERVER_ERROR = -32000;

// Validates one incoming request. `error` is a ready response when the message is unusable.
/**
 * @param {string} text
 * @returns {{ request: RpcRequest, error?: undefined } | { request?: undefined, error: ReturnType<typeof rpcError> }}
 */
export function parseRequest(text) {
  let message;
  try {
    message = JSON.parse(text);
  } catch {
    return { error: rpcError(null, PARSE_ERROR, "parse error") };
  }
  if (!message || typeof message !== "object" || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    return { error: rpcError(null, INVALID_REQUEST, "invalid request") };
  }
  const id = typeof message.id === "number" || typeof message.id === "string" ? message.id : null;
  if (id === null) {
    return { error: rpcError(null, INVALID_REQUEST, "request needs an id") };
  }
  const params = message.params === undefined ? [] : message.params;
  if (!Array.isArray(params)) {
    return { error: rpcError(id, INVALID_REQUEST, "params must be an array") };
  }
  if (message.method !== CANCEL_METHOD && !RPC_METHODS.includes(message.method)) {
    return { error: rpcError(id, METHOD_NOT_FOUND, `unknown method ${message.method}`) };
  }
  return { request: rpcRequest(id, message.method, params) };
}
