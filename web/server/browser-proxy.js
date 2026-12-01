import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { decodeBrowserOrigin } from "../../shared/browser-core.js";

const MAX_REDIRECTS = 8;
const MAX_HTML_BYTES = 10 * 1024 * 1024;
const TIMEOUT_MS = 20_000;
const HOP_HEADERS = new Set(["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade"]);

/** @param {string} address */
function isPrivateAddress(address) {
  const normalized = address.toLowerCase();
  if (normalized === "::" || normalized === "::1" || normalized.startsWith("fe80:") || normalized.startsWith("fc") || normalized.startsWith("fd")) {
    return true;
  }
  const ipv4 = normalized.startsWith("::ffff:") ? normalized.slice(7) : normalized;
  const [a, b] = ipv4.split(".").map(Number);
  return a === 0 || a === 10 || a === 127 || a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168;
}

/** @param {URL} url */
async function assertPublicTarget(url) {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("browser: unsupported protocol");
  }
  if (url.username || url.password) {
    throw new Error("browser: credentials in URLs are not supported");
  }
  const addresses = await lookup(url.hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => isPrivateAddress(address))) {
    throw new Error("browser: private network targets are not allowed");
  }
  return addresses;
}

/** @param {string} raw @param {URL} target */
export function rewriteBrowserHtml(raw, target) {
  const rewriteAttribute = (_match, name, quote, value) => {
    try {
      const resolved = new URL(value, target);
      if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
        return `${name}=${quote}${value}${quote}`;
      }
      const proxyOrigin = Buffer.from(resolved.origin).toString("base64url");
      return `${name}=${quote}/browser/${proxyOrigin}${resolved.pathname}${resolved.search}${resolved.hash}${quote}`;
    } catch {
      return `${name}=${quote}${value}${quote}`;
    }
  };
  const html = raw.replace(/(href|src|action)=(['"])([^'"]*)['"]/giu, rewriteAttribute);
  const notify = `<script>addEventListener('load',function(){parent.postMessage({type:'browser-nav',url:${JSON.stringify(target.href)},title:document.title},'*')});addEventListener('popstate',function(){parent.postMessage({type:'browser-nav',url:${JSON.stringify(target.href)},title:document.title},'*')})</script>`;
  return /<head[^>]*>/iu.test(html) ? html.replace(/(<head[^>]*>)/iu, `$1${notify}`) : `${notify}${html}`;
}

/** @param {import("node:http").IncomingHttpHeaders} headers */
export function requestHeaders(headers) {
  const privateHeaders = new Set(["authorization", "cookie", "host", "origin", "accept-encoding"]);
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !HOP_HEADERS.has(name.toLowerCase()) && !privateHeaders.has(name.toLowerCase())));
}

/** @param {import("node:http").IncomingMessage} upstream @param {import("node:http").ServerResponse} response */
function responseHeaders(upstream, response) {
  const headers = { ...upstream.headers };
  for (const name of HOP_HEADERS) {
    delete headers[name];
  }
  delete headers["content-security-policy"];
  delete headers["x-frame-options"];
  delete headers["frame-options"];
  response.setHeader("cache-control", "no-store");
  response.setHeader("x-content-type-options", "nosniff");
  for (const [name, value] of Object.entries(headers)) {
    if (value !== undefined && name.toLowerCase() !== "set-cookie") {
      response.setHeader(name, value);
    }
  }
}

/** @param {URL} target @param {{address: string, family: number}} address @param {string} base @param {import("node:http").IncomingMessage} request @param {import("node:http").ServerResponse} response @param {number} [redirects] */
export function forwardBrowserRequest(target, address, base, request, response, redirects = 0) {
  const transport = target.protocol === "https:" ? https : http;
  const headers = { ...requestHeaders(request.headers), host: target.host, "accept-encoding": "identity", referer: target.origin };
  const requestOptions = {
    method: request.method,
    headers,
    hostname: address.address,
    servername: target.protocol === "https:" ? target.hostname : undefined,
  };
  const outbound = transport.request(target, requestOptions, async (upstream) => {
    const status = upstream.statusCode ?? 502;
    const location = upstream.headers.location;
    if (status >= 300 && status < 400 && location) {
      upstream.resume();
      if (redirects >= MAX_REDIRECTS) {
        response.writeHead(502, { "content-type": "text/plain; charset=utf-8" }).end("browser: too many redirects");
        return;
      }
      try {
        const next = new URL(location, target);
        const nextAddresses = await assertPublicTarget(next);
        const nextBase = `/browser/${Buffer.from(next.origin).toString("base64url")}`;
        forwardBrowserRequest(next, nextAddresses[0], nextBase, request, response, redirects + 1);
      } catch (error) {
        response.writeHead(502, { "content-type": "text/plain; charset=utf-8" }).end(String(error instanceof Error ? error.message : error));
      }
      return;
    }
    responseHeaders(upstream, response);
    response.statusCode = status;
    const contentType = String(upstream.headers["content-type"] ?? "");
    if (!contentType.includes("text/html")) {
      upstream.pipe(response);
      return;
    }
    const chunks = [];
    let size = 0;
    let aborted = false;
    upstream.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_HTML_BYTES) {
        aborted = true;
        upstream.destroy();
        if (!response.headersSent) {
          response.writeHead(502).end("browser: page is too large");
        }
        return;
      }
      chunks.push(chunk);
    });
    upstream.on("end", () => {
      if (aborted) {
        return;
      }
      const html = rewriteBrowserHtml(Buffer.concat(chunks).toString("utf8"), target);
      response.end(html);
    });
  });
  outbound.setTimeout(TIMEOUT_MS, () => outbound.destroy(new Error("browser: upstream request timed out")));
  outbound.on("error", (error) => {
    if (!response.headersSent) {
      response.writeHead(502, { "content-type": "text/plain; charset=utf-8" }).end(error.message);
    } else {
      response.destroy(error);
    }
  });
  if (request.method === "GET" || request.method === "HEAD") {
    outbound.end();
  } else {
    request.pipe(outbound);
  }
}

/** @param {import("node:http").IncomingMessage} request @param {import("node:http").ServerResponse} response */
export async function handleBrowserRequest(request, response) {
  const url = new URL(request.url ?? "/", "http://localhost");
  const match = /^\/browser\/([^/]+)(\/.*)?$/u.exec(url.pathname);
  if (!match) {
    return false;
  }
  try {
    const origin = decodeBrowserOrigin(match[1]);
    const target = new URL(`${origin}${match[2] ?? "/"}${url.search}`);
    const addresses = await assertPublicTarget(target);
    forwardBrowserRequest(target, addresses[0], `/browser/${match[1]}`, request, response);
  } catch (error) {
    response.writeHead(400, { "content-type": "text/plain; charset=utf-8" }).end(String(error instanceof Error ? error.message : error));
  }
  return true;
}
