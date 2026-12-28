// Starts the web server on a free port and drives it over HTTP and the WebSocket client proxy.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { tmpdir } from "node:os";
import { WebSocket as WsClient, WebSocketServer } from "ws";
import path from "node:path";
import { after, before, test } from "node:test";
import { connectWsHost } from "../web/client/host-ws.js";
import { TOKEN_COOKIE } from "../shared/web-rpc-core.js";
import { startServer } from "../web/server/server.js";

// The browser client code uses the global WebSocket; Node v20 has none, so stand in with the `ws` client.
globalThis.WebSocket = WsClient;

const work = mkdtempSync(path.join(tmpdir(), "herdr-vscode-web-"));
const repo = path.join(work, "repo");
/** @type {Awaited<ReturnType<typeof startServer>>} */
let server;

before(async () => {
  execFileSync("git", ["init", "-q", repo]);
  writeFileSync(path.join(repo, "new.txt"), "hello\n");
  server = await startServer({ port: 0, settingsPath: path.join(work, "settings.json") });
});

after(() => server.close());

test("refuses a non-loopback bind without --allow-remote", async () => {
  await assert.rejects(startServer({ port: 0, host: "0.0.0.0" }), /--allow-remote/);
});

test("no-token startup omits token data", async () => {
  const unauthed = await startServer({ port: 0, noToken: true, settingsPath: path.join(work, "no-token-settings.json") });
  try {
    assert.equal(unauthed.token, "");
    assert.equal(unauthed.url, `${unauthed.origin}/`);
  } finally {
    await unauthed.close();
  }
});

test("HTTP without the token gets 401", async () => {
  const response = await fetch(`${server.origin}/`);
  assert.equal(response.status, 401);
  const wrong = await fetch(`${server.origin}/`, { headers: { cookie: `${TOKEN_COOKIE}=nope` } });
  assert.equal(wrong.status, 401);
});

test("a malformed Cookie header gets 401 without crashing the server", async () => {
  const response = await fetch(`${server.origin}/`, { headers: { cookie: "x=%E0%A4%A" } });
  assert.equal(response.status, 401);
  // A percent-escape bug used to throw out of the async handler; the next valid request proves the process lived.
  const alive = await fetch(`${server.origin}/`, { headers: { authorization: `Bearer ${server.token}` } });
  assert.equal(alive.status, 200);
});

test("the token in the URL sets the cookie and redirects; the cookie then serves files", async () => {
  const first = await fetch(server.url, { redirect: "manual" });
  assert.equal(first.status, 303);
  assert.equal(first.headers.get("location"), "/");
  const cookie = String(first.headers.get("set-cookie")).split(";")[0];
  const page = await fetch(`${server.origin}/`, { headers: { cookie } });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /host-ws\.js/);
  const shared = await fetch(`${server.origin}/shared/host.js`, { headers: { cookie } });
  assert.equal(shared.status, 200);
  assert.equal((await fetch(`${server.origin}/../package.json`, { headers: { cookie } })).status, 404);
});

test("a cross-site Origin gets 401 even with the token", async () => {
  const response = await fetch(`${server.origin}/`, { headers: { authorization: `Bearer ${server.token}`, origin: "http://evil.example" } });
  assert.equal(response.status, 401);
});

test("a token-free server refuses RPC without Origin or with a wrong Origin (403) and serves the right one", async () => {
  const open = (/** @type {string | undefined} */ origin) =>
    new Promise((resolve) => {
      const socket = new WsClient(`ws://127.0.0.1:${unauthed.port}/rpc`, { headers: origin ? { origin } : {} });
      socket.on("unexpected-response", (_request, response) => resolve(response.statusCode));
      socket.on("open", () => {
        socket.close();
        resolve(101);
      });
      socket.on("error", () => {});
    });
  const unauthed = await startServer({ port: 0, noToken: true, settingsPath: path.join(work, "origin-settings.json") });
  try {
    assert.equal(await open(undefined), 403);
    assert.equal(await open("http://evil.example"), 403);
    assert.equal(await open(unauthed.origin), 101);
  } finally {
    await unauthed.close();
  }
});

test("the WebSocket refuses a client without the token", async () => {
  await assert.rejects(connectWsHost(`ws://127.0.0.1:${server.port}/rpc`), /connection/);
});

test("a client lists git status, reads and writes files, and sets settings over the socket", async () => {
  const host = await connectWsHost(`ws://127.0.0.1:${server.port}/rpc?token=${encodeURIComponent(server.token)}`);
  try {
    const status = await host.exec("git", ["status", "--porcelain"], { cwd: repo });
    assert.equal(status.code, 0);
    assert.equal(status.stdout, "?? new.txt\n");

    const failed = await host.exec("git", ["no-such-command"], { cwd: repo });
    assert.notEqual(failed.code, 0);
    await assert.rejects(host.exec("no-such-program-xyz"), /ENOENT/);
    // A deleted root (the active folder removed on disk) names the folder, not "spawn git ENOENT".
    await assert.rejects(host.exec("git", ["status"], { cwd: path.join(repo, "deleted-root") }), /folder not found: .*deleted-root/);

    assert.equal(await host.fs.read(path.join(repo, "new.txt")), "hello\n");
    assert.equal(await host.fs.read(path.join(repo, "absent.txt")), null);
    assert.equal(Buffer.from(await host.fs.read(path.join(repo, "new.txt"), { encoding: "base64" }), "base64").toString(), "hello\n");
    await host.fs.write(path.join(repo, "new.txt"), "bye\n", "hello\n");
    await assert.rejects(host.fs.write(path.join(repo, "new.txt"), "x", "hello\n"), /changed on disk/);
    assert.deepEqual((await host.fs.list(repo)).map((entry) => entry.name), [".git", "new.txt"]);

    await host.settings.set("scm", "view", "tree");
    assert.equal(host.settings.get("scm", "view", "flat"), "tree");
    assert.deepEqual(JSON.parse(readFileSync(path.join(work, "settings.json"), "utf8")), { scm: { view: "tree" } });

    assert.ok(host.can("exec"));
    assert.ok(!host.can("pickFolder"));
    await assert.rejects(host.call("constructor"), /unknown method/);
  } finally {
    host.close();
  }
});

test("port mappings forward loopback HTTP and close with their client", async () => {
  const target = createHttpServer((_request, response) => {
    response.writeHead(200, { "x-target": "yes" }).end("mapped target");
  });
  await new Promise((resolve) => target.listen(0, "127.0.0.1", resolve));
  const targetPort = /** @type {import("node:net").AddressInfo} */ (target.address()).port;
  const host = await connectWsHost(`ws://127.0.0.1:${server.port}/rpc?token=${encodeURIComponent(server.token)}`);
  try {
    const mapping = await host.proxy.open(targetPort);
    assert.match(mapping.url, /^http:\/\/127\.0\.0\.1:334\d$/u);
    assert.equal(mapping.target, targetPort);
    const response = await fetch(mapping.url);
    assert.equal(await response.text(), "mapped target");
    assert.equal(response.headers.get("x-target"), "yes");
    await assert.rejects(host.proxy.open(server.port), /not allowed/u);
    host.close();
    await new Promise((resolve) => setTimeout(resolve, 50));
    await assert.rejects(fetch(mapping.url), /fetch failed/u);
  } finally {
    host.close();
    await new Promise((resolve) => target.close(resolve));
  }
});

test("port mappings pipe WebSocket upgrades to the loopback target", async () => {
  const target = createHttpServer();
  const sockets = new WebSocketServer({ server: target });
  sockets.on("connection", (socket) => socket.send("proxied socket"));
  await new Promise((resolve) => target.listen(0, "127.0.0.1", resolve));
  const targetPort = /** @type {import("node:net").AddressInfo} */ (target.address()).port;
  const host = await connectWsHost(`ws://127.0.0.1:${server.port}/rpc?token=${encodeURIComponent(server.token)}`);
  try {
    const mapping = await host.proxy.open(targetPort);
    const message = await new Promise((resolve, reject) => {
      const socket = new WebSocket(mapping.url.replace("http:", "ws:"));
      socket.addEventListener("message", (event) => {
        socket.close();
        resolve(String(event.data));
      });
      socket.addEventListener("error", reject);
    });
    assert.equal(message, "proxied socket");
  } finally {
    host.close();
    sockets.close();
    await new Promise((resolve) => target.close(resolve));
  }
});

test("a cross-origin WebSocket from a mapped origin cannot open the RPC endpoint", async () => {
  await assert.rejects(new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${server.port}/rpc?token=${encodeURIComponent(server.token)}`, { headers: { origin: "http://127.0.0.1:3340" } });
    socket.addEventListener("open", () => resolve(socket));
    socket.addEventListener("error", () => reject(new Error("WebSocket origin rejected")));
  }), /origin rejected/u);
});

test("fs.write passes its options (on) through the socket, so a remote write does not land locally", async () => {
  const url = `ws://127.0.0.1:${server.port}/rpc?token=${encodeURIComponent(server.token)}`;
  const host = await connectWsHost(url);
  const file = path.join(repo, "remote-target.txt");
  writeFileSync(file, "local\n");
  try {
    // The machine name is fake: a dropped `on` would write the local file, a passed one asks hc and fails.
    await assert.rejects(host.fs.write(file, "remote\n", "local\n", { on: "no-such-machine-k60b" }));
    assert.equal(readFileSync(file, "utf8"), "local\n");
  } finally {
    host.close();
  }
});

test("shared values reach other clients, and a folder watch reports a change", async () => {
  const url = `ws://127.0.0.1:${server.port}/rpc?token=${encodeURIComponent(server.token)}`;
  const [first, second] = await Promise.all([connectWsHost(url), connectWsHost(url)]);
  try {
    const seen = new Promise((resolve) => second.shared.on("badge", (value) => resolve(value)));
    first.shared.set("badge", 3);
    assert.equal(await seen, 3);

    const watch = first.fs.watch(repo);
    await new Promise((resolve) => setTimeout(resolve, 100));
    writeFileSync(path.join(repo, "watched.txt"), "x");
    const changed = await watch;
    assert.ok(changed.some((file) => file.endsWith("watched.txt")), String(changed));

    const cancelled = first.fs.watch(repo);
    cancelled.cancel();
    assert.deepEqual(await cancelled, []);
  } finally {
    first.close();
    second.close();
  }
});

test("the web host shares the home folder the Projects, Pending and Updates views read", async () => {
  const { createNodeHost } = await import("../web/server/host-node.js");
  const { homedir } = await import("node:os");
  const host = createNodeHost({ settingsPath: "/nonexistent/settings.json", hc: "/nonexistent-hc" });
  assert.equal(host.sharedSnapshot()["herdr-vscode.home"], homedir());
});

/** A fake pty: echoes input as output and records resizes and kills. */
function fakePty() {
  /** @type {Array<{ args: string[], options: any, term: any }>} */
  const spawned = [];
  const spawn = (/** @type {string} */ _file, /** @type {string[]} */ args, /** @type {any} */ options) => {
    const term = {
      emit: /** @type {(data: Buffer) => void} */ (() => {}),
      resizes: /** @type {number[][]} */ ([]),
      killed: false,
      onData: (/** @type {(data: Buffer) => void} */ listener) => {
        term.emit = listener;
      },
      onExit: () => {},
      write: (/** @type {Buffer} */ data) => term.emit(Buffer.concat([Buffer.from("echo:"), data])),
      resize: (/** @type {number} */ cols, /** @type {number} */ rows) => term.resizes.push([cols, rows]),
      kill: () => {
        term.killed = true;
      },
      pause: () => {},
      resume: () => {},
    };
    spawned.push({ args, options, term });
    return term;
  };
  return { spawn, spawned };
}

/** @param {string} url @param {Record<string, string>} headers */
const openTerminalSocket = (url, headers) =>
  new Promise((resolve) => {
    const socket = new WsClient(url, { headers });
    socket.on("unexpected-response", (_request, response) => resolve(response.statusCode));
    socket.on("open", () => resolve(socket));
    socket.on("error", () => {});
  });

test("/term/ws refuses a missing Origin (403), a bad token (401) and a bad address (400)", async () => {
  const unauthed = await startServer({ port: 0, noToken: true, settingsPath: path.join(work, "term-open-settings.json"), terminal: { spawn: fakePty().spawn } });
  const guarded = await startServer({ port: 0, token: "good-token", settingsPath: path.join(work, "term-token-settings.json"), terminal: { spawn: fakePty().spawn } });
  try {
    const open = `ws://127.0.0.1:${unauthed.port}/term/ws?address=t1&cols=80&rows=24`;
    assert.equal(await openTerminalSocket(open, {}), 403);
    assert.equal(await openTerminalSocket(open, { origin: "http://evil.example" }), 403);
    assert.equal(await openTerminalSocket(`ws://127.0.0.1:${unauthed.port}/term/ws?address=--all`, { origin: unauthed.origin }), 400);
    assert.equal(await openTerminalSocket(`ws://127.0.0.1:${unauthed.port}/term/ws`, { origin: unauthed.origin }), 400);
    assert.equal(await openTerminalSocket(`ws://127.0.0.1:${guarded.port}/term/ws?address=t1&token=wrong`, { origin: guarded.origin }), 401);
    assert.equal(await openTerminalSocket(`ws://127.0.0.1:${guarded.port}/term/ws?address=t1`, { origin: guarded.origin }), 401);
    assert.equal(await openTerminalSocket(`ws://127.0.0.1:${guarded.port}/term/ws?address=--all&token=good-token`, { origin: guarded.origin }), 400);
  } finally {
    await unauthed.close();
    await guarded.close();
  }
});

test("/term/ws attaches the address, echoes input, resizes, kills the viewer on close and on server close", async () => {
  const fake = fakePty();
  const unauthed = await startServer({ port: 0, noToken: true, settingsPath: path.join(work, "term-echo-settings.json"), terminal: { spawn: fake.spawn } });
  try {
    const socket = /** @type {import("ws").WebSocket} */ (await openTerminalSocket(`ws://127.0.0.1:${unauthed.port}/term/ws?address=t7&cols=100&rows=30`, { origin: unauthed.origin }));
    assert.equal(typeof socket, "object");
    const received = new Promise((resolve) => socket.once("message", (data) => resolve(String(data))));
    socket.send(Buffer.from("echo hi\r"));
    assert.equal(await received, "echo:echo hi\r");
    assert.equal(fake.spawned.length, 1);
    assert.deepEqual(fake.spawned[0].args.slice(-1), ["t7"]);
    assert.equal(fake.spawned[0].options.cols, 100);
    assert.equal(fake.spawned[0].options.rows, 30);
    socket.send(JSON.stringify({ type: "resize", cols: 120, rows: 40 }));
    for (let wait = 0; wait < 50 && fake.spawned[0].term.resizes.length === 0; wait += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.deepEqual(fake.spawned[0].term.resizes, [[120, 40]]);
    const closed = new Promise((resolve) => socket.once("close", resolve));
    await unauthed.close();
    await closed;
    assert.equal(fake.spawned[0].term.killed, true);
  } finally {
    await unauthed.close().catch(() => {});
  }
});

test("malformed WebSocket JSON messages are ignored and the host stays alive", async () => {
  const WebSocketServer = (await import("ws")).WebSocketServer;
  const wss = new WebSocketServer({ port: 0 });
  await new Promise((resolve) => wss.once("listening", resolve));
  const port = /** @type {import("net").AddressInfo} */ (wss.address()).port;
  let serverSocket;
  wss.on("connection", (socket) => {
    serverSocket = socket;
    socket.send(JSON.stringify({ method: "hello", params: { version: "1", capabilities: [], settings: {}, terminals: [], app: {}, shared: {} } }));
  });
  try {
    const host = await connectWsHost(`ws://127.0.0.1:${port}/rpc`);
    if (serverSocket) serverSocket.send("not valid json{{{");
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.ok(host);
    host.close();
  } finally {
    wss.close();
  }
});
