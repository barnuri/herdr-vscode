// Browser view session: frames and epochs, coordinates, touch and mouse de-duplication, text input,
// favorites, reconnect and disposal. No DOM: the socket, timers and renderer are fakes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeFrame } from "../shared/browser-stream-core.js";
import {
  classifyKey,
  containedRect,
  createBrowserSession,
  createFavoritesStore,
  createFrameTracker,
  createTextInput,
  createTouchGesture,
  mapPointer,
  normalizeAddress,
  raiseKeyboard,
  wheelDelta,
} from "../web/client/views/browser-session.js";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
const frame = (tabId, epoch, seq, width = 800, height = 600) => encodeFrame({ v: 1, tabId, epoch, seq, width, height }, JPEG);

class FakeSocket {
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.sent = [];
    this.closed = null;
  }
  send(text) {
    this.sent.push(JSON.parse(text));
  }
  close(code, reason) {
    this.closed = { code, reason };
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  reply(id, result) {
    this.onmessage?.({ data: JSON.stringify({ v: 1, id, ok: true, ...(result === undefined ? {} : { result }) }) });
  }
  fail(id, code, message = "no") {
    this.onmessage?.({ data: JSON.stringify({ v: 1, id, ok: false, error: { code, message } }) });
  }
  event(ev, data) {
    this.onmessage?.({ data: JSON.stringify({ v: 1, ev, ...data }) });
  }
  frame(bytes) {
    this.onmessage?.({ data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });
  }
  drop(code = 1006, reason = "") {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }
  ops(op) {
    return this.sent.filter((message) => message.op === op);
  }
}

function harness({ decodeDelay = false } = {}) {
  const sockets = [];
  const timers = new Map();
  let nextTimer = 1;
  const drawn = [];
  const closed = [];
  const waiters = [];
  const renderer = {
    decode: (jpeg, header) => {
      const image = { header, close: () => closed.push(header.seq) };
      if (!decodeDelay) {
        return Promise.resolve(image);
      }
      return new Promise((resolve) => waiters.push(() => resolve(image)));
    },
    draw: (image, header) => drawn.push(header.seq),
    clear: () => drawn.push("clear"),
  };
  const changes = [];
  const session = createBrowserSession({
    url: "ws://test/browser/ws",
    createSocket: (url) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket;
    },
    renderer,
    setTimer: (fn, ms) => {
      const id = nextTimer++;
      timers.set(id, { fn, ms });
      return id;
    },
    clearTimer: (id) => timers.delete(id),
    onChange: (snapshot) => changes.push(snapshot),
  });
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  const fire = (ms) => {
    for (const [id, timer] of Array.from(timers)) {
      if (timer.ms === ms) {
        timers.delete(id);
        timer.fn();
      }
    }
  };
  return { session, sockets, timers, drawn, closed, waiters, changes, tick, fire, socket: () => sockets.at(-1) };
}

/** Connect, open the first tab and show one frame so input is valid. */
async function ready(h, { tabId = "t1", epoch = 1, width = 800, height = 600 } = {}) {
  h.session.setViewport(width, height);
  h.session.start();
  const socket = h.socket();
  socket.open();
  const open = socket.ops("tab.open")[0];
  socket.reply(open.id, { tabId });
  await h.tick();
  socket.event("tab.state", { tabId, url: "https://example.com/", title: "Example", loading: false, canGoBack: false, canGoForward: false });
  socket.frame(frame(tabId, epoch, 1, width, height));
  await h.tick();
  return socket;
}

// ---- frame epochs ----------------------------------------------------------------------------

test("frame tracker drops frames of another tab, older epochs and older sequences", () => {
  const tracker = createFrameTracker();
  tracker.setActive("a");
  assert.equal(tracker.accepts({ tabId: "b", epoch: 1, seq: 1 }), false);
  assert.equal(tracker.accepts({ tabId: "a", epoch: 2, seq: 5 }), true);
  tracker.show({ tabId: "a", epoch: 2, seq: 5, width: 100, height: 50 });
  assert.equal(tracker.accepts({ tabId: "a", epoch: 2, seq: 5 }), false);
  assert.equal(tracker.accepts({ tabId: "a", epoch: 2, seq: 4 }), false);
  assert.equal(tracker.accepts({ tabId: "a", epoch: 1, seq: 99 }), false);
  assert.equal(tracker.accepts({ tabId: "a", epoch: 2, seq: 6 }), true);
  assert.equal(tracker.accepts({ tabId: "a", epoch: 3, seq: 1 }), true);
});

test("input epoch is the shown frame's epoch until a resize invalidates it", () => {
  const tracker = createFrameTracker();
  tracker.setActive("a");
  assert.equal(tracker.inputEpoch(), null);
  tracker.show({ tabId: "a", epoch: 4, seq: 1, width: 100, height: 50 });
  assert.equal(tracker.inputEpoch(), 4);
  tracker.invalidate();
  assert.equal(tracker.inputEpoch(), null);
  assert.equal(tracker.accepts({ tabId: "a", epoch: 4, seq: 2 }), false, "a frame of the old epoch cannot revive input");
  assert.equal(tracker.accepts({ tabId: "a", epoch: 5, seq: 1 }), true);
  tracker.show({ tabId: "a", epoch: 5, seq: 1, width: 80, height: 40 });
  assert.equal(tracker.inputEpoch(), 5);
});

test("switching tab clears the shown frame", () => {
  const tracker = createFrameTracker();
  tracker.setActive("a");
  tracker.show({ tabId: "a", epoch: 4, seq: 1, width: 100, height: 50 });
  tracker.setActive("b");
  assert.equal(tracker.inputEpoch(), null);
  assert.equal(tracker.frameSize(), null);
});

test("session acks a shown frame, a stale frame and a frame of another tab, and draws only the shown one", async () => {
  const h = harness();
  const socket = await ready(h);
  assert.ok(h.drawn.includes(1));
  const acks = () => socket.ops("frame.ack").map((message) => message.args);
  assert.deepEqual(acks(), [{ tabId: "t1", epoch: 1, seq: 1 }]);
  assert.equal(socket.ops("frame.ack")[0].tabId, undefined, "ack carries no top-level tabId");

  socket.frame(frame("t1", 1, 1));
  socket.frame(frame("other", 1, 1));
  await h.tick();
  assert.equal(acks().length, 3, "stale and foreign frames are acknowledged so the server frees the slot");
  assert.equal(h.drawn.filter((entry) => entry === 1).length, 1, "the duplicate was not drawn again");

  socket.frame(frame("t1", 1, 2));
  await h.tick();
  assert.equal(h.drawn.at(-1), 2);
  assert.equal(h.closed.length, 2, "every decoded image was closed");
});

test("ack is sent after the frame is drawn, not before", async () => {
  const h = harness({ decodeDelay: true });
  h.session.setViewport(800, 600);
  h.session.start();
  const socket = h.socket();
  socket.open();
  socket.reply(socket.ops("tab.open")[0].id, { tabId: "t1" });
  await h.tick();
  socket.frame(frame("t1", 1, 1));
  await h.tick();
  assert.equal(socket.ops("frame.ack").length, 0);
  h.waiters.shift()();
  await h.tick();
  assert.deepEqual(h.drawn.filter((entry) => entry === 1), [1]);
  assert.equal(socket.ops("frame.ack").length, 1);
});

test("a frame that arrives while decoding replaces an older waiting frame", async () => {
  const h = harness({ decodeDelay: true });
  h.session.setViewport(800, 600);
  h.session.start();
  const socket = h.socket();
  socket.open();
  socket.reply(socket.ops("tab.open")[0].id, { tabId: "t1" });
  await h.tick();
  socket.frame(frame("t1", 1, 1));
  await h.tick();
  socket.frame(frame("t1", 1, 2));
  socket.frame(frame("t1", 1, 3));
  h.waiters.shift()();
  await h.tick();
  h.waiters.shift()();
  await h.tick();
  assert.deepEqual(h.drawn.filter((entry) => typeof entry === "number"), [1, 3]);
  assert.equal(h.waiters.length, 0, "frame 2 was never decoded");
});

test("a decode failure is acknowledged and does not stop the next frame", async () => {
  const h = harness();
  const socket = await ready(h);
  const original = h.session.snapshot().frameReady;
  assert.equal(original, true);
  socket.frame(new Uint8Array([1, 2, 3]));
  await h.tick();
  assert.equal(socket.ops("frame.ack").length, 1, "a malformed message is ignored, not acknowledged");
  socket.frame(frame("t1", 1, 2));
  await h.tick();
  assert.equal(h.drawn.at(-1), 2);
});

test("a resize makes pointer input wait for a frame of the new epoch", async () => {
  const h = harness();
  const socket = await ready(h);
  assert.equal(h.session.pointer("down", 10, 10), true);
  h.session.setViewport(500, 400);
  assert.equal(socket.ops("view.resize").at(-1).args.width, 500);
  assert.equal(h.session.pointer("down", 10, 10), false, "old epoch coordinates are not sent");
  socket.frame(frame("t1", 2, 1, 500, 400));
  await h.tick();
  assert.equal(h.session.pointer("down", 10, 10), true);
  assert.equal(socket.ops("input.pointer").at(-1).args.epoch, 2);
});

test("a stale-epoch refusal stops pointer input until a newer frame shows", async () => {
  const h = harness();
  const socket = await ready(h);
  h.session.pointer("down", 5, 5);
  const request = socket.ops("input.pointer")[0];
  socket.fail(request.id, "stale-epoch");
  await h.tick();
  assert.equal(h.session.pointer("up", 5, 5), false);
  socket.frame(frame("t1", 2, 1));
  await h.tick();
  assert.equal(h.session.pointer("up", 5, 5), true);
});

// ---- coordinates -----------------------------------------------------------------------------

test("pointer coordinates scale from the rendered box to the page", () => {
  const box = { left: 10, top: 20, width: 400, height: 300 };
  const page = { width: 800, height: 600 };
  assert.deepEqual(mapPointer(box, page, 210, 170), { x: 400, y: 300, inside: true });
  assert.deepEqual(mapPointer(box, page, 10, 20), { x: 0, y: 0, inside: true });
});

test("letterbox padding is removed and points in it are outside", () => {
  // A 4:3 page in a wide box: bars of 100 px on the left and right.
  const box = { left: 0, top: 0, width: 800, height: 300 };
  const page = { width: 400, height: 300 };
  const rect = containedRect(box, page);
  assert.deepEqual([rect.left, rect.top, rect.width, rect.height, rect.scale], [200, 0, 400, 300, 1]);
  assert.deepEqual(mapPointer(box, page, 300, 150), { x: 100, y: 150, inside: true });
  const bar = mapPointer(box, page, 50, 150);
  assert.equal(bar.inside, false);
  assert.equal(bar.x, 0, "clamped to the page edge");
  const tall = mapPointer({ left: 0, top: 0, width: 300, height: 600 }, { width: 600, height: 300 }, 150, 599);
  assert.equal(tall.inside, false);
  assert.equal(tall.y, 299);
});

test("coordinates are rounded, clamped and refuse bad input", () => {
  const box = { left: 0, top: 0, width: 100, height: 100 };
  const page = { width: 200, height: 200 };
  assert.deepEqual(mapPointer(box, page, 100, 100), { x: 199, y: 199, inside: true });
  assert.deepEqual(mapPointer(box, page, 33.3, 66.6), { x: 67, y: 133, inside: true });
  assert.equal(mapPointer(box, page, Number.NaN, 5), null);
  assert.equal(mapPointer({ left: 0, top: 0, width: 0, height: 0 }, page, 1, 1), null);
});

test("wheel deltas convert line and page modes and stay inside the protocol limit", () => {
  assert.deepEqual(wheelDelta({ deltaMode: 0, deltaX: 3, deltaY: 4 }, { height: 600 }), { dx: 3, dy: 4 });
  assert.deepEqual(wheelDelta({ deltaMode: 1, deltaX: 0, deltaY: 3 }, { height: 600 }), { dx: 0, dy: 48 });
  assert.deepEqual(wheelDelta({ deltaMode: 2, deltaX: 0, deltaY: 1 }, { height: 600 }), { dx: 0, dy: 600 });
  assert.equal(wheelDelta({ deltaMode: 0, deltaX: 0, deltaY: 1e9 }, { height: 600 }).dy, 10000);
});

test("scroll deltas of one 16 ms window are sent as one wheel input with the current epoch", async () => {
  const h = harness();
  const socket = await ready(h, { epoch: 3 });
  h.session.scroll(100, 200, 0, 10);
  h.session.scroll(100, 200, 0, 15);
  assert.equal(socket.ops("input.wheel").length, 0);
  h.fire(16);
  const wheels = socket.ops("input.wheel");
  assert.equal(wheels.length, 1);
  assert.deepEqual(wheels[0].args, { epoch: 3, x: 100, y: 200, dx: 0, dy: 25, modifiers: 0 });
});

// ---- touch and mouse de-duplication -----------------------------------------------------------

test("one tap sends one tap, and the made-up mouse events after it are ignored", () => {
  let clock = 1000;
  const gesture = createTouchGesture({ now: () => clock });
  gesture.start({ id: 1, x: 50, y: 60, count: 1 });
  assert.equal(gesture.move({ x: 52, y: 61, count: 1 }), null, "movement under the threshold is not a scroll");
  const end = gesture.end({ x: 52, y: 61, remaining: 0 });
  assert.deepEqual(end, { tap: true, x: 52, y: 61 });
  clock += 300;
  assert.equal(gesture.ignoreMouse(), true, "mousedown/up/click made up by the browser");
  clock += 300;
  assert.equal(gesture.ignoreMouse(), false, "a real mouse works again after 500 ms");
});

test("a drag scrolls from the touch start and is never a tap", () => {
  const gesture = createTouchGesture({ now: () => 0 });
  gesture.start({ id: 1, x: 100, y: 300, count: 1 });
  assert.deepEqual(gesture.move({ x: 100, y: 280, count: 1 }), { dx: 0, dy: 20 });
  assert.deepEqual(gesture.move({ x: 100, y: 270, count: 1 }), { dx: 0, dy: 10 });
  assert.deepEqual(gesture.end({ x: 100, y: 270, remaining: 0 }), { tap: false });
});

test("a second finger cancels the tap and the scroll", () => {
  const gesture = createTouchGesture({ now: () => 0 });
  gesture.start({ id: 1, x: 100, y: 100, count: 1 });
  gesture.start({ id: 2, x: 200, y: 100, count: 2 });
  assert.equal(gesture.move({ x: 100, y: 50, count: 2 }), null);
  assert.deepEqual(gesture.end({ x: 100, y: 100, remaining: 1 }), { tap: false });
  assert.deepEqual(gesture.end({ x: 200, y: 100, remaining: 0 }), { tap: false });
});

test("a cancelled touch is not a tap and still guards the mouse", () => {
  let clock = 0;
  const gesture = createTouchGesture({ now: () => clock });
  gesture.start({ id: 1, x: 1, y: 1, count: 1 });
  gesture.cancel();
  assert.deepEqual(gesture.end({ x: 1, y: 1, remaining: 0 }), { tap: false });
  assert.equal(gesture.ignoreMouse(), true);
});

test("a tap sends one down and one up with the current epoch", async () => {
  const h = harness();
  const socket = await ready(h, { epoch: 7 });
  assert.equal(h.session.tap(30, 40), true);
  const pointers = socket.ops("input.pointer").map((message) => [message.args.type, message.args.x, message.args.y, message.args.epoch]);
  assert.deepEqual(pointers, [["down", 30, 40, 7], ["up", 30, 40, 7]]);
});

test("held buttons and keys are released on blur and on disposal", async () => {
  const h = harness();
  const socket = await ready(h);
  h.session.pointer("down", 1, 1);
  h.session.release();
  assert.equal(socket.ops("input.release").length, 1);
  h.session.release();
  assert.equal(socket.ops("input.release").length, 1, "nothing held, nothing to release");
  h.session.key("down", "Shift", "ShiftLeft", 8);
  h.session.dispose();
  assert.equal(socket.ops("input.release").length, 2);
});

// ---- keyboard sink and composition -----------------------------------------------------------

test("composition text is sent once, even when the browser fires a duplicate input after compositionend", () => {
  let clock = 0;
  const sent = [];
  const input = createTextInput({ send: (value) => sent.push(value), now: () => clock });
  input.compositionStart();
  assert.equal(input.input({ value: "ni", isComposing: true }), false, "nothing is sent mid-composition");
  input.compositionEnd("你好");
  clock += 5;
  assert.equal(input.input({ value: "你好", isComposing: false }), true, "the trailing input event is consumed");
  assert.deepEqual(sent, ["你好"]);
});

test("the same text typed again later is not mistaken for a duplicate", () => {
  let clock = 0;
  const sent = [];
  const input = createTextInput({ send: (value) => sent.push(value), now: () => clock });
  input.compositionEnd("a");
  clock += 500;
  input.input({ value: "a" });
  assert.deepEqual(sent, ["a", "a"]);
});

test("plain typing sends each commit once and soft keyboard backspace and enter become key presses", () => {
  const sent = [];
  const input = createTextInput({ send: (value) => sent.push(value) });
  assert.equal(input.input({ value: "h" }), true);
  assert.equal(input.input({ value: "" }), false);
  assert.deepEqual(sent, ["h"]);
  assert.equal(input.beforeInput({ inputType: "deleteContentBackward" }), "Backspace");
  assert.equal(input.beforeInput({ inputType: "insertLineBreak" }), "Enter");
  assert.equal(input.beforeInput({ inputType: "insertText" }), null);
  input.compositionStart();
  assert.equal(input.beforeInput({ inputType: "deleteContentBackward" }), null, "composition owns its own edits");
});

test("keydown classification: named keys and shortcuts are key presses, characters are left to the text input", () => {
  assert.equal(classifyKey({ key: "Enter", code: "Enter" }).kind, "key");
  assert.equal(classifyKey({ key: "ArrowLeft", code: "ArrowLeft", shiftKey: true }).modifiers, 8);
  assert.equal(classifyKey({ key: "F5", code: "F5" }).kind, "key");
  assert.equal(classifyKey({ key: "a", code: "KeyA" }).kind, "text");
  assert.equal(classifyKey({ key: "a", code: "KeyA", ctrlKey: true }).modifiers, 2);
  assert.equal(classifyKey({ key: "a", code: "KeyA", metaKey: true }).kind, "key");
  assert.equal(classifyKey({ key: "Shift", code: "ShiftLeft", shiftKey: true }).kind, "ignore");
  assert.equal(classifyKey({ key: "a", isComposing: true }).kind, "ignore");
  assert.equal(classifyKey({ key: "Process", keyCode: 229 }).kind, "ignore");
});

test("raiseKeyboard blurs a focused sink first, then focuses without scrolling, in that order", () => {
  const calls = [];
  const sink = { blur: () => calls.push("blur"), focus: (options) => calls.push(["focus", options]) };
  raiseKeyboard(sink, sink);
  assert.deepEqual(calls, ["blur", ["focus", { preventScroll: true }]]);
  calls.length = 0;
  raiseKeyboard(sink, {});
  assert.deepEqual(calls, [["focus", { preventScroll: true }]]);
});

// ---- address ---------------------------------------------------------------------------------

test("address text becomes a web URL and refuses other schemes and credentials", () => {
  assert.deepEqual(normalizeAddress("example.com/path?q=1#top"), { ok: true, url: "https://example.com/path?q=1#top" });
  assert.equal(normalizeAddress("http://example.com").ok, true);
  assert.equal(normalizeAddress("localhost:3000").ok, true);
  assert.equal(normalizeAddress("javascript:alert(1)").ok, false);
  assert.equal(normalizeAddress("file:///etc/passwd").ok, false);
  assert.equal(normalizeAddress("https://user:pw@example.com").ok, false);
  assert.equal(normalizeAddress("   ").ok, false);
  assert.equal(normalizeAddress(5).ok, false);
});

// ---- session: tabs, navigation, find, reconnect ------------------------------------------------

test("session opens a first tab on connect and sends the viewport for it", async () => {
  const h = harness();
  const socket = await ready(h);
  assert.equal(socket.url, "ws://test/browser/ws");
  assert.equal(socket.ops("tab.open")[0].tabId, undefined, "tab.open has no tabId");
  assert.deepEqual(socket.ops("view.resize")[0].args, { width: 800, height: 600 });
  assert.equal(socket.ops("view.resize")[0].tabId, "t1");
  const snap = h.session.snapshot();
  assert.equal(snap.activeTabId, "t1");
  assert.equal(snap.activeTab.title, "Example");
});

test("start opens the given page in the first tab", () => {
  const h = harness();
  h.session.start("https://example.com/start");
  const socket = h.socket();
  socket.open();
  assert.deepEqual(socket.ops("tab.open")[0].args, { url: "https://example.com/start" });
});

test("navigate validates the address, then sends nav.goto for the active tab", async () => {
  const h = harness();
  const socket = await ready(h);
  assert.equal(await h.session.navigate("javascript:alert(1)"), false);
  assert.match(h.session.snapshot().notice, /http/);
  assert.equal(socket.ops("nav.goto").length, 0);
  const pending = h.session.navigate("example.org");
  const message = socket.ops("nav.goto")[0];
  assert.deepEqual([message.tabId, message.args], ["t1", { url: "https://example.org/" }]);
  socket.reply(message.id, {});
  assert.equal(await pending, true);
});

test("a blocked address shows the policy notice", async () => {
  const h = harness();
  const socket = await ready(h);
  const pending = h.session.navigate("https://example.org/");
  socket.fail(socket.ops("nav.goto")[0].id, "blocked-url");
  assert.equal(await pending, false);
  assert.match(h.session.snapshot().notice, /blocked/);
});

test("back, forward and reload target the active tab", async () => {
  const h = harness();
  const socket = await ready(h);
  void h.session.back();
  void h.session.forward();
  void h.session.reload();
  assert.deepEqual(["nav.back", "nav.forward", "nav.reload"].map((op) => socket.ops(op)[0]?.tabId), ["t1", "t1", "t1"]);
});

test("tab events add, select and remove tabs, and a popup becomes the active tab", async () => {
  const h = harness();
  const socket = await ready(h);
  socket.event("tab.state", { tabId: "t2", url: "https://popup.example/", title: "Popup", loading: true, canGoBack: false, canGoForward: false });
  assert.equal(h.session.snapshot().activeTabId, "t2");
  assert.equal(socket.ops("tab.select").at(-1).tabId, "t2");
  h.session.selectTab("t1");
  assert.equal(h.session.snapshot().activeTabId, "t1");
  socket.event("tab.closed", { tabId: "t1" });
  assert.deepEqual(h.session.snapshot().tabs.map((tab) => tab.tabId), ["t2"]);
  assert.equal(h.session.snapshot().activeTabId, "t2");
});

test("a frame of the previous tab is not drawn after a tab switch", async () => {
  const h = harness();
  const socket = await ready(h);
  socket.event("tab.state", { tabId: "t2", url: "https://b.example/", title: "B", loading: false, canGoBack: false, canGoForward: false });
  const before = h.drawn.length;
  socket.frame(frame("t1", 9, 9));
  await h.tick();
  assert.equal(h.drawn.length, before);
  assert.equal(h.session.pointer("down", 1, 1), false, "no shown frame for the new tab yet");
});

test("the tab limit is enforced before sending", async () => {
  const h = harness();
  const socket = await ready(h);
  for (let index = 2; index <= 8; index += 1) {
    socket.event("tab.state", { tabId: `t${index}`, url: "https://x.example/", title: "", loading: false, canGoBack: false, canGoForward: false });
  }
  assert.equal(h.session.snapshot().canOpenTab, false);
  assert.equal(await h.session.openTab(), null);
  assert.equal(socket.ops("tab.open").length, 1);
});

test("find sends a bounded term, shows the result and clears on tab switch", async () => {
  const h = harness();
  const socket = await ready(h);
  h.session.findStart("hello");
  assert.deepEqual(socket.ops("find.start")[0].args, { term: "hello" });
  socket.event("find.result", { tabId: "t1", count: 4, active: 2 });
  assert.deepEqual(h.session.snapshot().find, { open: true, term: "hello", count: 4, active: 2 });
  h.session.findNext();
  h.session.findPrev();
  assert.equal(socket.ops("find.next").length, 1);
  assert.equal(socket.ops("find.prev").length, 1);
  socket.event("tab.state", { tabId: "t2", url: "https://b.example/", title: "B", loading: false, canGoBack: false, canGoForward: false });
  assert.equal(socket.ops("find.clear")[0].tabId, "t1");
  assert.equal(h.session.snapshot().find.open, false);
  h.session.findStart("x".repeat(1000));
  assert.equal(socket.ops("find.start").at(-1).args.term.length, 256);
});

test("an empty find term clears the find instead of searching", async () => {
  const h = harness();
  const socket = await ready(h);
  h.session.findOpen();
  h.session.findStart("");
  assert.equal(socket.ops("find.start").length, 0);
  assert.equal(h.session.snapshot().find.open, false);
});

test("socket loss reconnects with backoff, then reopens the last page in a fresh tab", async () => {
  const h = harness();
  const first = await ready(h);
  first.drop(1006);
  assert.equal(h.session.snapshot().status, "reconnecting");
  assert.equal(h.sockets.length, 1);
  h.fire(500);
  assert.equal(h.sockets.length, 2);
  const second = h.socket();
  second.open();
  assert.deepEqual(second.ops("tab.open")[0].args, { url: "https://example.com/" });
  assert.equal(second.ops("input.pointer").length, 0, "input is never replayed");
  assert.equal(h.session.snapshot().tabs.length, 0, "old tabs are gone with the old socket");
});

test("retries stop after the limit and an auth refusal never retries", async () => {
  const h = harness();
  h.session.start();
  h.socket().drop(1008, "Origin refused");
  assert.equal(h.session.snapshot().status, "closed");
  assert.equal(h.session.snapshot().notice, "Origin refused");
  assert.equal(h.timers.size, 0);
  const g = harness();
  g.session.start();
  for (let index = 0; index < 5; index += 1) {
    g.socket().drop(1006);
    const delay = Math.min(500 * 2 ** index, 8000);
    g.fire(delay);
  }
  g.socket().drop(1006);
  assert.equal(g.session.snapshot().status, "closed");
});

test("cancel stops reconnecting and retry connects again", async () => {
  const h = harness();
  const first = await ready(h);
  first.drop(1006);
  h.session.cancel();
  assert.equal(h.session.snapshot().status, "cancelled");
  assert.equal(h.timers.size, 0);
  h.session.retry();
  assert.equal(h.sockets.length, 2);
  assert.equal(h.session.snapshot().status, "connecting");
});

test("a request that never gets a reply times out and does not leak", async () => {
  const h = harness();
  const socket = await ready(h);
  const pending = h.session.navigate("example.org");
  h.fire(10_000);
  assert.equal(await pending, false);
  assert.equal(socket.ops("nav.goto").length, 1);
});

// ---- disposal --------------------------------------------------------------------------------

test("dispose closes the socket and every timer and ignores later messages", async () => {
  const h = harness();
  const socket = await ready(h);
  h.session.scroll(1, 1, 0, 5);
  const pendingNavigation = h.session.navigate("example.org");
  const changesBefore = h.changes.length;
  h.session.dispose();
  assert.deepEqual(socket.closed, { code: 1000, reason: "view closed" });
  assert.equal(h.timers.size, 0);
  assert.equal(await pendingNavigation, false);
  socket.onmessage?.({ data: JSON.stringify({ v: 1, ev: "tab.closed", tabId: "t1" }) });
  socket.frame(frame("t1", 1, 5));
  await h.tick();
  assert.equal(h.changes.length, changesBefore);
  assert.equal(h.session.snapshot().status, "disposed");
  assert.equal(h.session.pointer("down", 1, 1), false);
  assert.equal(h.session.text("a"), false);
  h.session.dispose();
});

test("disposal while a frame decodes closes the image and draws nothing", async () => {
  const h = harness({ decodeDelay: true });
  h.session.setViewport(800, 600);
  h.session.start();
  const socket = h.socket();
  socket.open();
  socket.reply(socket.ops("tab.open")[0].id, { tabId: "t1" });
  await h.tick();
  socket.frame(frame("t1", 1, 1));
  await h.tick();
  h.session.dispose();
  h.waiters.shift()();
  await h.tick();
  assert.deepEqual(h.closed, [1]);
  assert.equal(h.drawn.includes(1), false);
  assert.equal(socket.ops("frame.ack").length, 0);
});

test("a socket that closes late after dispose does not reconnect", async () => {
  const h = harness();
  const socket = await ready(h);
  h.session.dispose();
  socket.onclose?.({ code: 1006, reason: "" });
  assert.equal(h.sockets.length, 1);
  assert.equal(h.timers.size, 0);
});

// ---- favorites -------------------------------------------------------------------------------

function favoritesServer(initial) {
  const server = { list: initial.map((entry) => ({ ...entry })), revision: "r1", requests: [], conflictNext: false };
  const fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    server.requests.push({ url, method: init.method, body });
    const reply = (data) => ({ status: data.ok ? 200 : 409, json: async () => data });
    if (body.op !== "list" && (body.revision !== server.revision || server.conflictNext)) {
      server.conflictNext = false;
      server.revision = `r${Number(server.revision.slice(1)) + 1}`;
      return reply({ ok: false, code: "conflict", message: "changed", list: server.list, revision: server.revision });
    }
    if (body.op === "add") {
      server.list.push({ id: body.args.name.toLowerCase(), ...body.args });
    } else if (body.op === "delete") {
      server.list = server.list.filter((entry) => entry.id !== body.args.id);
    } else if (body.op === "reorder") {
      server.list = body.args.ids.map((id) => server.list.find((entry) => entry.id === id));
    } else if (body.op === "update") {
      server.list = server.list.map((entry) => (entry.id === body.args.id ? { ...entry, ...body.args } : entry));
    }
    if (body.op !== "list") {
      server.revision = `r${Number(server.revision.slice(1)) + 1}`;
    }
    return reply({ ok: true, op: body.op, list: server.list, revision: server.revision });
  };
  return { server, fetch };
}

const SEED = [{ id: "a", name: "A", url: "https://a.example/" }, { id: "b", name: "B", url: "https://b.example/" }, { id: "c", name: "C", url: "https://c.example/" }];

test("favorites load, add, update, delete and reorder carry the latest revision and apply the committed list", async () => {
  const { server, fetch } = favoritesServer(SEED);
  const store = createFavoritesStore({ fetch });
  await store.load();
  assert.deepEqual(store.state.list.map((entry) => entry.id), ["a", "b", "c"]);
  assert.equal(server.requests[0].url, "/browser/favorites");
  assert.equal(server.requests[0].method, "POST");
  assert.equal("revision" in server.requests[0].body, false, "list needs no revision");

  await store.add("D", "https://d.example/");
  assert.equal(server.requests[1].body.revision, "r1");
  await store.update("a", { name: "A2" });
  assert.equal(server.requests[2].body.revision, "r2");
  await store.move("c", -1);
  assert.deepEqual(server.requests[3].body.args.ids, ["a", "c", "b", "d"]);
  await store.remove("b");
  assert.deepEqual(store.state.list.map((entry) => entry.id), ["a", "c", "d"]);
  assert.equal(store.state.revision, server.revision);
  assert.equal(store.state.status, "ready");
});

test("operations queued together each use the revision the previous one returned", async () => {
  const { server, fetch } = favoritesServer(SEED);
  const store = createFavoritesStore({ fetch });
  await store.load();
  await Promise.all([store.add("D", "https://d.example/"), store.add("E", "https://e.example/")]);
  assert.deepEqual(server.requests.slice(1).map((request) => request.body.revision), ["r1", "r2"]);
  assert.equal(store.state.list.length, 5);
});

test("a revision conflict replaces the list with the latest one and says so", async () => {
  const { server, fetch } = favoritesServer(SEED);
  const store = createFavoritesStore({ fetch });
  await store.load();
  server.conflictNext = true;
  const result = await store.remove("a");
  assert.equal(result.code, "conflict");
  assert.equal(store.state.list.length, 3, "nothing was deleted");
  assert.equal(store.state.revision, server.revision);
  assert.match(store.state.message, /changed elsewhere/);
  assert.equal((await store.remove("a")).ok, true, "a second try uses the new revision");
});

test("a move past either end is refused locally", async () => {
  const { server, fetch } = favoritesServer(SEED);
  const store = createFavoritesStore({ fetch });
  await store.load();
  assert.equal((await store.move("a", -1)).ok, false);
  assert.equal((await store.move("c", 1)).ok, false);
  assert.equal(server.requests.length, 1);
});

test("an unreachable or unreadable favorites service is an error state, not a crash", async () => {
  const states = [];
  const store = createFavoritesStore({ fetch: async () => { throw new Error("down"); }, onChange: (state) => states.push(state.status) });
  const result = await store.load();
  assert.equal(result.code, "network");
  assert.equal(store.state.status, "error");
  const html = createFavoritesStore({ fetch: async () => ({ status: 502, json: async () => { throw new Error("not json"); } }) });
  assert.equal((await html.load()).code, "bad-response");
  assert.equal(html.state.status, "error");
});

test("favorites are never written to storage", async () => {
  const touched = [];
  globalThis.localStorage = new Proxy({}, { get: (_, key) => { touched.push(String(key)); return () => null; } });
  try {
    const { fetch } = favoritesServer(SEED);
    const store = createFavoritesStore({ fetch });
    await store.load();
    await store.add("D", "https://d.example/");
    assert.deepEqual(touched, []);
  } finally {
    delete globalThis.localStorage;
  }
});

test("favorites store ignores replies after disposal", async () => {
  const { fetch } = favoritesServer(SEED);
  const states = [];
  const store = createFavoritesStore({ fetch, onChange: (state) => states.push(state.status) });
  const loading = store.load();
  store.dispose();
  await loading;
  assert.equal(store.state.list.length, 0);
  assert.deepEqual(states.filter((status) => status === "ready"), []);
  assert.equal((await store.add("D", "https://d.example/")).code, "disposed");
});
