import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { isIP } from "node:net";

// One admission guard for every Browser endpoint (upgrades and favorite reads/writes).
// It compares the exact Origin, the Host header and the real socket addresses. It never reads
// forwarded headers. The caller passes the existing token-mode result (`auth`); a token that
// arrived in the query string never admits a Browser request.

const DEFAULT_MAX_STATUS_AGE_MS = 5_000;
const DEFAULT_DISCOVERY_TIMEOUT_MS = 3_000;
const DEFAULT_RETRY_AFTER_FAILURE_MS = 500;
const FORWARDED_HEADERS = Object.freeze(["forwarded", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-forwarded-port", "x-forwarded-server", "x-real-ip", "x-original-host", "via"]);
const TAILSCALE_BINARIES = Object.freeze(["/usr/local/bin/tailscale", "/opt/homebrew/bin/tailscale", "/Applications/Tailscale.app/Contents/MacOS/Tailscale"]);

/** @param {string} hostname */
const stripBrackets = (hostname) => (hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname);

/** @param {string} text @returns {number[] | null} eight 16-bit groups */
function expandIPv6(text) {
  let source = text;
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/u.exec(source);
  if (dotted) {
    const parts = dotted[1].split(".").map(Number);
    if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part > 255)) {
      return null;
    }
    source = `${source.slice(0, -dotted[1].length)}${((parts[0] << 8) | parts[1]).toString(16)}:${((parts[2] << 8) | parts[3]).toString(16)}`;
  }
  const halves = source.split("::");
  if (halves.length > 2) {
    return null;
  }
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) {
    return null;
  }
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...tail].map((group) => Number.parseInt(group, 16));
  return groups.length === 8 && groups.every((group) => Number.isInteger(group) && group >= 0 && group <= 0xffff) ? groups : null;
}

/**
 * Canonical address text. An IPv4-mapped IPv6 address becomes its IPv4 form, other IPv6 forms are
 * fully expanded. Returns null for anything that is not a plain IP (zone ids included).
 * @param {unknown} value
 */
export function normalizeAddress(value) {
  if (typeof value !== "string") {
    return null;
  }
  const text = value.trim().toLowerCase();
  const family = isIP(text);
  if (family === 4) {
    return text.split(".").every((part) => part === "0" || !part.startsWith("0")) ? text : null;
  }
  if (family !== 6) {
    return null;
  }
  const groups = expandIPv6(text);
  if (!groups) {
    return null;
  }
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
    return [groups[6] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff].join(".");
  }
  return groups.map((group) => group.toString(16)).join(":");
}

/** @param {string | null} address normalized */
export const isLoopbackAddress = (address) => address !== null && (address.startsWith("127.") && isIP(address) === 4 || address === "0:0:0:0:0:0:0:1");

/** @param {string} hostname */
const isLoopbackHostname = (hostname) => hostname === "localhost" || isLoopbackAddress(normalizeAddress(stripBrackets(hostname)));

/** @param {string} name */
const normalizeDnsName = (name) => name.trim().toLowerCase().replace(/\.$/u, "");

/**
 * Parse one Origin string. The text must be the exact serialized origin (no path, no trailing slash).
 * @param {string} text
 * @returns {{ origin: string, host: string, hostname: string, protocol: string } | null}
 */
function parseExactOrigin(text) {
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.origin !== text) {
    return null;
  }
  return { origin: url.origin, host: url.host, hostname: stripBrackets(url.hostname), protocol: url.protocol };
}

/** @param {number} port */
export const defaultLocalOrigins = (port) => [`http://127.0.0.1:${port}`, `http://localhost:${port}`, `http://[::1]:${port}`];

/**
 * @typedef {{ at: number, selfIps: Set<string>, selfDns: string, peerIps: Set<string> }} TailnetSnapshot
 * @typedef {{ ok: boolean, reason?: string, kind?: "local" | "tailnet", origin?: string, peer?: string | null, local?: string | null, authority?: string }} Admission
 */

/**
 * Read `tailscale status --json` with argv only, a timeout and no shell.
 * @param {{ binary?: string, timeoutMs?: number, run?: typeof execFile }} [options]
 * @returns {(context: { signal?: AbortSignal }) => Promise<unknown>}
 */
export function tailscaleStatusReader({ binary, timeoutMs = DEFAULT_DISCOVERY_TIMEOUT_MS, run = execFile } = {}) {
  return ({ signal } = {}) => new Promise((resolve, reject) => {
    const executable = binary ?? TAILSCALE_BINARIES.find((candidate) => existsSync(candidate));
    if (!executable) {
      reject(new Error("tailscale binary not found"));
      return;
    }
    run(executable, ["status", "--json"], { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, signal, windowsHide: true }, (error, stdout) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(stdout);
    });
  });
}

/**
 * Build a snapshot from a status document. Throws unless Tailscale is running with a local address.
 * @param {unknown} raw JSON text or parsed object
 * @param {string[]} peerEntries explicit peers: Tailscale IPs or MagicDNS names
 * @param {number} at clock value at the end of the read
 * @returns {TailnetSnapshot}
 */
function snapshotFromStatus(raw, peerEntries, at) {
  const status = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (!status || typeof status !== "object" || status.BackendState !== "Running" || !status.Self) {
    throw new Error("tailscale is not running");
  }
  const selfIps = new Set((status.Self.TailscaleIPs ?? []).map(normalizeAddress).filter(Boolean));
  if (selfIps.size === 0) {
    throw new Error("tailscale reports no local address");
  }
  /** @type {Map<string, string[]>} */
  const peersByAddress = new Map();
  /** @type {Map<string, string[]>} */
  const peersByName = new Map();
  for (const peer of Object.values(status.Peer ?? {})) {
    const ips = (peer?.TailscaleIPs ?? []).map(normalizeAddress).filter(Boolean);
    for (const ip of ips) {
      peersByAddress.set(ip, ips);
    }
    if (typeof peer?.DNSName === "string" && peer.DNSName) {
      peersByName.set(normalizeDnsName(peer.DNSName), ips);
    }
  }
  const peerIps = new Set();
  for (const entry of peerEntries) {
    const address = normalizeAddress(entry);
    for (const ip of address ? (peersByAddress.has(address) ? [address] : []) : (peersByName.get(normalizeDnsName(entry)) ?? [])) {
      peerIps.add(ip);
    }
  }
  return { at, selfIps, selfDns: normalizeDnsName(String(status.Self.DNSName ?? "")), peerIps };
}

/**
 * @param {{
 *   port?: number,
 *   localOrigins?: string[],
 *   tailnetOrigins?: string[],
 *   tailnetPeers?: string[],
 *   readTailscaleStatus?: (context: { signal?: AbortSignal }) => Promise<unknown>,
 *   now?: () => number,
 *   maxStatusAgeMs?: number,
 *   discoveryTimeoutMs?: number,
 *   retryAfterFailureMs?: number,
 * }} [options]
 */
export function createBrowserAccess({
  port,
  localOrigins,
  tailnetOrigins = [],
  tailnetPeers = [],
  readTailscaleStatus = tailscaleStatusReader(),
  now = Date.now,
  maxStatusAgeMs = DEFAULT_MAX_STATUS_AGE_MS,
  discoveryTimeoutMs = DEFAULT_DISCOVERY_TIMEOUT_MS,
  retryAfterFailureMs = DEFAULT_RETRY_AFTER_FAILURE_MS,
} = {}) {
  const localList = localOrigins ?? (port === undefined ? [] : defaultLocalOrigins(port));
  /** @type {Map<string, "local" | "tailnet">} */
  const kinds = new Map();
  for (const text of localList) {
    const parsed = parseExactOrigin(text);
    if (!parsed || !isLoopbackHostname(parsed.hostname)) {
      throw new Error(`browser access: local origin must be an exact loopback origin: ${text}`);
    }
    kinds.set(parsed.origin, "local");
  }
  for (const text of tailnetOrigins) {
    const parsed = parseExactOrigin(text);
    if (!parsed || isLoopbackHostname(parsed.hostname) || kinds.has(parsed.origin)) {
      throw new Error(`browser access: tailnet origin must be an exact non-loopback origin: ${text}`);
    }
    kinds.set(parsed.origin, "tailnet");
  }
  const peerEntries = tailnetPeers.map(String);

  /** @type {TailnetSnapshot | null} */
  let snapshot = null;
  /** @type {Promise<TailnetSnapshot> | null} */
  let inflight = null;
  let failedAt = Number.NEGATIVE_INFINITY;

  const isFresh = (/** @type {TailnetSnapshot | null} */ value) => value !== null && now() - value.at >= 0 && now() - value.at <= maxStatusAgeMs;

  /** One read at a time, bounded by discoveryTimeoutMs. A failed read clears the snapshot. @returns {Promise<TailnetSnapshot>} */
  function refresh() {
    if (inflight) {
      return inflight;
    }
    const controller = new AbortController();
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    const timeout = new Promise((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error("tailscale status timed out"));
      }, discoveryTimeoutMs);
    });
    const read = (async () => snapshotFromStatus(await readTailscaleStatus({ signal: controller.signal }), peerEntries, now()))();
    read.catch(() => {});
    inflight = Promise.race([read, timeout]).then((value) => {
      snapshot = /** @type {TailnetSnapshot} */ (value);
      return snapshot;
    }, (error) => {
      snapshot = null;
      failedAt = now();
      throw error;
    }).finally(() => {
      clearTimeout(timer);
      inflight = null;
    });
    return inflight;
  }

  /** @returns {Promise<TailnetSnapshot>} */
  async function discover() {
    if (isFresh(snapshot)) {
      return /** @type {TailnetSnapshot} */ (snapshot);
    }
    snapshot = null;
    if (!inflight && now() - failedAt >= 0 && now() - failedAt < retryAfterFailureMs) {
      throw new Error("tailscale discovery failed recently");
    }
    return refresh();
  }

  /**
   * Address policy for one connection. Used at admission and again by `recheck`.
   * @param {"local" | "tailnet"} kind
   * @param {{ hostname: string }} origin
   * @param {string | null} peer normalized
   * @param {string | null} local normalized
   * @returns {Promise<{ ok: boolean, reason?: string }>}
   */
  async function checkAddresses(kind, origin, peer, local) {
    if (peer === null || local === null) {
      return { ok: false, reason: "socket-address-missing" };
    }
    if (kind === "local") {
      if (!isLoopbackAddress(peer)) {
        return { ok: false, reason: "peer-not-loopback" };
      }
      return isLoopbackAddress(local) ? { ok: true } : { ok: false, reason: "local-not-loopback" };
    }
    if (peerEntries.length === 0) {
      return { ok: false, reason: "peer-not-allowed" };
    }
    /** @type {TailnetSnapshot} */
    let current;
    try {
      current = await discover();
    } catch {
      return { ok: false, reason: "tailnet-discovery-failed" };
    }
    if (!current.selfIps.has(local)) {
      return { ok: false, reason: "local-address-mismatch" };
    }
    const literal = normalizeAddress(stripBrackets(origin.hostname));
    if (literal === null ? normalizeDnsName(origin.hostname) !== current.selfDns : literal !== local) {
      return { ok: false, reason: "authority-mismatch" };
    }
    return current.peerIps.has(peer) ? { ok: true } : { ok: false, reason: "peer-not-allowed" };
  }

  /**
   * @param {{ headers: import("node:http").IncomingHttpHeaders, rawHeaders?: string[], socket?: { remoteAddress?: string, localAddress?: string } }} request
   * @param {{ auth?: { ok: boolean, fromQuery?: boolean } }} [context] the caller's token-mode result
   * @returns {Promise<Admission>}
   */
  async function admit(request, { auth } = {}) {
    const headers = request.headers ?? {};
    /** @param {string} name */
    const occurrences = (name) => request.rawHeaders ? request.rawHeaders.filter((entry, index) => index % 2 === 0 && entry.toLowerCase() === name).length : (headers[name] === undefined ? 0 : 1);
    if (!auth?.ok) {
      return { ok: false, reason: "auth" };
    }
    if (auth.fromQuery) {
      return { ok: false, reason: "query-token" };
    }
    if (FORWARDED_HEADERS.some((name) => headers[name] !== undefined)) {
      return { ok: false, reason: "forwarded-headers" };
    }
    const originCount = occurrences("origin");
    const rawOrigin = headers.origin;
    if (originCount > 1 || (typeof rawOrigin === "string" && rawOrigin.includes(",")) || Array.isArray(rawOrigin)) {
      return { ok: false, reason: "origin-multiple" };
    }
    if (typeof rawOrigin !== "string" || rawOrigin === "") {
      return { ok: false, reason: "origin-missing" };
    }
    if (rawOrigin === "null") {
      return { ok: false, reason: "origin-opaque" };
    }
    const origin = parseExactOrigin(rawOrigin);
    if (!origin) {
      return { ok: false, reason: "origin-malformed" };
    }
    const kind = kinds.get(origin.origin);
    if (!kind) {
      return { ok: false, reason: "origin-unknown" };
    }
    const rawHost = headers.host;
    if (occurrences("host") > 1 || typeof rawHost !== "string" || rawHost === "") {
      return { ok: false, reason: "host-invalid" };
    }
    if (rawHost.toLowerCase() !== origin.host) {
      return { ok: false, reason: "host-mismatch" };
    }
    const peer = normalizeAddress(request.socket?.remoteAddress);
    const local = normalizeAddress(request.socket?.localAddress);
    const verdict = await checkAddresses(kind, origin, peer, local);
    return verdict.ok ? { ok: true, kind, origin: origin.origin, peer, local, authority: origin.host } : { ok: false, reason: verdict.reason };
  }

  /**
   * Re-run the address policy for an admitted connection with fresh discovery. The caller closes
   * the connection when this returns `ok: false`.
   * @param {Admission} admission
   * @returns {Promise<Admission>}
   */
  async function recheck(admission) {
    if (!admission?.ok || !admission.kind || !admission.origin) {
      return { ok: false, reason: "not-admitted" };
    }
    const parsed = parseExactOrigin(admission.origin);
    if (!parsed || kinds.get(parsed.origin) !== admission.kind) {
      return { ok: false, reason: "origin-unknown" };
    }
    const verdict = await checkAddresses(admission.kind, parsed, admission.peer ?? null, admission.local ?? null);
    return verdict.ok ? admission : { ok: false, reason: verdict.reason };
  }

  return { admit, recheck, refresh: () => refresh().then(() => undefined) };
}
