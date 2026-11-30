// INTERIM stand-in for web/server/* (owned by the w1-server node). Delete after that merge.
// Serves web/client and shared/ as static files and runs `git` for the page over POST /rpc.
// Binds 127.0.0.1 only and needs the random token printed at start (kept in a cookie).
// Usage: node web/interim/server.mjs <repo> [port]
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createNodeHost } from "./host-node.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const repo = path.resolve(process.argv[2] ?? process.cwd());
const port = Number(process.argv[3] ?? 0);
const token = process.env.SCM_WEB_TOKEN || randomBytes(16).toString("hex");
const host = createNodeHost({ repo });
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json" };
const STATIC = ["web/client/", "web/interim/", "shared/"];

/** @param {http.IncomingMessage} request */
function authorized(request) {
  const cookie = /(?:^|;\s*)scm_token=([^;]+)/.exec(request.headers.cookie ?? "")?.[1];
  return cookie === token || request.headers["x-token"] === token;
}

/** @param {http.IncomingMessage} request */
async function body(request) {
  const chunks = [];
  for await (const chunk of request) {
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  if (url.searchParams.get("token") === token) {
    response.setHeader("Set-Cookie", `scm_token=${token}; HttpOnly; SameSite=Strict; Path=/`);
  } else if (!authorized(request)) {
    response.writeHead(401).end("token required");
    return;
  }
  try {
    if (url.pathname === "/rpc" && request.method === "POST") {
      const origin = request.headers.origin;
      if (origin && origin !== `http://${request.headers.host}`) {
        response.writeHead(403).end("bad origin");
        return;
      }
      const { method, args } = await body(request);
      const result = method === "exec" ? await host.exec(args[0], args[1], args[2]) : method === "config" ? { repo } : null;
      response.writeHead(result ? 200 : 400, { "content-type": "application/json" }).end(JSON.stringify(result ?? { error: `unknown method ${method}` }));
      return;
    }
    if (url.pathname === "/") {
      response.writeHead(302, { location: "/web/client/scm/index.html" }).end();
      return;
    }
    const relative = url.pathname.slice(1);
    const file = path.resolve(root, relative);
    if (!STATIC.some((prefix) => relative.startsWith(prefix)) || !file.startsWith(`${root}/`)) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-type": TYPES[/** @type {keyof TYPES} */ (path.extname(file))] ?? "application/octet-stream" }).end(await fs.readFile(file));
  } catch (error) {
    response.writeHead(500).end(String(error instanceof Error ? error.message : error));
  }
});

server.listen(port, "127.0.0.1", () => {
  const address = /** @type {import("node:net").AddressInfo} */ (server.address());
  console.log(`http://127.0.0.1:${address.port}/?token=${token}`);
});
