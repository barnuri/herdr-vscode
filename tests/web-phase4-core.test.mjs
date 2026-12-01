import test from "node:test";
import assert from "node:assert/strict";
import { emptyKeyState, press } from "../shared/web-keys-core.js";
import { connectionState, reconnectDelay, versionChanged } from "../shared/web-connection-core.js";
import { phoneLink, webBaseUrl, webServerItem } from "../shared/web-link-core.js";
import { imageExtension, putArgs } from "../shared/web-terminal-core.js";
import { interruptArgs } from "../shared/running-web-core.js";

test("terminal keys toggle ctrl once and preserve text uploads", () => {
  const toggled = press(emptyKeyState(), "ctrl");
  assert.equal(toggled.state.ctrl, true);
  assert.deepEqual(toggled.send, []);
  const changed = press(toggled.state, "up");
  assert.equal(changed.state.ctrl, false);
  assert.deepEqual(changed.send, [{ type: "keys", keys: ["ctrl+up"] }]);
  assert.deepEqual(press(changed.state, "slash").send, [{ type: "send", text: "/" }]);
  assert.deepEqual(press(changed.state, "interrupt").send, [{ type: "keys", keys: ["ctrl+c"] }]);
});

test("connection state backs off and notices deployed version changes", () => {
  assert.equal(reconnectDelay(1), 1000);
  assert.equal(reconnectDelay(4), 8000);
  assert.deepEqual(connectionState({ state: "connected", attempt: 0 }, "lost"), { state: "lost", attempt: 0, delay: 1000 });
  assert.deepEqual(connectionState({ state: "lost", attempt: 0 }, "retry"), { state: "retrying", attempt: 1, delay: 1000 });
  assert.equal(versionChanged("a", "b"), true);
  assert.equal(versionChanged("a", "a"), false);
});

test("phone links use an override first and otherwise MagicDNS", () => {
  assert.equal(webBaseUrl(" https://web.example.test/ ", {}), "https://web.example.test");
  assert.equal(webBaseUrl("", { Self: { DNSName: "mac.tailnet.ts.net." } }), "http://mac.tailnet.ts.net:3333");
  assert.equal(phoneLink("http://mac.tailnet.ts.net:3333", 3342), "http://mac.tailnet.ts.net:3333/#browser=3342");
});

test("web status, upload formats and interrupt arguments stay explicit", () => {
  assert.equal(webServerItem({ up: false }).tone, "muted");
  assert.equal(webServerItem({ up: true, deployedSha: "a", masterSha: "a" }).tone, "success");
  assert.equal(webServerItem({ up: true, deployedSha: "a", masterSha: "b" }).tone, "warning");
  assert.equal(imageExtension("image/png", "x.bin"), "png");
  assert.equal(imageExtension("text/plain", "x.jpg"), "jpg");
  assert.deepEqual(putArgs("t1", "/tmp/x.png"), ["put", "t1", "/tmp/x.png"]);
  assert.deepEqual(interruptArgs({ terminal: "host/t1" }), ["interrupt", "t1"]);
});
