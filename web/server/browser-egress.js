import { lookup as dnsLookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";

const SUPPORTED_PROTOCOLS = new Set(["http:", "https:"]);
const METADATA_HOSTS = new Set(["metadata.google.internal", "metadata.azure.internal"]);
// Cloud metadata endpoints. Denied in every mode, also with allowLocal and an admin allowlist.
const METADATA_ADDRESSES = Object.freeze(["169.254.169.254", "169.254.170.2", "168.63.129.16", "100.100.100.200", "fd00:ec2::254"]);

export class BrowserEgressError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "BrowserEgressError";
    this.code = code;
  }
}

function ipv4Number(value) {
  if (net.isIP(value) !== 4) {
    return null;
  }
  return value.split(".").reduce((result, octet) => (result * 256) + Number(octet), 0);
}

function parseAddress(value) {
  let address = String(value).toLowerCase().split("%")[0];
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/u.exec(address);
  if (mapped) {
    return mapped[1];
  }
  const words = net.isIP(address) === 6 ? ipv6Words(address) : null;
  if (words && words.slice(0, 5).every((word) => word === 0) && words[5] === 0xffff) {
    return `${words[6] >> 8}.${words[6] & 255}.${words[7] >> 8}.${words[7] & 255}`;
  }
  return address;
}

function isPublicIpv4(address) {
  const parts = address.split(".").map(Number);
  if (parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return false;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127 || a >= 224) {
    return false;
  }
  if (a === 100 && b >= 64 && b <= 127) {
    return false;
  }
  if (a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168) {
    return false;
  }
  if (a === 192 && b === 0 || a === 192 && b === 88 && parts[2] === 99 || a === 198 && (b === 18 || b === 19)) {
    return false;
  }
  if (a === 198 && b === 51 && parts[2] === 100 || a === 203 && b === 0 && parts[2] === 113) {
    return false;
  }
  if (a === 192 && b === 0 && [0, 170, 171].includes(parts[2])) {
    return false;
  }
  return true;
}

function ipv6Words(address) {
  const halves = address.split("::");
  if (halves.length > 2) {
    return null;
  }
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - left.length - right.length;
  if (missing < 0 || missing > 7 && halves.length === 1) {
    return null;
  }
  return [...left, ...Array(missing).fill("0"), ...right].map((word) => Number.parseInt(word || "0", 16));
}

function isPublicAddress(address) {
  const normalized = parseAddress(address);
  const version = net.isIP(normalized);
  if (version === 4) {
    return isPublicIpv4(normalized);
  }
  if (version !== 6) {
    return false;
  }
  const words = ipv6Words(normalized);
  if (!words) {
    return false;
  }
  if (words.slice(0, 5).every((word) => word === 0) && words[5] === 0xffff) {
    const embedded = `${words[6] >> 8}.${words[6] & 255}.${words[7] >> 8}.${words[7] & 255}`;
    return isPublicIpv4(embedded);
  }
  if (words.every((word) => word === 0) || words.slice(0, 7).every((word) => word === 0) && words[7] <= 1) {
    return false;
  }
  const first = words[0];
  if ((first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xff00) === 0xff00 || (first & 0xffc0) === 0xfec0) {
    return false;
  }
  if (first === 0x2001 && words[1] >= 0xdb8 && words[1] <= 0x0dbf) {
    return false;
  }
  return true;
}

/** Loopback, private (RFC 1918, fc00::/7) and link-local addresses: what "allow local" opens. Metadata addresses are denied separately. */
function isLocalAddress(address) {
  const normalized = parseAddress(address);
  const version = net.isIP(normalized);
  if (version === 4) {
    const [a, b] = normalized.split(".").map(Number);
    return a === 127 || a === 10 || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168 || a === 169 && b === 254;
  }
  const words = version === 6 ? ipv6Words(normalized) : null;
  if (!words) {
    return false;
  }
  return words.slice(0, 7).every((word) => word === 0) && words[7] === 1 || (words[0] & 0xfe00) === 0xfc00 || (words[0] & 0xffc0) === 0xfe80;
}

function cidrContains(address, cidr) {
  const slash = cidr.lastIndexOf("/");
  const network = slash === -1 ? cidr : cidr.slice(0, slash);
  const prefix = slash === -1 ? (net.isIP(network) === 4 ? 32 : 128) : Number(cidr.slice(slash + 1));
  const normalizedAddress = parseAddress(address);
  const normalizedNetwork = parseAddress(network);
  if (net.isIP(normalizedAddress) === 4 && net.isIP(normalizedNetwork) === 4) {
    if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) {
      return false;
    }
    const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
    return ((ipv4Number(normalizedAddress) & mask) >>> 0) === ((ipv4Number(normalizedNetwork) & mask) >>> 0);
  }
  if (net.isIP(normalizedAddress) !== 6 || net.isIP(normalizedNetwork) !== 6 || !Number.isInteger(prefix) || prefix < 0 || prefix > 128) {
    return false;
  }
  const addressWords = ipv6Words(normalizedAddress);
  const networkWords = ipv6Words(normalizedNetwork);
  for (let bit = 0; bit < prefix; bit += 1) {
    const word = Math.floor(bit / 16);
    const offset = 15 - (bit % 16);
    if (((addressWords[word] >> offset) & 1) !== ((networkWords[word] >> offset) & 1)) {
      return false;
    }
  }
  return true;
}

function targetFromUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new BrowserEgressError("bad-target", "the browser proxy target is not a valid URL");
  }
  if (!SUPPORTED_PROTOCOLS.has(url.protocol) || url.username || url.password) {
    throw new BrowserEgressError("bad-target", "the browser proxy target is not allowed");
  }
  const port = url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80;
  return { url, host: url.hostname.replace(/^\[|\]$/gu, "").toLowerCase(), port };
}

function connectTarget(value) {
  const match = /^\[([^\]]+)\]:(\d{1,5})$/u.exec(value) ?? /^([^:]+):(\d{1,5})$/u.exec(value);
  if (!match) {
    throw new BrowserEgressError("bad-target", "the CONNECT target is invalid");
  }
  const port = Number(match[2]);
  if (port < 1 || port > 65535) {
    throw new BrowserEgressError("bad-target", "the CONNECT port is invalid");
  }
  return { host: match[1].toLowerCase(), port };
}

function normalizeAllowlist(entries) {
  return entries.map((entry) => {
    if (!entry || typeof entry.host !== "string" || !Number.isInteger(entry.port) || entry.port < 1 || entry.port > 65535) {
      throw new TypeError("private allowlist entries require a host and port");
    }
    if (!Array.isArray(entry.addresses) || entry.addresses.length === 0 || entry.addresses.some((address) => typeof address !== "string" || !cidrContains(address.includes("/") ? address.slice(0, address.indexOf("/")) : address, address))) {
      throw new TypeError("private allowlist entries require addresses or CIDR ranges");
    }
    return { host: entry.host.toLowerCase(), port: entry.port, addresses: entry.addresses };
  });
}

export function createBrowserEgressPolicy(options = {}) {
  const resolver = options.resolve ?? ((host) => dnsLookup(host, { all: true, verbatim: true }));
  const deniedAddresses = [...METADATA_ADDRESSES, ...(options.deniedAddresses ?? [])];
  const privateAllowlist = normalizeAllowlist(options.privateAllowlist ?? []);
  const deniedPorts = new Set(options.deniedPorts ?? []);
  const adminAllowlist = options.adminAllowlist === true;
  // allowLocal opens loopback, private and link-local targets (localhost dev servers). It never lifts
  // metadata hosts and addresses, deniedAddresses, or deniedPorts. Without it only public addresses pass.
  const allowLocal = options.allowLocal === true;

  function privateMatch(host, port, address) {
    if (!adminAllowlist) {
      return false;
    }
    return privateAllowlist.some((entry) => entry.host === host && entry.port === port && entry.addresses.some((range) => cidrContains(address, range)));
  }

  async function resolve(host, port) {
    const named = net.isIP(host) === 0;
    if (named && (METADATA_HOSTS.has(host.replace(/\.$/u, "")) || !allowLocal && (!host.includes(".") || host.endsWith(".local")))) {
      throw new BrowserEgressError("blocked-target", "the browser proxy target is not a public host");
    }
    if (deniedPorts.has(port)) {
      throw new BrowserEgressError("blocked-target", "the browser proxy port is not allowed");
    }
    const records = net.isIP(host) ? [{ address: host }] : await resolver(host).catch(() => {
      throw new BrowserEgressError("dns-failed", "the browser proxy could not resolve the target");
    });
    const addresses = records.map((record) => typeof record === "string" ? record : record.address).map(parseAddress);
    const allowed = addresses.filter((address) => !deniedAddresses.some((range) => cidrContains(address, range))
      && (isPublicAddress(address) || allowLocal && isLocalAddress(address) || privateMatch(host, port, address)));
    if (allowed.length === 0) {
      throw new BrowserEgressError("blocked-target", "the browser proxy target resolved only to blocked addresses");
    }
    return { host, port, addresses: allowed };
  }

  return { resolve, denyPort: (port) => {
    deniedPorts.add(port);
  }, checkUrl: (value) => {
    const target = targetFromUrl(value);
    return resolve(target.host, target.port).then((resolved) => ({ ...target, ...resolved }));
  }, checkConnect: (value) => {
    const target = connectTarget(value);
    return resolve(target.host, target.port);
  } };
}

function sendError(socket, status, text) {
  socket.end(`HTTP/1.1 ${status} ${http.STATUS_CODES[status] ?? "Error"}\r\nConnection: close\r\nContent-Length: 0\r\nX-Policy: ${text}\r\n\r\n`);
}

function forwardHeaders(headers) {
  const forwarded = { ...headers };
  for (const name of ["connection", "proxy-authorization", "proxy-connection", "keep-alive", "transfer-encoding", "upgrade"]) {
    delete forwarded[name];
  }
  return forwarded;
}

export function assertBrowserIsolation(contract) {
  if (!contract || contract.available !== true || contract.kind !== "loopback-proxy" || contract.address === undefined) {
    throw new BrowserEgressError("isolation-unavailable", "browser egress isolation is unavailable");
  }
  const address = parseAddress(contract.address);
  if (net.isIP(address) !== 4 || !address.startsWith("127.0.0.") || !Number.isInteger(contract.port) || contract.port < 1 || contract.port > 65535) {
    throw new BrowserEgressError("isolation-invalid", "browser egress isolation is invalid");
  }
  return { proxyUrl: `http://${address}:${contract.port}`, bypassList: "<-loopback>" };
}

export function createBrowserEgressProxy(options = {}) {
  const policy = options.policy ?? createBrowserEgressPolicy(options);
  const connect = options.connect ?? ((address, port) => net.connect({ host: address, port }));
  const sockets = new Set();

  /** Connect to the first checked address that answers (localhost resolves to ::1 and 127.0.0.1). */
  async function connectChecked(target) {
    let failure = new Error("no address");
    for (const address of target.addresses) {
      const upstream = connect(address, target.port, target.host);
      sockets.add(upstream);
      upstream.once("close", () => sockets.delete(upstream));
      try {
        await new Promise((resolve, reject) => {
          upstream.once("connect", resolve);
          upstream.once("error", reject);
        });
        upstream.on("error", () => upstream.destroy());
        return upstream;
      } catch (error) {
        failure = error;
        upstream.destroy();
      }
    }
    throw failure;
  }

  let listeningAddress = null;
  const server = http.createServer();

  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });

  server.on("request", async (request, response) => {
    try {
      const requestTarget = request.url?.startsWith("/") ? `http://${request.headers.host}${request.url}` : request.url;
      const target = await policy.checkUrl(requestTarget ?? "");
      const requestModule = target.url.protocol === "https:" ? https : http;
      const socket = await connectChecked(target);
      const upstream = requestModule.request({
        protocol: target.url.protocol,
        host: target.addresses[0],
        port: target.port,
        method: request.method,
        path: `${target.url.pathname}${target.url.search}`,
        headers: { ...forwardHeaders(request.headers), host: target.url.host, connection: "close" },
        servername: target.host,
        createConnection: target.url.protocol === "https:"
          ? () => tls.connect({ socket, servername: target.host })
          : () => socket,
      }, (upstreamResponse) => {
        response.writeHead(upstreamResponse.statusCode ?? 502, forwardHeaders(upstreamResponse.headers));
        upstreamResponse.pipe(response);
      });
      upstream.on("error", () => response.destroy());
      request.pipe(upstream);
    } catch (error) {
      response.writeHead(error instanceof BrowserEgressError ? 403 : 502, { "content-length": "0" });
      response.end();
    }
  });

  server.on("connect", async (request, clientSocket, head) => {
    let upstream;
    try {
      const target = await policy.checkConnect(request.url ?? "");
      clientSocket.on("error", () => upstream?.destroy());
      upstream = await connectChecked(target);
      clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length > 0) {
        upstream.write(head);
      }
      clientSocket.pipe(upstream).pipe(clientSocket);
    } catch {
      upstream?.destroy();
      sendError(clientSocket, 403, "blocked");
    }
  });

  return {
    async listen() {
      if (listeningAddress) {
        return listeningAddress;
      }
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
      });
      const bound = server.address();
      policy.denyPort?.(bound.port);
      listeningAddress = { available: true, kind: "loopback-proxy", address: "127.0.0.1", port: bound.port };
      return listeningAddress;
    },
    async close() {
      for (const socket of sockets) {
        socket.destroy();
      }
      sockets.clear();
      if (!server.listening) {
        return;
      }
      await new Promise((resolve) => server.close(resolve));
      listeningAddress = null;
    },
    policy,
    server,
  };
}
