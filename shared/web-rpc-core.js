// Pure helpers of the web server (web/server) and its client proxy (web/client/host-ws.js):
// token and Origin checks, bind address rules, static path mapping and the JSON-RPC message shapes.
// No node or browser imports, so node tests cover it.
import { dropPlan, renameSteps, trashTargets } from "./fileops-core.js";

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

// How long the client waits for a reply. An `exec` with its own timeout (params[2].timeout, ms) waits that
// long plus a slack, so the server's own timeout reports first. The server caps `exec` at MAX_EXEC_TIMEOUT_MS
// (web/server/host-node.js), so the wait is capped the same way.
export const RPC_TIMEOUT_MS = 15_000;
const MAX_EXEC_TIMEOUT_MS = 10 * 60 * 1000;
const RPC_TIMEOUT_SLACK_MS = 5000;

/** @param {string} method @param {unknown[]} params @returns {number} */
export function rpcTimeoutMs(method, params) {
  const options = method === "exec" && Array.isArray(params) ? params[2] : null;
  const timeout = /** @type {{ timeout?: unknown } | null} */ (options)?.timeout;
  if (typeof timeout !== "number" || !Number.isFinite(timeout) || timeout <= 0) {
    return RPC_TIMEOUT_MS;
  }
  return Math.min(timeout, MAX_EXEC_TIMEOUT_MS) + RPC_TIMEOUT_SLACK_MS;
}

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
    if (!name) {
      continue;
    }
    const raw = part.slice(index + 1).trim();
    try {
      cookies[name] = decodeURIComponent(raw);
    } catch {
      // A malformed percent escape comes from the request's Cookie header: this runs for every
      // request, so throwing would reject the handler. Keep the raw value; sameToken rejects it.
      cookies[name] = raw;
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

// ---- Web Explorer file operations (web/client/views/workspace.js) ----
// The web client runs them with `host.exec` (mkdir, touch, mv, trash) in the root folder. These helpers
// plan each one and refuse a path that is not inside an Explorer root.

/** @typedef {{ path: string, on?: string | null }} FileRoot */

// The root that holds `path` (the root folder itself only with `allowRoot`), or null: a relative path,
// a `.` or `..` segment, a NUL, a root on another machine and a path outside every root all give null.
/** @param {unknown} path @param {FileRoot[] | null | undefined} roots @param {{ allowRoot?: boolean }} [options] @returns {FileRoot | null} */
export function rootHolding(path, roots, { allowRoot = false } = {}) {
  if (typeof path !== "string" || !path.startsWith("/") || path.includes("\0")) {
    return null;
  }
  const parts = path.slice(1).split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) {
    return null;
  }
  for (const root of roots ?? []) {
    const base = String(root?.path ?? "").replace(/\/+$/, "");
    if (!base || root.on) {
      continue;
    }
    if ((allowRoot && path === base) || path.startsWith(`${base}/`)) {
      return root;
    }
  }
  return null;
}

const nameOfPath = (/** @type {string} */ path) => path.slice(path.lastIndexOf("/") + 1);
const parentOfPath = (/** @type {string} */ path) => path.slice(0, path.lastIndexOf("/"));

// New file or folder named `name` (may hold folders: "a/b.txt") inside `dir`. `exists(path)` says what is on disk:
// `outer` is the outermost path the operation creates, which Undo trashes.
/** @param {{ dir: string, name: unknown, kind: "file" | "folder", roots: FileRoot[], exists?: (path: string) => boolean }} request */
export function newEntryPlan({ dir, name, kind, roots, exists = () => false }) {
  const rel = String(name ?? "").trim();
  const parts = rel.split("/");
  if (!rel || rel.startsWith("/") || parts.some((part) => part === "" || part === "." || part === "..")) {
    return { error: kind === "file" ? "Enter a file name, such as file.ts or folder/file.ts." : "Enter a folder name, such as folder/subfolder." };
  }
  if (!rootHolding(dir, roots, { allowRoot: true })) {
    return { error: `${dir} is outside the workspace folders.` };
  }
  const target = `${dir}/${rel}`;
  if (exists(target)) {
    return { error: `${rel} already exists.` };
  }
  let outer = target;
  for (let index = 0; index < parts.length; index++) {
    const candidate = `${dir}/${parts.slice(0, index + 1).join("/")}`;
    if (!exists(candidate)) {
      outer = candidate;
      break;
    }
  }
  const steps = kind === "file"
    ? [{ cmd: "mkdir", args: ["-p", parentOfPath(target)] }, { cmd: "touch", args: [target] }]
    : [{ cmd: "mkdir", args: ["-p", target] }];
  return { target, outer, steps, label: kind === "file" ? "New File" : "New Folder", done: `Created ${rel}` };
}

// Rename `path` to `name` (a single name) inside its own folder. `names` = what that folder holds now.
/** @param {{ path: string, name: unknown, roots: FileRoot[], names?: Iterable<string> }} request */
export function renamePlan({ path, name, roots, names = [] }) {
  const next = String(name ?? "").trim();
  if (!rootHolding(path, roots)) {
    return { error: `${path} is outside the workspace folders.` };
  }
  if (!next || next === "." || next === ".." || next.includes("/") || next.includes("\0")) {
    return { error: "Enter a name without a slash." };
  }
  if (next === nameOfPath(path)) {
    return { skip: true };
  }
  const caseOnly = nameOfPath(path).toLowerCase() === next.toLowerCase();
  if (!caseOnly && new Set(names).has(next)) {
    return { error: `${next} already exists.` };
  }
  return { target: `${parentOfPath(path)}/${next}`, steps: renameSteps(path, next), label: "Rename", done: `Renamed to ${next}` };
}

// Delete (to the Trash): drops paths outside the roots and the roots themselves, and paths inside another listed path.
/** @param {{ paths: string[], roots: FileRoot[] }} request */
export function deletePlan({ paths, roots }) {
  const unique = [...new Set(paths)];
  const allowed = trashTargets(unique.filter((path) => rootHolding(path, roots)));
  return { paths: allowed, refused: unique.filter((path) => !rootHolding(path, roots)) };
}

// Move `sources` into the folder `targetDir` (names = what it holds now). A name that is taken is refused, not replaced.
/** @param {{ sources: string[], targetDir: string, roots: FileRoot[], names?: Iterable<string> }} request */
export function movePlan({ sources, targetDir, roots, names = [] }) {
  if (!rootHolding(targetDir, roots, { allowRoot: true })) {
    return { error: `${targetDir} is outside the workspace folders.`, moves: [], rejected: [] };
  }
  const unique = [...new Set(sources)];
  const plan = dropPlan(unique.filter((source) => rootHolding(source, roots)), targetDir, { names });
  const refused = unique.filter((source) => !rootHolding(source, roots)).map((from) => ({ from, reason: "outside the workspace folders" }));
  const taken = plan.conflicts.map((move) => ({ from: move.from, reason: `${nameOfPath(move.to)} already exists` }));
  const moves = plan.moves.filter((move) => !move.conflict);
  return {
    moves: moves.map(({ from, to }) => ({ from, to })),
    rejected: [...refused, ...plan.rejected, ...taken],
    steps: moves.map((move) => ({ cmd: "mv", args: ["-n", move.from, move.to] })),
  };
}

// The root an Undo journal entry works in, or null when it would touch a path outside the roots. A copy or new
// item is trashed from its `to`; a move, rename or delete puts each item back at its `from`. The entry comes from
// shared state, so it is checked like any other path.
/** @param {{ moves?: { from?: string, to: string }[], copy?: boolean } | null | undefined} entry @param {FileRoot[]} roots @returns {FileRoot | null} */
export function undoRoot(entry, roots) {
  const moves = entry?.moves ?? [];
  const found = moves.map((move) => rootHolding(entry?.copy ? move.to : move.from, roots));
  return moves.length && found.every(Boolean) ? found[0] : null;
}
