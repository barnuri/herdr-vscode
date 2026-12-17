import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { WebSocket as WsClient } from "ws";
import { startServer } from "../web/server/server.js";
import { browserProxyUrl, createBrowserViewModel, decodeBrowserOrigin, encodeBrowserOrigin, normalizeBrowserUrl, pushBrowserHistory } from "../shared/browser-core.js";

// The browser client code uses the global WebSocket; Node v20 has none, so stand in with the `ws` client.
globalThis.WebSocket = WsClient;

test("browser URLs normalize input and reject unsupported schemes", () => {
  assert.equal(normalizeBrowserUrl("example.com/path"), "https://example.com/path");
  assert.equal(normalizeBrowserUrl("http://example.com/a#section"), "http://example.com/a");
  assert.throws(() => normalizeBrowserUrl("file:///tmp/private"), /only http and https/u);
});

test("browser origins round-trip and proxy URLs retain path and query", () => {
  const encoded = encodeBrowserOrigin("https://example.com/path");
  assert.equal(decodeBrowserOrigin(encoded), "https://example.com");
  assert.equal(browserProxyUrl("https://example.com/a?q=1"), `/browser/${encoded}/a?q=1`);
  assert.throws(() => decodeBrowserOrigin(Buffer.from("javascript:alert(1)").toString("base64url")), /invalid/u);
});

test("browser history is bounded and does not duplicate adjacent entries", () => {
  assert.deepEqual(pushBrowserHistory(["a"], "a"), ["a"]);
  const long = Array.from({ length: 51 }, (_, index) => String(index));
  assert.equal(pushBrowserHistory(long, "next").length, 50);
  assert.equal(pushBrowserHistory(long, "next").at(-1), "next");
});

test("browser view model uses a fake host and reports navigation failures", async () => {
  const opened = [];
  const model = createBrowserViewModel({
    open: async (url) => {
      opened.push(url);
      return url;
    },
    title: (url) => new URL(url).hostname,
  }, { initialUrl: "https://start.example" });
  assert.equal((await model.navigate("next.example/page")).url, "https://next.example/page");
  assert.equal(model.snapshot().title, "next.example");
  assert.deepEqual(opened, ["https://next.example/page"]);

  const failure = createBrowserViewModel({ open: async () => { throw new Error("offline"); } });
  const state = await failure.navigate("https://example.com");
  assert.equal(state.error, "offline");
  assert.equal(state.busy, false);
});

const work = mkdtempSync(path.join(tmpdir(), "herdr-vscode-browser-"));
const TOKEN = "test-token";
const jsonHeaders = (/** @type {string | undefined} */ origin) => ({ authorization: `Bearer ${TOKEN}`, "content-type": "application/json", ...(origin ? { origin } : {}) });

/** A stream that records what the server asks of it. */
function fakeStream() {
  const calls = /** @type {string[]} */ ([]);
  return {
    calls,
    sockets: /** @type {any[]} */ ([]),
    attach(/** @type {any} */ ws) {
      calls.push("attach");
      this.sockets.push(ws);
      return {};
    },
    closeAll: async () => {},
    disable: async () => void calls.push("disable"),
    enable: () => (calls.push("enable"), true),
    shutdown: async () => void calls.push("shutdown"),
    stats: () => ({}),
  };
}

/** @param {{ settings?: Record<string, any> | string, browser?: Record<string, any> }} [options] */
async function boot({ settings = {}, browser = {} } = {}) {
  const settingsPath = path.join(mkdtempSync(path.join(work, "case-")), "settings.json");
  writeFileSync(settingsPath, typeof settings === "string" ? settings : JSON.stringify(settings));
  const stream = fakeStream();
  const started = await startServer({ port: 0, token: TOKEN, settingsPath, browser: { stream, readTailscaleStatus: async () => { throw new Error("no tailscale"); }, ...browser } });
  return { ...started, settingsPath, stream, post: (/** @type {unknown} */ body, /** @type {Record<string, string>} */ headers) => fetch(`${started.origin}/browser/favorites`, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) }) };
}

/** @param {string} url @param {Record<string, string>} headers @returns {Promise<{ status: number, ws?: WsClient }>} */
const openSocket = (url, headers) => new Promise((resolve) => {
  const ws = new WsClient(url, { headers });
  ws.on("unexpected-response", (_request, response) => resolve({ status: Number(response.statusCode) }));
  ws.on("open", () => resolve({ status: 101, ws }));
  ws.on("error", () => {});
});

test("favorites POST needs the token, an exact local Origin and a JSON body", async () => {
  const server = await boot();
  try {
    const { revision } = await (await server.post({ op: "list" }, jsonHeaders(server.origin))).json();
    const good = await server.post({ op: "add", revision, args: { name: "Docs", url: "https://example.com/docs" } }, jsonHeaders(server.origin));
    assert.equal(good.status, 200);
    assert.ok((await good.json()).list.some((/** @type {any} */ entry) => entry.url === "https://example.com/docs"));
    assert.ok(JSON.parse(readFileSync(server.settingsPath, "utf8")).browser.favPages.some((/** @type {any} */ entry) => entry.name === "Docs"));

    assert.equal((await server.post({ op: "list" }, jsonHeaders(undefined))).status, 403);
    assert.equal((await server.post({ op: "list" }, jsonHeaders("http://evil.example"))).status, 401);
    assert.equal((await server.post({ op: "list" }, jsonHeaders(`http://localhost:${server.port + 1}`))).status, 401);
    assert.equal((await server.post({ op: "list" }, { "content-type": "application/json", origin: server.origin })).status, 401);
    assert.equal((await server.post({ op: "list" }, { ...jsonHeaders(server.origin), "x-forwarded-for": "100.64.0.9" })).status, 403);
    assert.equal((await server.post("op=list", { ...jsonHeaders(server.origin), "content-type": "text/plain" })).status, 415);
    assert.equal((await server.post("{", jsonHeaders(server.origin))).status, 400);
    assert.equal((await server.post("x".repeat(70_000), jsonHeaders(server.origin))).status, 413);
    assert.equal((await fetch(`${server.origin}/browser/favorites`, { headers: jsonHeaders(server.origin) })).status, 405);
    const query = await fetch(`${server.origin}/browser/favorites?token=${TOKEN}`, { method: "POST", redirect: "manual", body: "{}" });
    assert.equal(query.status, 303);
  } finally {
    await server.close();
  }
});

test("a request with a tailnet Origin is refused when the socket is not on the Tailscale address", async () => {
  const status = { Self: { DNSName: "mac.tail1234.ts.net.", TailscaleIPs: ["100.64.0.1"] }, Peer: { a: { DNSName: "phone.tail1234.ts.net.", TailscaleIPs: ["100.64.0.2"] } } };
  const server = await boot({ browser: { readTailscaleStatus: async () => JSON.stringify(status) } });
  try {
    const host = `mac.tail1234.ts.net:${server.port}`;
    const response = await new Promise((resolve, reject) => {
      const request = httpRequest({ host: "127.0.0.1", port: server.port, path: "/browser/favorites", method: "POST", headers: { ...jsonHeaders(`http://${host}`), host } }, (reply) => {
        reply.resume();
        resolve(reply);
      });
      request.on("error", reject);
      request.end(JSON.stringify({ op: "list" }));
    });
    assert.equal(response.statusCode, 403);
  } finally {
    await server.close();
  }
});

test("favorites POST reports the disabled and unreadable-settings states", async () => {
  const disabled = await boot({ settings: { browser: { enabled: false, favPages: [] } } });
  try {
    const response = await disabled.post({ op: "list" }, jsonHeaders(disabled.origin));
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, "browser-disabled");
    assert.deepEqual(disabled.stream.calls.slice(0, 1), ["disable"]);
  } finally {
    await disabled.close();
  }
  const unreadable = await boot({ settings: "{ not json" });
  try {
    const response = await unreadable.post({ op: "add", revision: "r1", args: { name: "x", url: "https://example.com" } }, jsonHeaders(unreadable.origin));
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, "settings-unreadable");
    assert.equal(readFileSync(unreadable.settingsPath, "utf8"), "{ not json");
  } finally {
    await unreadable.close();
  }
});

test("an old /browser/<encoded-target>/ request serves no upstream content", async () => {
  let upstreamHits = 0;
  const upstream = createServer((_request, response) => {
    upstreamHits += 1;
    response.end("upstream page");
  });
  await new Promise((resolve) => upstream.listen(0, "127.0.0.1", () => resolve(undefined)));
  const server = await boot();
  try {
    const target = `http://127.0.0.1:${/** @type {any} */ (upstream.address()).port}`;
    const encoded = Buffer.from(target).toString("base64url");
    for (const url of [`/browser/${encoded}/`, `/browser/${encoded}/page?x=1`, "/browser/ws", "/browser/"]) {
      const response = await fetch(`${server.origin}${url}`, { headers: jsonHeaders(server.origin), redirect: "manual" });
      assert.equal(response.status, 404, url);
      assert.doesNotMatch(await response.text(), /upstream page/u);
    }
    assert.equal(upstreamHits, 0);
  } finally {
    await server.close();
    upstream.close();
  }
});

test("the browser socket upgrade checks token, Origin and peer, and hands an admitted socket to the stream", async () => {
  const server = await boot();
  try {
    const url = `ws://127.0.0.1:${server.port}/browser/ws`;
    assert.equal((await openSocket(url, { origin: server.origin })).status, 401);
    assert.equal((await openSocket(url, { authorization: `Bearer ${TOKEN}` })).status, 403);
    assert.equal((await openSocket(url, { authorization: `Bearer ${TOKEN}`, origin: "http://evil.example" })).status, 401);
    assert.equal((await openSocket(url, { authorization: `Bearer ${TOKEN}`, origin: server.origin, "x-forwarded-host": "evil.example" })).status, 403);
    assert.equal((await openSocket(`${url}?token=${TOKEN}`, { origin: server.origin })).status, 403);
    assert.deepEqual(server.stream.calls, []);

    const opened = await openSocket(url, { authorization: `Bearer ${TOKEN}`, origin: server.origin });
    assert.equal(opened.status, 101);
    assert.deepEqual(server.stream.calls, ["attach"]);
    opened.ws?.close();
  } finally {
    await server.close();
  }
});

test("the generic /rpc socket does not serve the browser path and the browser socket does not serve /rpc", async () => {
  const server = await boot();
  try {
    assert.equal((await openSocket(`ws://127.0.0.1:${server.port}/browser/other`, { authorization: `Bearer ${TOKEN}`, origin: server.origin })).status, 401);
    const rpc = await openSocket(`ws://127.0.0.1:${server.port}/rpc`, { authorization: `Bearer ${TOKEN}`, origin: server.origin });
    assert.equal(rpc.status, 101);
    rpc.ws?.close();
    assert.deepEqual(server.stream.calls, []);
  } finally {
    await server.close();
  }
});

test("a socket whose admission stops holding is closed", async () => {
  let valid = true;
  const access = {
    admit: async () => ({ ok: true, kind: "local", origin: "http://127.0.0.1" }),
    recheck: async (/** @type {any} */ admission) => (valid ? admission : { ok: false, reason: "peer-not-allowed" }),
  };
  const server = await boot({ browser: { access, recheckMs: 20 } });
  try {
    const opened = await openSocket(`ws://127.0.0.1:${server.port}/browser/ws`, { authorization: `Bearer ${TOKEN}`, origin: server.origin });
    assert.equal(opened.status, 101);
    const closed = new Promise((resolve) => opened.ws?.on("close", (code) => resolve(code)));
    valid = false;
    assert.equal(await closed, 1008);
  } finally {
    await server.close();
  }
});

test("turning browser.enabled off or the settings unreadable shuts the browser down, and on again re-enables it", async () => {
  const server = await boot({ settings: { browser: { enabled: true } } });
  try {
    const waitFor = async (/** @type {string} */ call, /** @type {number} */ count) => {
      for (let attempt = 0; attempt < 100 && server.stream.calls.filter((entry) => entry === call).length < count; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.equal(server.stream.calls.filter((entry) => entry === call).length, count, server.stream.calls.join());
    };
    await server.host.settings.set("browser", "enabled", false);
    await waitFor("disable", 1);
    await server.host.settings.set("browser", "enabled", true);
    await waitFor("enable", 1);
    writeFileSync(server.settingsPath, "{ broken");
    await server.host.settings.refresh();
    await waitFor("disable", 2);
    writeFileSync(server.settingsPath, JSON.stringify({ browser: { enabled: true } }));
    await server.host.settings.refresh();
    await waitFor("enable", 2);
  } finally {
    await server.close();
  }
  assert.equal(server.stream.calls.at(-1), "shutdown");
});

test("generic /rpc hides browser favorites and peers and refuses to write them", async () => {
  const settings = { scm: { view: "tree" }, browser: { enabled: true, favPages: [{ id: "a", name: "A", url: "https://example.com" }], tailnetPeers: ["phone"] } };
  const server = await boot({ settings });
  const { connectWsHost } = await import("../web/client/host-ws.js");
  const host = await connectWsHost(`ws://127.0.0.1:${server.port}/rpc?token=${TOKEN}`);
  try {
    assert.deepEqual(host.settings.get("browser", "favPages", "none"), "none");
    assert.deepEqual(host.settings.get("browser", "tailnetPeers", "none"), "none");
    assert.equal(host.settings.get("browser", "enabled", false), true);
    assert.equal(host.settings.get("scm", "view", "flat"), "tree");

    await assert.rejects(host.settings.set("browser", "favPages", []), /Browser API/u);
    await assert.rejects(host.settings.set("browser", "tailnetPeers", ["*"]), /Browser API/u);
    const current = readFileSync(server.settingsPath, "utf8");
    const stripped = JSON.stringify({ ...settings, browser: { enabled: true } });
    await assert.rejects(host.fs.write(server.settingsPath, stripped, current), /Browser API/u);
    assert.deepEqual(JSON.parse(readFileSync(server.settingsPath, "utf8")), settings);

    const toggled = JSON.stringify({ ...settings, browser: { ...settings.browser, enabled: false } });
    await host.fs.write(server.settingsPath, toggled, current);
    await host.settings.set("browser", "enabled", true);
    assert.equal(JSON.parse(readFileSync(server.settingsPath, "utf8")).browser.favPages[0].id, "a");
  } finally {
    host.close();
    await server.close();
  }
});
