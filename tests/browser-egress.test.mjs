import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import http from "node:http";
import net from "node:net";
import test from "node:test";
import { assertBrowserIsolation, BrowserEgressError, createBrowserEgressPolicy, createBrowserEgressProxy } from "../web/server/browser-egress.js";

function fakeSocket() {
  const socket = new EventEmitter();
  socket.destroy = () => socket.emit("close");
  socket.write = () => true;
  socket.end = () => socket.emit("close");
  socket.pipe = () => socket;
  return socket;
}

test("policy allows public DNS and pins the checked answer", async () => {
  const calls = [];
  const policy = createBrowserEgressPolicy({ resolve: async (host) => {
    calls.push(host);
    return [{ address: "93.184.216.34", family: 4 }];
  } });
  const target = await policy.checkUrl("https://example.com/a?q=1");
  assert.equal(target.host, "example.com");
  assert.deepEqual(target.addresses, ["93.184.216.34"]);
  assert.deepEqual(calls, ["example.com"]);
  assert.deepEqual(await policy.checkConnect("example.com:443").then((value) => value.addresses), ["93.184.216.34"]);
});

test("policy blocks unsupported URLs, ambiguity, local workbench and metadata targets", async () => {
  const policy = createBrowserEgressPolicy({
    resolve: async () => [{ address: "127.0.0.1" }],
    deniedPorts: [3333],
  });
  for (const target of ["file:///tmp/test", "ftp://example.com/file", "http://user@example.com/"]) {
    assert.throws(() => policy.checkUrl(target), (error) => error instanceof BrowserEgressError && error.code === "bad-target");
  }
  await assert.rejects(policy.checkUrl("http://example.com:3333/"), /port is not allowed/);
  await assert.rejects(policy.checkUrl("http://example.com/"), /blocked addresses/);
  for (const host of ["localhost", "metadata.google.internal", "metadata.azure.internal", "printer.local"]) {
    await assert.rejects(policy.checkUrl(`http://${host}/`), /not a public host/);
  }
  assert.throws(() => policy.checkConnect("bad-target"), /CONNECT target is invalid/);
});

test("policy rejects rebinding and every non-public address form by default", async () => {
  const blocked = [
    "0.0.0.0", "10.1.2.3", "100.64.0.1", "127.0.0.1", "169.254.169.254", "172.16.0.1",
    "192.168.1.1", "224.0.0.1", "::", "::1", "fc00::1", "fe80::1", "ff02::1", "2001:db8::1",
    "::ffff:127.0.0.1",
  ];
  for (const address of blocked) {
    const policy = createBrowserEgressPolicy({ resolve: async () => [{ address: "93.184.216.34" }, { address }] });
    const result = await policy.checkUrl("http://example.com/");
    assert.deepEqual(result.addresses, ["93.184.216.34"], address);
  }
  const rebinding = createBrowserEgressPolicy({ resolve: async () => [{ address: "127.0.0.1" }, { address: "10.0.0.2" }] });
  await assert.rejects(rebinding.checkUrl("http://example.com/"), /blocked addresses/);
});

test("private access requires an admin contract and exact host, port and address pairing", async () => {
  const entry = { host: "intranet.example", port: 8443, addresses: ["10.2.3.4/32"] };
  const cidrPolicy = createBrowserEgressPolicy({ privateAllowlist: [entry], adminAllowlist: true, resolve: async () => [{ address: "10.2.3.4" }] });
  assert.deepEqual((await cidrPolicy.checkConnect("intranet.example:8443")).addresses, ["10.2.3.4"]);

  const policy = createBrowserEgressPolicy({
    adminAllowlist: true,
    privateAllowlist: [{ host: "intranet.example", port: 8443, addresses: ["10.2.3.4"] }],
    resolve: async () => [{ address: "10.2.3.4" }],
    deniedAddresses: ["169.254.169.254", "127.0.0.1"],
  });
  const allowed = await policy.checkUrl("https://intranet.example:8443/");
  assert.deepEqual(allowed.addresses, ["10.2.3.4"]);
  await assert.rejects(policy.checkConnect("intranet.example:443"), /blocked addresses/);
  await assert.rejects(createBrowserEgressPolicy({
    privateAllowlist: [{ host: "intranet.example", port: 8443, addresses: ["10.2.3.4"] }],
    resolve: async () => [{ address: "10.2.3.4" }],
  }).checkUrl("https://intranet.example:8443/"), /blocked addresses/);
});

test("isolation contract fails closed unless it proves a loopback proxy", () => {
  assert.deepEqual(assertBrowserIsolation({ available: true, kind: "loopback-proxy", address: "127.0.0.1", port: 4567 }), {
    proxyUrl: "http://127.0.0.1:4567",
    bypassList: "<-loopback>",
  });
  for (const contract of [null, {}, { available: false }, { available: true, kind: "flags-only", address: "127.0.0.1", port: 4567 }, { available: true, kind: "loopback-proxy", address: "0.0.0.0", port: 4567 }, { available: true, kind: "loopback-proxy", address: "127.0.0.1", port: 70000 }]) {
    assert.throws(() => assertBrowserIsolation(contract), BrowserEgressError);
  }
});

test("proxy forwards HTTP only through the pinned connector and closes denied CONNECT", async (t) => {
  const seen = [];
  const origin = http.createServer((request, response) => {
    seen.push({ url: request.url, host: request.headers.host });
    response.end("ok");
  });
  await new Promise((resolve) => origin.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => origin.close(resolve)));
  const originPort = origin.address().port;
  const policy = createBrowserEgressPolicy({
    adminAllowlist: true,
    privateAllowlist: [{ host: "test.example", port: originPort, addresses: ["127.0.0.1"] }],
    resolve: async () => [{ address: "127.0.0.1" }],
  });
  const proxy = createBrowserEgressProxy({ policy, connect: (address, port) => net.connect({ host: address, port }) });
  const isolation = await proxy.listen();
  t.after(() => proxy.close());

  const response = await new Promise((resolve, reject) => {
    const request = http.get({
      hostname: isolation.address,
      port: isolation.port,
      path: `http://test.example:${originPort}/path?q=1`,
      headers: { host: `test.example:${originPort}` },
    }, resolve);
    request.on("error", reject);
  });
  const body = await new Promise((resolve) => {
    let text = "";
    response.on("data", (chunk) => { text += chunk; });
    response.on("end", () => resolve(text));
  });
  assert.equal(body, "ok");
  assert.deepEqual(seen, [{ url: "/path?q=1", host: `test.example:${originPort}` }]);

  const tunnel = net.connect({ host: isolation.address, port: isolation.port });
  await new Promise((resolve) => tunnel.once("connect", resolve));
  tunnel.write(`CONNECT denied.example:443 HTTP/1.1\r\nHost: denied.example:443\r\n\r\n`);
  const blocked = await new Promise((resolve) => {
    let data = "";
    tunnel.on("data", (chunk) => { data += chunk; if (data.includes("\r\n\r\n")) { resolve(data); } });
  });
  assert.match(blocked, /^HTTP\/1\.1 403/u);
});

test("proxy pins CONNECT to a checked address", async (t) => {
  let connectedAddress;
  const upstream = fakeSocket();
  const policy = {
    checkConnect: async () => ({ host: "public.example", port: 443, addresses: ["93.184.216.34"] }),
    checkUrl: async () => { throw new Error("unused"); },
  };
  const proxy = createBrowserEgressProxy({ policy, connect: (address) => {
    connectedAddress = address;
    queueMicrotask(() => upstream.emit("connect"));
    return upstream;
  } });
  const isolation = await proxy.listen();
  t.after(() => proxy.close());
  const client = net.connect({ host: isolation.address, port: isolation.port });
  await new Promise((resolve) => client.once("connect", resolve));
  client.write("CONNECT public.example:443 HTTP/1.1\r\n\r\n");
  const response = await new Promise((resolve) => {
    client.once("data", (data) => resolve(data.toString()));
  });
  assert.match(response, /200 Connection Established/u);
  assert.equal(connectedAddress, "93.184.216.34");
  client.destroy();
});

test("allowLocal: loopback, localhost and private targets pass, public still passes", async () => {
  const answers = { "localhost": ["::1", "127.0.0.1"], "dev.internal.test": ["10.1.2.3"], "lan.test": ["192.168.1.9"], "web.test": ["172.20.0.5"], "example.com": ["93.184.216.34"], "ula.test": ["fd12::5"] };
  const policy = createBrowserEgressPolicy({ allowLocal: true, deniedPorts: [3333], resolve: async (host) => (answers[host] ?? []).map((address) => ({ address })) });
  assert.deepEqual((await policy.checkUrl("http://localhost:8080/")).addresses, ["::1", "127.0.0.1"]);
  assert.deepEqual((await policy.checkUrl("http://127.0.0.1:5173/")).addresses, ["127.0.0.1"]);
  assert.deepEqual((await policy.checkUrl("http://[::1]:5173/")).addresses, ["::1"]);
  assert.deepEqual((await policy.checkUrl("http://dev.internal.test/")).addresses, ["10.1.2.3"]);
  assert.deepEqual((await policy.checkUrl("http://lan.test/")).addresses, ["192.168.1.9"]);
  assert.deepEqual((await policy.checkUrl("http://web.test/")).addresses, ["172.20.0.5"]);
  assert.deepEqual((await policy.checkUrl("http://ula.test/")).addresses, ["fd12::5"]);
  assert.deepEqual((await policy.checkUrl("https://example.com/")).addresses, ["93.184.216.34"]);
  assert.deepEqual((await policy.checkConnect("localhost:8443")).addresses, ["::1", "127.0.0.1"]);
});

test("allowLocal: workbench port, cloud metadata and non-local ranges stay denied", async () => {
  const answers = { "evil.test": ["169.254.169.254"], "mixed.test": ["127.0.0.1", "169.254.169.254"], "cgnat.test": ["100.64.0.1"], "multicast.test": ["224.0.0.1"], "unspecified.test": ["0.0.0.0"] };
  const policy = createBrowserEgressPolicy({ allowLocal: true, deniedPorts: [3333], resolve: async (host) => (answers[host] ?? ["127.0.0.1"]).map((address) => ({ address })) });
  await assert.rejects(policy.checkUrl("http://127.0.0.1:3333/"), /port is not allowed/);
  await assert.rejects(policy.checkUrl("http://localhost:3333/"), /port is not allowed/);
  await assert.rejects(policy.checkConnect("localhost:3333"), /port is not allowed/);
  for (const url of ["http://169.254.169.254/latest/meta-data/", "http://[fd00:ec2::254]/", "http://[::ffff:169.254.169.254]/", "http://metadata.google.internal/", "http://metadata.azure.internal./", "http://evil.test/", "http://169.254.170.2/", "http://168.63.129.16/", "http://100.100.100.200/"]) {
    await assert.rejects(policy.checkUrl(url), /not a public host|blocked addresses/, url);
  }
  assert.deepEqual((await policy.checkUrl("http://mixed.test/")).addresses, ["127.0.0.1"]);
  for (const host of ["cgnat.test", "multicast.test", "unspecified.test"]) {
    await assert.rejects(policy.checkUrl(`http://${host}/`), /blocked addresses/, host);
  }
});

test("allowLocal: an admin allowlist cannot reach cloud metadata", async () => {
  const policy = createBrowserEgressPolicy({
    allowLocal: true,
    adminAllowlist: true,
    privateAllowlist: [{ host: "meta.test", port: 80, addresses: ["169.254.169.254"] }],
    resolve: async () => [{ address: "169.254.169.254" }],
  });
  await assert.rejects(policy.checkUrl("http://meta.test/"), /blocked addresses/);
});

test("strict default: loopback, localhost, private and metadata stay denied, public passes", async () => {
  const policy = createBrowserEgressPolicy({ resolve: async (host) => [{ address: host === "example.com" ? "93.184.216.34" : "127.0.0.1" }] });
  await assert.rejects(policy.checkUrl("http://localhost:8080/"), /not a public host/);
  await assert.rejects(policy.checkUrl("http://127.0.0.1:8080/"), /blocked addresses/);
  await assert.rejects(policy.checkUrl("http://169.254.169.254/"), /blocked addresses/);
  await assert.rejects(policy.checkUrl("http://metadata.google.internal/"), /not a public host/);
  assert.deepEqual((await policy.checkUrl("http://example.com/")).addresses, ["93.184.216.34"]);
});

test("the proxy denies its own port after listen", async (t) => {
  const policy = createBrowserEgressPolicy({ allowLocal: true });
  const proxy = createBrowserEgressProxy({ policy });
  t.after(() => proxy.close());
  const bound = await proxy.listen();
  await assert.rejects(policy.checkUrl(`http://127.0.0.1:${bound.port}/`), /port is not allowed/);
  await assert.rejects(policy.checkUrl(`http://localhost:${bound.port}/`), /port is not allowed/);
});

test("the proxy tunnels to a local server in allowLocal mode and blocks the workbench port", async (t) => {
  const origin = http.createServer((request, response) => response.end("local-ok"));
  await new Promise((resolve) => origin.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => origin.close(resolve)));
  const originPort = origin.address().port;
  const policy = createBrowserEgressPolicy({ allowLocal: true, deniedPorts: [1] });
  const proxy = createBrowserEgressProxy({ policy });
  t.after(() => proxy.close());
  const bound = await proxy.listen();
  const body = await new Promise((resolve, reject) => {
    http.get({ hostname: bound.address, port: bound.port, path: `http://localhost:${originPort}/x`, headers: { host: `localhost:${originPort}` } }, (response) => {
      let text = "";
      response.on("data", (chunk) => { text += chunk; });
      response.on("end", () => resolve(`${response.statusCode} ${text}`));
    }).on("error", reject);
  });
  assert.equal(body, "200 local-ok");
  const denied = await new Promise((resolve, reject) => {
    http.get({ hostname: bound.address, port: bound.port, path: "http://127.0.0.1:1/x", headers: { host: "127.0.0.1:1" } }, (response) => {
      response.resume();
      resolve(response.statusCode);
    }).on("error", reject);
  });
  assert.equal(denied, 403);
});
