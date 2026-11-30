// Starts the web server on a free port and drives it over HTTP and the WebSocket client proxy.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { connectWsHost } from "../web/client/host-ws.js";
import { TOKEN_COOKIE } from "../shared/web-rpc-core.js";
import { startServer } from "../web/server/server.js";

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

test("HTTP without the token gets 401", async () => {
  const response = await fetch(`${server.origin}/`);
  assert.equal(response.status, 401);
  const wrong = await fetch(`${server.origin}/`, { headers: { cookie: `${TOKEN_COOKIE}=nope` } });
  assert.equal(wrong.status, 401);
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

    assert.equal(await host.fs.read(path.join(repo, "new.txt")), "hello\n");
    assert.equal(await host.fs.read(path.join(repo, "absent.txt")), null);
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
