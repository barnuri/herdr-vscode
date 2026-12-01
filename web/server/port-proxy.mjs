import { createServer, request as httpRequest } from "node:http";
import { connect as connectSocket } from "node:net";

const TIMEOUT_MS = 20_000;
const HOP_BY_HOP_HEADERS = new Set(["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade"]);
const LOOPBACK_TARGETS = new Set(["127.0.0.1", "::1", "localhost"]);

/** @param {import("node:http").IncomingHttpHeaders | Record<string, string | string[] | undefined>} headers */
export function stripHopByHop(headers) {
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !HOP_BY_HOP_HEADERS.has(name.toLowerCase())));
}

/** @param {string | undefined} location @param {URL} target @param {string} mappedOrigin */
export function rewriteLocation(location, target, mappedOrigin) {
  if (!location) {
    return undefined;
  }
  const resolved = new URL(location, target);
  if (resolved.hostname !== target.hostname || Number(resolved.port || 80) !== Number(target.port || 80)) {
    return resolved.href;
  }
  return `${mappedOrigin}${resolved.pathname}${resolved.search}${resolved.hash}`;
}

/** @param {string | string[] | undefined} cookies */
export function rewriteSetCookie(cookies) {
  if (cookies === undefined) {
    return undefined;
  }
  const values = Array.isArray(cookies) ? cookies : [cookies];
  return values.map((cookie) => cookie.split(";").filter((part) => part.trim().toLowerCase() !== "domain=" && !part.trim().toLowerCase().startsWith("domain=")).join(";"));
}

/** @param {number | string | { port?: number | string, host?: string }} target */
export function parseLoopbackTarget(target) {
  let host = "127.0.0.1";
  let portValue = target;
  if (typeof target === "object") {
    host = String(target.host ?? host);
    portValue = target.port ?? 0;
  }
  if (!LOOPBACK_TARGETS.has(host.toLowerCase().replace(/^\[|\]$/gu, ""))) {
    throw new Error("proxy target must use a loopback host");
  }
  const port = Number(portValue);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("proxy target port must be between 1 and 65535");
  }
  return { host: host === "localhost" ? "127.0.0.1" : host, port };
}

/**
 * @param {{ bind: string, pool: number[], selfPort: number, mappedHost?: string }} options
 */
export function createPortProxy({ bind, pool, selfPort, mappedHost = bind }) {
  const entries = new Map();
  const targets = new Map();

  const availablePort = () => pool.find((port) => port !== selfPort && !entries.has(port));
  const mappedOrigin = (port) => {
    const host = mappedHost.includes(":") ? `[${mappedHost}]` : mappedHost;
    return `http://${host}:${port}`;
  };

  /** @param {import("node:http").IncomingMessage} request @param {import("node:http").ServerResponse} response @param {{host: string, port: number, mappedOrigin: string}} mapping */
  function forwardHttp(request, response, mapping) {
    const targetUrl = new URL(request.url ?? "/", `http://${mapping.host}:${mapping.port}`);
    const upstream = httpRequest({
      hostname: mapping.host,
      port: mapping.port,
      method: request.method,
      path: `${targetUrl.pathname}${targetUrl.search}`,
      headers: { ...stripHopByHop(request.headers), host: `${mapping.host}:${mapping.port}` },
    }, (incoming) => {
      const headers = stripHopByHop(incoming.headers);
      if (headers.location) {
        headers.location = rewriteLocation(String(headers.location), targetUrl, mapping.mappedOrigin);
      }
      if (headers["set-cookie"]) {
        headers["set-cookie"] = rewriteSetCookie(incoming.headers["set-cookie"]);
      }
      response.writeHead(incoming.statusCode ?? 502, headers);
      incoming.pipe(response);
    });
    upstream.setTimeout(TIMEOUT_MS, () => upstream.destroy(new Error("proxy: upstream request timed out")));
    upstream.on("error", (error) => {
      if (!response.headersSent) {
        response.writeHead(502, { "content-type": "text/plain; charset=utf-8" }).end(error.message);
      } else {
        response.destroy(error);
      }
    });
    request.pipe(upstream);
  }

  /** @param {import("node:http").IncomingMessage} request @param {import("node:stream").Duplex} client @param {Buffer} head @param {{host: string, port: number}} mapping */
  function forwardUpgrade(request, client, head, mapping) {
    const upstream = connectSocket(mapping.port, mapping.host);
    upstream.once("connect", () => {
      const headers = { ...request.headers, host: `${mapping.host}:${mapping.port}` };
      const lines = Object.entries(headers).flatMap(([name, value]) => value === undefined ? [] : [`${name}: ${Array.isArray(value) ? value.join(", ") : value}`]);
      upstream.write(`${request.method} ${request.url ?? "/"} HTTP/${request.httpVersion}\r\n${lines.join("\r\n")}\r\n\r\n`);
      if (head.length) {
        upstream.write(head);
      }
      client.pipe(upstream).pipe(client);
    });
    upstream.setTimeout(TIMEOUT_MS, () => upstream.destroy());
    upstream.on("error", () => client.destroy());
    client.on("error", () => upstream.destroy());
  }

  async function open(rawTarget) {
    const { host, port: targetPort } = parseLoopbackTarget(rawTarget);
    if (targetPort === selfPort || pool.includes(targetPort)) {
      throw new Error(`proxy target port ${targetPort} is not allowed`);
    }
    const key = `${host}:${targetPort}`;
    const existing = targets.get(key);
    if (existing) {
      return existing.result;
    }
    const port = availablePort();
    if (!port) {
      throw new Error(`proxy port pool is exhausted (${pool[0]}-${pool.at(-1)})`);
    }
    const origin = mappedOrigin(port);
    const mapping = { host, port: targetPort, mappedOrigin: origin };
    const server = createServer((request, response) => forwardHttp(request, response, mapping));
    server.on("upgrade", (request, socket, head) => forwardUpgrade(request, socket, head, mapping));
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, bind, () => resolve(undefined));
    });
    const result = { port, url: origin, target: targetPort, targetHost: host };
    const entry = { server, result, key };
    entries.set(port, entry);
    targets.set(key, entry);
    return result;
  }

  async function close(port) {
    const entry = entries.get(Number(port));
    if (!entry) {
      return false;
    }
    entries.delete(Number(port));
    targets.delete(entry.key);
    await new Promise((resolve) => {
      entry.server.closeAllConnections();
      entry.server.close(() => resolve(undefined));
    });
    return true;
  }

  return {
    open,
    list: () => [...entries.values()].map((entry) => entry.result),
    close,
    closeAll: async () => {
      await Promise.all([...entries.keys()].map(close));
    },
  };
}
