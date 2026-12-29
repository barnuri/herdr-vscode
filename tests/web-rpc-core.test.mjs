import assert from "node:assert/strict";
import test from "node:test";
import {
  CANCEL_METHOD,
  INVALID_REQUEST,
  METHOD_NOT_FOUND,
  PARSE_ERROR,
  TOKEN_COOKIE,
  isAllowedOrigin,
  isLoopback,
  parseCookies,
  parseRequest,
  requestToken,
  resolveBindHost,
  rpcTimeoutMs,
  sameToken,
  staticFile,
  tokenCookie,
} from "../shared/web-rpc-core.js";

test("resolveBindHost: loopback by default, other addresses only with allowRemote", () => {
  assert.equal(resolveBindHost(), "127.0.0.1");
  assert.equal(resolveBindHost({ host: "::1" }), "::1");
  assert.throws(() => resolveBindHost({ host: "0.0.0.0" }), /--allow-remote/);
  assert.equal(resolveBindHost({ host: "0.0.0.0", allowRemote: true }), "0.0.0.0");
  assert.ok(isLoopback("[::1]"));
  assert.ok(!isLoopback("192.168.1.2"));
});

test("requestToken: query first, then Bearer, then cookie", () => {
  assert.deepEqual(requestToken({ url: "/?token=abc", cookie: `${TOKEN_COOKIE}=zzz` }), { token: "abc", fromQuery: true });
  assert.deepEqual(requestToken({ url: "/", authorization: "Bearer xyz" }), { token: "xyz", fromQuery: false });
  assert.deepEqual(requestToken({ url: "/x.js", cookie: `a=1; ${TOKEN_COOKIE}=c%2Fd` }), { token: "c/d", fromQuery: false });
  assert.deepEqual(requestToken({ url: "/" }), { token: null, fromQuery: false });
});

test("parseCookies and tokenCookie round-trip", () => {
  const header = tokenCookie("a b").split(";")[0];
  assert.equal(parseCookies(header)[TOKEN_COOKIE], "a b");
  assert.match(tokenCookie("t"), /HttpOnly; SameSite=Strict; Path=\//);
  assert.deepEqual(parseCookies(null), {});
});

test("parseCookies: a malformed percent escape in the Cookie header does not throw", () => {
  // The server parses the request's Cookie header on every call; a throw there rejects the async
  // handler (an unhandled rejection that stops the process). Keep the raw value instead.
  assert.deepEqual(parseCookies(`${TOKEN_COOKIE}=%`), { [TOKEN_COOKIE]: "%" });
  assert.deepEqual(parseCookies("a=1; b=%zz; c=%2F"), { a: "1", b: "%zz", c: "/" });
  assert.deepEqual(requestToken({ url: "/", cookie: `${TOKEN_COOKIE}=%` }), { token: "%", fromQuery: false });
});

test("sameToken", () => {
  assert.ok(sameToken("abc", "abc"));
  assert.ok(!sameToken("abc", "abd"));
  assert.ok(!sameToken("abc", "ab"));
  assert.ok(!sameToken("", ""));
});

test("isAllowedOrigin: absent is allowed, otherwise it must name the Host header", () => {
  assert.ok(isAllowedOrigin(undefined, "127.0.0.1:7878"));
  assert.ok(isAllowedOrigin("http://127.0.0.1:7878", "127.0.0.1:7878"));
  assert.ok(!isAllowedOrigin("http://evil.example", "127.0.0.1:7878"));
  assert.ok(!isAllowedOrigin("http://127.0.0.1:9999", "127.0.0.1:7878"));
  assert.ok(!isAllowedOrigin("null", "127.0.0.1:7878"));
  assert.ok(!isAllowedOrigin("http://127.0.0.1:7878", undefined));
  assert.ok(!isAllowedOrigin(undefined, "127.0.0.1:7878", { required: true }));
  assert.ok(!isAllowedOrigin("", "127.0.0.1:7878", { required: true }));
  assert.ok(!isAllowedOrigin("http://evil.example", "127.0.0.1:7878", { required: true }));
  assert.ok(isAllowedOrigin("http://127.0.0.1:7878", "127.0.0.1:7878", { required: true }));
});

test("staticFile maps to web/client and shared, and refuses traversal and dotfiles", () => {
  assert.deepEqual(staticFile("/"), { file: "web/client/index.html", type: "text/html; charset=utf-8" });
  assert.deepEqual(staticFile("/host-ws.js?v=1"), { file: "web/client/host-ws.js", type: "text/javascript; charset=utf-8" });
  assert.deepEqual(staticFile("/shared/host.js"), { file: "shared/host.js", type: "text/javascript; charset=utf-8" });
  assert.deepEqual(staticFile("/mods/herdr-vscode-icons/icons.json"), { file: "mods/herdr-vscode-icons/icons.json", type: "application/json; charset=utf-8" });
  assert.deepEqual(staticFile("/mods/herdr-vscode-icons/icons/f_typescript.svg"), { file: "mods/herdr-vscode-icons/icons/f_typescript.svg", type: "image/svg+xml" });
  assert.equal(staticFile("/mods/herdr-vscode-icons/icons/../main.js"), null);
  assert.equal(staticFile("/mods/herdr-vscode-icons/main.js"), null);
  assert.equal(staticFile("/../package.json"), null);
  assert.equal(staticFile("/shared/%2e%2e/package.json"), null);
  assert.equal(staticFile("/.git/config"), null);
  assert.equal(staticFile("/a%5c..%5cb.js"), null);
  assert.equal(staticFile("/shared/"), null);
  assert.equal(staticFile("/server.sh"), null);
  assert.equal(staticFile("/%E0%A4%A"), null);
});

test("parseRequest validates JSON-RPC requests against the method list", () => {
  assert.equal(parseRequest("{").error?.error.code, PARSE_ERROR);
  assert.equal(parseRequest(JSON.stringify({ jsonrpc: "2.0", method: "exec" })).error?.error.code, INVALID_REQUEST);
  assert.equal(parseRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "exec", params: {} })).error?.error.code, INVALID_REQUEST);
  assert.equal(parseRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "constructor" })).error?.error.code, METHOD_NOT_FOUND);
  assert.deepEqual(parseRequest(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "fs.read", params: ["/x"] })).request, { jsonrpc: "2.0", id: 2, method: "fs.read", params: ["/x"] });
  assert.equal(parseRequest(JSON.stringify({ jsonrpc: "2.0", id: 3, method: CANCEL_METHOD, params: [2] })).request?.method, CANCEL_METHOD);
});

test("rpcTimeoutMs: exec waits its own timeout plus slack, capped; other calls keep 15 s", () => {
  assert.equal(rpcTimeoutMs("exec", ["find", ["/x"], {}]), 15000);
  assert.equal(rpcTimeoutMs("exec", ["find", ["/x"]]), 15000);
  assert.equal(rpcTimeoutMs("exec", ["find", ["/x"], { timeout: 300000 }]), 305000);
  assert.equal(rpcTimeoutMs("exec", ["find", ["/x"], { timeout: 10 * 60 * 1000 * 4 }]), 10 * 60 * 1000 + 5000);
  assert.equal(rpcTimeoutMs("fs.read", ["/x", { timeout: 300000 }]), 15000);
  assert.equal(rpcTimeoutMs("fs.read", ["/x"]), 15000);
});
