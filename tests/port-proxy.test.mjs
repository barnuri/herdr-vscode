import assert from "node:assert/strict";
import { test } from "node:test";
import { parseLoopbackTarget, rewriteLocation, rewriteSetCookie, stripHopByHop } from "../web/server/port-proxy.mjs";

test("proxy targets allow only loopback hosts and valid ports", () => {
  assert.deepEqual(parseLoopbackTarget(5173), { host: "127.0.0.1", port: 5173 });
  assert.deepEqual(parseLoopbackTarget({ host: "localhost", port: "3000" }), { host: "127.0.0.1", port: 3000 });
  assert.deepEqual(parseLoopbackTarget({ host: "::1", port: 8080 }), { host: "::1", port: 8080 });
  assert.throws(() => parseLoopbackTarget({ host: "0.0.0.0", port: 3000 }), /loopback/u);
  assert.throws(() => parseLoopbackTarget({ host: "example.com", port: 3000 }), /loopback/u);
  assert.throws(() => parseLoopbackTarget(0), /between/u);
  assert.throws(() => parseLoopbackTarget(65_536), /between/u);
});

test("proxy rewrites same-target locations and strips hop-by-hop and cookie domain metadata", () => {
  assert.equal(rewriteLocation("/next?q=1", new URL("http://127.0.0.1:3000/start"), "http://phone:3340"), "http://phone:3340/next?q=1");
  assert.equal(rewriteLocation("http://example.com/away", new URL("http://127.0.0.1:3000/start"), "http://phone:3340"), "http://example.com/away");
  assert.deepEqual(stripHopByHop({ host: "target", connection: "upgrade", upgrade: "websocket", "x-test": "ok" }), { host: "target", "x-test": "ok" });
  assert.deepEqual(rewriteSetCookie(["session=x; Domain=localhost; Path=/; HttpOnly"]), ["session=x; Path=/; HttpOnly"]);
});
