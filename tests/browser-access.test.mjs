import assert from "node:assert/strict";
import test from "node:test";
import { createBrowserAccess, isLoopbackAddress, normalizeAddress, tailscaleStatusReader } from "../web/server/browser-access.js";

const SELF_IP = "100.64.0.1";
const SELF_DNS = "mac.tail1234.ts.net";
const PHONE_IP = "100.64.0.2";
const LAPTOP_IP = "100.64.0.3";
const TAILNET_ORIGIN = `http://${SELF_IP}:3333`;
const OK_AUTH = { ok: true, fromQuery: false };

/** @param {{ state?: string, peers?: Record<string, { ips: string[], dns: string }>, selfIps?: string[] }} [options] */
const status = ({ state = "Running", selfIps = [SELF_IP, "fd7a:115c:a1e0::1"], peers = { a: { ips: [PHONE_IP], dns: "phone.tail1234.ts.net." }, b: { ips: [LAPTOP_IP], dns: "laptop.tail1234.ts.net." } } } = {}) => ({
  BackendState: state,
  Self: { TailscaleIPs: selfIps, DNSName: `${SELF_DNS}.` },
  Peer: Object.fromEntries(Object.entries(peers).map(([key, { ips, dns }]) => [key, { TailscaleIPs: ips, DNSName: dns }])),
});

/** A fake status reader with a call counter and a swappable result. */
function fakeStatus(initial = status()) {
  const reader = Object.assign(async () => {
    reader.calls += 1;
    if (reader.next instanceof Error) {
      throw reader.next;
    }
    return reader.next;
  }, { calls: 0, next: /** @type {unknown} */ (initial) });
  return reader;
}

function fakeClock(start = 1_000_000) {
  const clock = Object.assign(() => clock.time, { time: start });
  return clock;
}

/** @param {{ origin?: string | null, host?: string | null, remote?: string, local?: string, extra?: Record<string, string>, rawHeaders?: string[] }} [options] */
function request({ origin = "http://127.0.0.1:3333", host = "127.0.0.1:3333", remote = "127.0.0.1", local = "127.0.0.1", extra = {}, rawHeaders } = {}) {
  const headers = { ...(origin === null ? {} : { origin }), ...(host === null ? {} : { host }), ...extra };
  return { headers, rawHeaders, socket: { remoteAddress: remote, localAddress: local } };
}

const localGuard = () => createBrowserAccess({ port: 3333, readTailscaleStatus: async () => { throw new Error("must not read tailscale"); } });

function tailnetGuard(options = {}) {
  const reader = fakeStatus();
  const clock = fakeClock();
  const guard = createBrowserAccess({
    port: 3333,
    tailnetOrigins: [TAILNET_ORIGIN, `http://${SELF_DNS}:3333`],
    tailnetPeers: [PHONE_IP],
    readTailscaleStatus: reader,
    now: clock,
    maxStatusAgeMs: 5_000,
    retryAfterFailureMs: 0,
    ...options,
  });
  return { guard, reader, clock };
}

const tailnetRequest = (overrides = {}) => request({ origin: TAILNET_ORIGIN, host: `${SELF_IP}:3333`, remote: PHONE_IP, local: SELF_IP, ...overrides });

test("local origin from a loopback peer is admitted with the default loopback origins", async () => {
  const guard = localGuard();
  for (const [origin, host, remote, local] of [
    ["http://127.0.0.1:3333", "127.0.0.1:3333", "127.0.0.1", "127.0.0.1"],
    ["http://localhost:3333", "localhost:3333", "127.0.0.1", "127.0.0.1"],
    ["http://[::1]:3333", "[::1]:3333", "::1", "::1"],
  ]) {
    const result = await guard.admit(request({ origin, host, remote, local }), { auth: OK_AUTH });
    assert.equal(result.ok, true, `${origin}`);
    assert.equal(result.kind, "local");
  }
});

test("missing, opaque, malformed and duplicate Origin are rejected", async () => {
  const guard = localGuard();
  const reason = async (req) => (await guard.admit(req, { auth: OK_AUTH })).reason;
  assert.equal(await reason(request({ origin: null })), "origin-missing");
  assert.equal(await reason(request({ origin: "" })), "origin-missing");
  assert.equal(await reason(request({ origin: "null" })), "origin-opaque");
  assert.equal(await reason(request({ origin: "not a url" })), "origin-malformed");
  assert.equal(await reason(request({ origin: "http://127.0.0.1:3333/" })), "origin-malformed");
  assert.equal(await reason(request({ origin: "http://127.0.0.1:3333/path" })), "origin-malformed");
  assert.equal(await reason(request({ origin: "file://" })), "origin-malformed");
  assert.equal(await reason(request({ origin: "http://127.0.0.1:3333", rawHeaders: ["Origin", "http://127.0.0.1:3333", "Host", "127.0.0.1:3333", "origin", "http://127.0.0.1:3333"] })), "origin-multiple");
  assert.equal(await reason(request({ origin: "http://127.0.0.1:3333, http://evil.test" })), "origin-multiple");
  const array = request();
  array.headers.origin = ["http://127.0.0.1:3333", "http://127.0.0.1:3333"];
  assert.equal(await reason(array), "origin-multiple");
});

test("scheme, port and host mismatch of the Origin are rejected", async () => {
  const guard = localGuard();
  const reason = async (req) => (await guard.admit(req, { auth: OK_AUTH })).reason;
  assert.equal(await reason(request({ origin: "https://127.0.0.1:3333" })), "origin-unknown");
  assert.equal(await reason(request({ origin: "http://127.0.0.1:3334", host: "127.0.0.1:3334" })), "origin-unknown");
  assert.equal(await reason(request({ origin: "http://127.0.0.1", host: "127.0.0.1" })), "origin-unknown");
  assert.equal(await reason(request({ origin: "http://127.0.0.2:3333", host: "127.0.0.2:3333" })), "origin-unknown");
  assert.equal(await reason(request({ origin: "http://evil.test:3333", host: "evil.test:3333" })), "origin-unknown");
});

test("DNS rebinding: a configured Origin with a different Host, or no usable Host, is rejected", async () => {
  const guard = localGuard();
  const reason = async (req) => (await guard.admit(req, { auth: OK_AUTH })).reason;
  assert.equal(await reason(request({ host: "evil.test:3333" })), "host-mismatch");
  assert.equal(await reason(request({ host: "127.0.0.1:3334" })), "host-mismatch");
  assert.equal(await reason(request({ host: "localhost:3333" })), "host-mismatch");
  assert.equal(await reason(request({ host: null })), "host-invalid");
  assert.equal(await reason(request({ rawHeaders: ["Host", "127.0.0.1:3333", "Origin", "http://127.0.0.1:3333", "Host", "127.0.0.1:3333"] })), "host-invalid");
});

test("forwarded headers never grant or change the peer", async () => {
  const guard = localGuard();
  const lan = await guard.admit(request({ remote: "192.168.1.20", local: "192.168.1.9", extra: { "x-forwarded-for": "127.0.0.1" } }), { auth: OK_AUTH });
  assert.equal(lan.ok, false);
  const lanPlain = await guard.admit(request({ remote: "192.168.1.20", local: "192.168.1.9" }), { auth: OK_AUTH });
  assert.equal(lanPlain.reason, "peer-not-loopback");
  for (const name of ["forwarded", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-real-ip", "via"]) {
    const result = await guard.admit(request({ extra: { [name]: "127.0.0.1" } }), { auth: OK_AUTH });
    assert.deepEqual([name, result.ok, result.reason], [name, false, "forwarded-headers"]);
  }
});

test("IPv4-mapped IPv6 addresses are read as their IPv4 form", async () => {
  const guard = localGuard();
  assert.equal((await guard.admit(request({ remote: "::ffff:127.0.0.1", local: "::ffff:127.0.0.1" }), { auth: OK_AUTH })).ok, true);
  assert.equal((await guard.admit(request({ remote: "::ffff:7f00:1", local: "::ffff:7f00:1" }), { auth: OK_AUTH })).ok, true);
  assert.equal((await guard.admit(request({ remote: "::ffff:192.168.1.5" }), { auth: OK_AUTH })).reason, "peer-not-loopback");
  assert.equal((await guard.admit(request({ local: "::ffff:192.168.1.9" }), { auth: OK_AUTH })).reason, "local-not-loopback");
  assert.equal((await guard.admit(request({ remote: "::ffff:8.8.8.8" }), { auth: OK_AUTH })).reason, "peer-not-loopback");
  assert.equal((await guard.admit(request({ remote: "::127.0.0.1" }), { auth: OK_AUTH })).reason, "peer-not-loopback");
  assert.equal((await guard.admit(request({ remote: "127.0.0.1%lo0" }), { auth: OK_AUTH })).reason, "socket-address-missing");
  assert.equal((await guard.admit({ headers: request().headers, socket: {} }, { auth: OK_AUTH })).reason, "socket-address-missing");
  assert.equal(normalizeAddress("::ffff:100.64.0.2"), "100.64.0.2");
  assert.equal(normalizeAddress("::FFFF:6440:2"), "100.64.0.2");
  assert.equal(normalizeAddress("127.000.000.001"), null);
  assert.equal(isLoopbackAddress(normalizeAddress("::1")), true);
  assert.equal(isLoopbackAddress(normalizeAddress("::2")), false);
});

test("the caller's token-mode result is required and a query token never admits", async () => {
  const guard = localGuard();
  assert.equal((await guard.admit(request())).reason, "auth");
  assert.equal((await guard.admit(request(), { auth: { ok: false } })).reason, "auth");
  assert.equal((await guard.admit(request(), { auth: { ok: true, fromQuery: true } })).reason, "query-token");
  assert.equal((await guard.admit(request(), { auth: { ok: true } })).ok, true);
});

test("configuration refuses non-loopback local origins and ambiguous tailnet origins", () => {
  assert.throws(() => createBrowserAccess({ localOrigins: ["http://192.168.1.9:3333"] }), /loopback/u);
  assert.throws(() => createBrowserAccess({ localOrigins: ["http://127.0.0.1:3333/"] }), /loopback/u);
  assert.throws(() => createBrowserAccess({ port: 3333, tailnetOrigins: ["http://127.0.0.1:3333"] }), /tailnet origin/u);
  assert.throws(() => createBrowserAccess({ port: 3333, tailnetOrigins: ["http://localhost:3333"] }), /tailnet origin/u);
  assert.deepEqual(Object.keys(createBrowserAccess()), ["admit", "recheck", "refresh"]);
});

test("an unlisted tailnet origin, LAN peer or LAN origin is rejected without any tailscale read", async () => {
  const guard = localGuard();
  assert.equal((await guard.admit(tailnetRequest(), { auth: OK_AUTH })).reason, "origin-unknown");
  assert.equal((await guard.admit(request({ origin: "http://192.168.1.9:3333", host: "192.168.1.9:3333", remote: "192.168.1.20", local: "192.168.1.9" }), { auth: OK_AUTH })).reason, "origin-unknown");
});

test("tailnet: an explicit peer on the verified local address and authority is admitted", async () => {
  const { guard, reader } = tailnetGuard();
  const byIp = await guard.admit(tailnetRequest(), { auth: OK_AUTH });
  assert.equal(byIp.ok, true);
  assert.equal(byIp.kind, "tailnet");
  const byName = await guard.admit(tailnetRequest({ origin: `http://${SELF_DNS}:3333`, host: `${SELF_DNS}:3333` }), { auth: OK_AUTH });
  assert.equal(byName.ok, true);
  assert.equal(reader.calls, 1);
  const mapped = await guard.admit(tailnetRequest({ remote: `::ffff:${PHONE_IP}`, local: `::ffff:${SELF_IP}` }), { auth: OK_AUTH });
  assert.equal(mapped.ok, true);
});

test("tailnet: peers can be named by MagicDNS name, and an unknown name or address admits nobody", async () => {
  const byName = tailnetGuard({ tailnetPeers: ["laptop.tail1234.ts.net"] });
  assert.equal((await byName.guard.admit(tailnetRequest({ remote: LAPTOP_IP }), { auth: OK_AUTH })).ok, true);
  assert.equal((await byName.guard.admit(tailnetRequest({ remote: PHONE_IP }), { auth: OK_AUTH })).reason, "peer-not-allowed");
  const unknown = tailnetGuard({ tailnetPeers: ["100.64.0.99", "ghost.tail1234.ts.net"] });
  assert.equal((await unknown.guard.admit(tailnetRequest({ remote: "100.64.0.99" }), { auth: OK_AUTH })).reason, "peer-not-allowed");
});

test("tailnet: unauthorized LAN and tailnet peers are rejected, and the default has no peers", async () => {
  const { guard } = tailnetGuard();
  assert.equal((await guard.admit(tailnetRequest({ remote: LAPTOP_IP }), { auth: OK_AUTH })).reason, "peer-not-allowed");
  assert.equal((await guard.admit(tailnetRequest({ remote: "100.64.0.77" }), { auth: OK_AUTH })).reason, "peer-not-allowed");
  assert.equal((await guard.admit(tailnetRequest({ remote: "192.168.1.20" }), { auth: OK_AUTH })).reason, "peer-not-allowed");
  assert.equal((await guard.admit(tailnetRequest({ remote: "127.0.0.1" }), { auth: OK_AUTH })).reason, "peer-not-allowed");
  assert.equal((await guard.admit(tailnetRequest({ remote: PHONE_IP, extra: { "x-forwarded-for": PHONE_IP } }), { auth: OK_AUTH })).reason, "forwarded-headers");
  const none = tailnetGuard({ tailnetPeers: [] });
  assert.equal((await none.guard.admit(tailnetRequest(), { auth: OK_AUTH })).reason, "peer-not-allowed");
  assert.equal(none.reader.calls, 0);
});

test("tailnet: the socket local address and the origin authority must be this machine's Tailscale address", async () => {
  const { guard } = tailnetGuard();
  assert.equal((await guard.admit(tailnetRequest({ local: "192.168.1.9" }), { auth: OK_AUTH })).reason, "local-address-mismatch");
  assert.equal((await guard.admit(tailnetRequest({ local: "127.0.0.1" }), { auth: OK_AUTH })).reason, "local-address-mismatch");
  assert.equal((await guard.admit(tailnetRequest({ local: "100.64.0.50" }), { auth: OK_AUTH })).reason, "local-address-mismatch");
  const otherIp = tailnetGuard({ tailnetOrigins: ["http://100.64.0.50:3333"] });
  assert.equal((await otherIp.guard.admit(tailnetRequest({ origin: "http://100.64.0.50:3333", host: "100.64.0.50:3333" }), { auth: OK_AUTH })).reason, "authority-mismatch");
  const otherName = tailnetGuard({ tailnetOrigins: ["http://other.tail1234.ts.net:3333"] });
  assert.equal((await otherName.guard.admit(tailnetRequest({ origin: "http://other.tail1234.ts.net:3333", host: "other.tail1234.ts.net:3333" }), { auth: OK_AUTH })).reason, "authority-mismatch");
  assert.equal((await guard.admit(tailnetRequest({ host: `${SELF_IP}:3334` }), { auth: OK_AUTH })).reason, "host-mismatch");
});

test("tailnet: discovery is reused while fresh and read again when stale", async () => {
  const { guard, reader, clock } = tailnetGuard();
  await guard.admit(tailnetRequest(), { auth: OK_AUTH });
  clock.time += 5_000;
  await guard.admit(tailnetRequest(), { auth: OK_AUTH });
  assert.equal(reader.calls, 1);
  clock.time += 1;
  await guard.admit(tailnetRequest(), { auth: OK_AUTH });
  assert.equal(reader.calls, 2);
});

test("tailnet: stale discovery that cannot be refreshed fails closed", async () => {
  const { guard, reader, clock } = tailnetGuard();
  assert.equal((await guard.admit(tailnetRequest(), { auth: OK_AUTH })).ok, true);
  clock.time += 60_000;
  reader.next = new Error("tailscaled not reachable");
  assert.equal((await guard.admit(tailnetRequest(), { auth: OK_AUTH })).reason, "tailnet-discovery-failed");
  reader.next = status();
  assert.equal((await guard.admit(tailnetRequest(), { auth: OK_AUTH })).ok, true);
  clock.time -= 120_000;
  assert.equal((await guard.admit(tailnetRequest(), { auth: OK_AUTH })).ok, true);
});

test("tailnet: bad status documents fail closed", async () => {
  for (const bad of [status({ state: "Stopped" }), status({ selfIps: [] }), "not json", null, {}]) {
    const { guard, reader } = tailnetGuard();
    reader.next = bad;
    assert.equal((await guard.admit(tailnetRequest(), { auth: OK_AUTH })).reason, "tailnet-discovery-failed", JSON.stringify(bad));
  }
});

test("tailnet: a status read that hangs is cut off at the timeout and aborted", async () => {
  // A loaded parallel suite can stall this process's event loop past the 20 ms timer, so take
  // the best of a few runs: a regression that never times out never returns fast in any run.
  const attempts = [];
  for (let run = 0; run < 3; run++) {
    let aborted = false;
    const { guard } = tailnetGuard({
      discoveryTimeoutMs: 20,
      readTailscaleStatus: ({ signal }) => new Promise(() => signal.addEventListener("abort", () => { aborted = true; })),
    });
    const started = Date.now();
    assert.equal((await guard.admit(tailnetRequest(), { auth: OK_AUTH })).reason, "tailnet-discovery-failed");
    attempts.push(Date.now() - started);
    assert.equal(aborted, true);
  }
  assert.ok(Math.min(...attempts) < 1_000, `each attempt took ${attempts.join(", ")} ms`);
});

test("tailnet: concurrent admissions share one status read, and a recent failure is not retried at once", async () => {
  const { guard, reader } = tailnetGuard();
  const results = await Promise.all([1, 2, 3, 4].map(() => guard.admit(tailnetRequest(), { auth: OK_AUTH })));
  assert.deepEqual(results.map((result) => result.ok), [true, true, true, true]);
  assert.equal(reader.calls, 1);

  const failing = tailnetGuard({ retryAfterFailureMs: 1_000 });
  failing.reader.next = new Error("down");
  await failing.guard.admit(tailnetRequest(), { auth: OK_AUTH });
  await failing.guard.admit(tailnetRequest(), { auth: OK_AUTH });
  assert.equal(failing.reader.calls, 1);
  failing.clock.time += 1_000;
  await failing.guard.admit(tailnetRequest(), { auth: OK_AUTH });
  assert.equal(failing.reader.calls, 2);
});

test("recheck closes a connection whose peer, address or discovery is no longer valid", async () => {
  const { guard, reader, clock } = tailnetGuard();
  const admission = await guard.admit(tailnetRequest(), { auth: OK_AUTH });
  assert.equal((await guard.recheck(admission)).ok, true);

  clock.time += 10_000;
  reader.next = status({ peers: { b: { ips: [LAPTOP_IP], dns: "laptop.tail1234.ts.net." } } });
  assert.equal((await guard.recheck(admission)).reason, "peer-not-allowed");

  reader.next = status({ selfIps: ["100.64.0.200"] });
  clock.time += 10_000;
  assert.equal((await guard.recheck(admission)).reason, "local-address-mismatch");

  reader.next = new Error("down");
  clock.time += 10_000;
  assert.equal((await guard.recheck(admission)).reason, "tailnet-discovery-failed");

  assert.equal((await guard.recheck({ ok: false })).reason, "not-admitted");
  assert.equal((await guard.recheck(undefined)).reason, "not-admitted");
});

test("recheck of a local connection needs no discovery", async () => {
  const guard = localGuard();
  const admission = await guard.admit(request(), { auth: OK_AUTH });
  assert.equal((await guard.recheck(admission)).ok, true);
});

test("tailscale status reader runs argv only with a timeout and no shell", async () => {
  /** @type {unknown[]} */
  const calls = [];
  const reader = tailscaleStatusReader({
    binary: "/bin/tailscale-test",
    timeoutMs: 1234,
    run: (file, args, options, done) => {
      calls.push([file, args, options.timeout]);
      done(null, "{\"BackendState\":\"Running\"}");
    },
  });
  assert.equal(await reader({}), "{\"BackendState\":\"Running\"}");
  assert.deepEqual(calls, [["/bin/tailscale-test", ["status", "--json"], 1234]]);
  await assert.rejects(tailscaleStatusReader({ binary: "/x", run: (_f, _a, _o, done) => done(new Error("boom")) })({}), /boom/u);
});
