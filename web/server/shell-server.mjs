// Minimal web server for the W5 shell until the W1 server lands: serves web/client and the
// terminal service on POST /api/rpc. Binds 127.0.0.1, requires the token printed at start
// (query `?token=` once, then a cookie), and checks Origin on every RPC call.
//   node web/server/shell-server.mjs [--port 8766]
import { createServer } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createTerminalService } from "./terminal-service.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const STATIC = { "/": "client/index.html", "/shell.css": "client/shell.css", "/shell.js": "client/shell.js", "/web-terminal-core.js": "../shared/web-terminal-core.js", "/web-shell-core.js": "../shared/web-shell-core.js" };
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript" };
const portFlag = process.argv.indexOf("--port");
const port = portFlag > 0 ? Number(process.argv[portFlag + 1]) : 8766;
const token = process.env.HERDR_WEB_TOKEN || randomBytes(24).toString("hex");
const service = createTerminalService();

/** @param {string | undefined} given */
function tokenMatches(given) {
  const left = Buffer.from(String(given ?? ""));
  const right = Buffer.from(token);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** @param {import("node:http").IncomingMessage} request */
function cookieToken(request) {
  const match = /(?:^|;\s*)herdr_web=([^;]+)/u.exec(request.headers.cookie ?? "");
  return match?.[1];
}

/** @param {import("node:http").ServerResponse} response @param {number} status @param {unknown} body */
function sendJson(response, status, body) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", `http://127.0.0.1:${port}`);
  if (url.searchParams.get("token") && tokenMatches(url.searchParams.get("token") ?? "")) {
    response.writeHead(302, { "set-cookie": `herdr_web=${token}; HttpOnly; SameSite=Strict; Path=/`, location: url.pathname });
    response.end();
    return;
  }
  if (!tokenMatches(cookieToken(request))) {
    sendJson(response, 401, { error: "token required" });
    return;
  }
  if (url.pathname === "/api/rpc" && request.method === "POST") {
    const origin = request.headers.origin;
    if (origin && origin !== `http://127.0.0.1:${port}` && origin !== `http://localhost:${port}`) {
      sendJson(response, 403, { error: "bad origin" });
      return;
    }
    let body = "";
    for await (const chunk of request) {
      body += chunk;
    }
    try {
      const { method, params } = JSON.parse(body);
      const handler = Object.hasOwn(service, method) ? service[/** @type {keyof typeof service} */ (method)] : null;
      if (!handler) {
        sendJson(response, 404, { error: `unknown method ${method}` });
        return;
      }
      sendJson(response, 200, { result: await handler(params ?? {}) });
    } catch (error) {
      sendJson(response, 500, { error: error instanceof Error ? error.message : String(error) });
    }
    return;
  }
  const file = STATIC[/** @type {keyof typeof STATIC} */ (url.pathname)];
  if (!file) {
    sendJson(response, 404, { error: "not found" });
    return;
  }
  const path = normalize(join(ROOT, file));
  response.writeHead(200, { "content-type": TYPES[/** @type {keyof typeof TYPES} */ (extname(path))] ?? "application/octet-stream" });
  response.end(await readFile(path));
});

server.listen(port, "127.0.0.1", () => {
  console.log(`herdr-vscode web shell: http://127.0.0.1:${port}/?token=${token}`);
});
