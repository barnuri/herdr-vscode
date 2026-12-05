// Browser stream session tests (browser-plan.md R2, R3). Fake sockets, a fake clock and a fake
// engine: no network, no Chromium, no real timers.

import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeFrame } from "../shared/browser-stream-core.js";
import { BrowserError } from "../web/server/browser-engine.js";
import { createBrowserStream } from "../web/server/browser-stream.js";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
const flush = () => new Promise((resolve) => setImmediate(resolve));

function fakeClock() {
  let now = 1_000_000;
  let nextId = 1;
  /** @type {Map<number, { at: number, fn: () => void }>} */
  const timers = new Map();
  return {
    now: () => now,
    setTimeout: (/** @type {() => void} */ fn, /** @type {number} */ ms) => {
      const id = nextId++;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimeout: (/** @type {number} */ id) => void timers.delete(id),
    get timers() {
      return timers.size;
    },
    /** Move time forward, firing timers in order (including timers they create). @param {number} ms */
    advance(ms) {
      const target = now + ms;
      for (;;) {
        let next = null;
        for (const [id, timer] of timers) {
          if (timer.at <= target && (next === null || timer.at < (timers.get(next)?.at ?? Infinity))) {
            next = id;
          }
        }
        if (next === null) {
          break;
        }
        const timer = /** @type {{ at: number, fn: () => void }} */ (timers.get(next));
        timers.delete(next);
        now = Math.max(now, timer.at);
        timer.fn();
      }
      now = target;
    },
  };
}

function fakeSocket() {
  /** @type {Record<string, Array<(...args: any[]) => void>>} */
  const handlers = {};
  const ws = {
    OPEN: 1,
    CONNECTING: 0,
    readyState: 1,
    bufferedAmount: 0,
    /** @type {string[]} */
    texts: [],
    /** @type {Uint8Array[]} */
    binaries: [],
    /** @type {Array<{ code: number, reason: string }>} */
    closes: [],
    terminated: 0,
    on(/** @type {string} */ name, /** @type {(...args: any[]) => void} */ fn) {
      (handlers[name] ??= []).push(fn);
    },
    off(/** @type {string} */ name, /** @type {(...args: any[]) => void} */ fn) {
      handlers[name] = (handlers[name] ?? []).filter((candidate) => candidate !== fn);
    },
    send(/** @type {any} */ data, /** @type {any} */ options, /** @type {any} */ callback) {
      if (ws.readyState !== 1) {
        throw new Error("not open");
      }
      if (typeof data === "string") {
        ws.texts.push(data);
      } else {
        ws.binaries.push(data);
      }
      (typeof options === "function" ? options : callback)?.();
    },
    close(/** @type {number} */ code, /** @type {string} */ reason) {
      ws.closes.push({ code, reason });
      ws.readyState = 2;
    },
    terminate() {
      ws.terminated += 1;
      ws.readyState = 3;
    },
    /** @param {string} name @param {any[]} args */
    emit(name, ...args) {
      for (const fn of (handlers[name] ?? []).slice()) {
        fn(...args);
      }
    },
    listeners: (/** @type {string} */ name) => (handlers[name] ?? []).length,
    replies: () => ws.texts.map((text) => JSON.parse(text)),
    frames: () => ws.binaries.map((data) => /** @type {any} */ (decodeFrame(data))),
  };
  return ws;
}

/** An engine double with the session surface of web/server/browser-engine.js. */
function fakeEngine() {
  /** @type {Map<string, string>} tab id -> owner id */
  const tabOwner = new Map();
  /** @type {Map<string, { onEvent: (event: any) => void, disposed: boolean }>} */
  const owners = new Map();
  /** @type {Array<{ owner: string, method: string, args: any[] }>} */
  const calls = [];
  let tabCounter = 0;
  const engine = {
    calls,
    owners,
    shutdowns: 0,
    failOpenSession: false,
    /** @type {null | Promise<void>} */
    gate: null,
    callsOf: (/** @type {string} */ method) => calls.filter((call) => call.method === method),
    async shutdown() {
      engine.shutdowns += 1;
    },
    /** @param {string} owner @param {any} event */
    emit(owner, event) {
      owners.get(owner)?.onEvent(event);
    },
    /** @param {string} owner @param {string} tabId @param {number} [width] @param {number} [height] */
    frame(owner, tabId, width = 1280, height = 720) {
      engine.emit(owner, { type: "frame", tabId, jpeg: JPEG, width, height });
    },
    newTab(/** @type {string} */ owner) {
      tabCounter += 1;
      const tabId = `t${tabCounter}`;
      tabOwner.set(tabId, owner);
      return tabId;
    },
    openSession(/** @type {string} */ ownerId, /** @type {(event: any) => void} */ onEvent) {
      if (engine.failOpenSession) {
        throw new Error("engine is down");
      }
      const entry = { onEvent, disposed: false };
      owners.set(ownerId, entry);
      /** @param {string} method */
      const record = (method) => (/** @type {any[]} */ ...args) => {
        calls.push({ owner: ownerId, method, args });
      };
      const check = (/** @type {string} */ tabId) => {
        if (tabOwner.get(tabId) !== ownerId) {
          throw new BrowserError("not-found", "no such tab");
        }
        return tabId;
      };
      const state = (/** @type {string} */ tabId) => ({ tabId, url: "https://example.com/", title: "Example", loading: false, canGoBack: false, canGoForward: false });
      const tabCall = (/** @type {string} */ method, /** @type {(tabId: string, ...args: any[]) => any} */ result = (tabId) => state(tabId)) => async (/** @type {string} */ tabId, /** @type {any[]} */ ...args) => {
        record(method)(tabId, ...args);
        check(tabId);
        await engine.gate;
        return result(tabId, ...args);
      };
      return {
        async open(/** @type {any} */ args) {
          record("open")(args);
          await engine.gate;
          return state(engine.newTab(ownerId));
        },
        state: tabCall("state"),
        close: tabCall("close", (tabId) => {
          tabOwner.delete(tabId);
          return undefined;
        }),
        select: tabCall("select"),
        goto: tabCall("goto"),
        back: tabCall("back"),
        forward: tabCall("forward"),
        reload: tabCall("reload"),
        resize: tabCall("resize", (_tabId, width, height) => ({ width, height })),
        pointer: tabCall("pointer", () => undefined),
        wheel: tabCall("wheel", () => undefined),
        key: tabCall("key", () => undefined),
        text: tabCall("text", () => undefined),
        release: tabCall("release", () => undefined),
        findStart: tabCall("findStart", () => ({ count: 2, active: 1 })),
        findNext: tabCall("findNext", () => ({ count: 2, active: 2 })),
        findPrev: tabCall("findPrev", () => ({ count: 2, active: 1 })),
        findClear: tabCall("findClear", () => undefined),
        startScreencast: tabCall("startScreencast", () => undefined),
        stopScreencast: tabCall("stopScreencast", () => undefined),
        async dispose() {
          record("dispose")();
          entry.disposed = true;
          owners.delete(ownerId);
          for (const [tabId, owner] of tabOwner) {
            if (owner === ownerId) {
              tabOwner.delete(tabId);
            }
          }
        },
      };
    },
  };
  return engine;
}

function rig(options = {}) {
  const clock = fakeClock();
  const engine = fakeEngine();
  let counter = 0;
  const stream = createBrowserStream({ engine, clock, newId: () => `s${++counter}`, ...options });
  /** @type {string[]} */
  const logs = [];
  let ids = 0;
  function connect() {
    const ws = fakeSocket();
    const conn = stream.attach(ws);
    const owner = conn?.id ?? "";
    const send = (/** @type {string} */ op, /** @type {string | undefined} */ tabId, /** @type {Record<string, unknown>} */ args = {}) => {
      ids += 1;
      const id = `m${ids}`;
      ws.emit("message", JSON.stringify({ v: 1, id, op, ...(tabId === undefined ? {} : { tabId }), args }), false);
      return id;
    };
    /** Send a command and return its reply. */
    const call = async (/** @type {string} */ op, /** @type {string | undefined} */ tabId, /** @type {Record<string, unknown>} */ args = {}) => {
      const id = send(op, tabId, args);
      await flush();
      return ws.replies().find((reply) => reply.id === id);
    };
    const ack = (/** @type {any} */ frame) => send("frame.ack", undefined, { tabId: frame.header.tabId, epoch: frame.header.epoch, seq: frame.header.seq });
    return { ws, conn, owner, send, call, ack };
  }
  return { clock, engine, stream, connect, logs };
}

/** Open the first tab and return its reply result. */
async function openTab(client) {
  const reply = await client.call("tab.open", undefined, { url: "https://example.com/" });
  assert.equal(reply?.ok, true, JSON.stringify(reply));
  return reply.result;
}

test("tab.open creates a server tab, makes it active and starts the stream", async () => {
  const { engine, connect } = rig();
  const client = connect();
  const tab = await openTab(client);
  assert.match(tab.tabId, /^t\d+$/u);
  assert.equal(tab.width, 1280);
  assert.equal(tab.height, 720);
  assert.ok(tab.epoch > 0);
  assert.deepEqual(
    engine.calls.filter((call) => call.owner === client.owner).map((call) => call.method),
    ["open", "select", "startScreencast"],
  );
  assert.equal(client.conn.stats().activeTabId, tab.tabId);
});

test("a tab id from another socket is not found and never reaches the engine", async () => {
  const { engine, connect } = rig();
  const a = connect();
  const b = connect();
  const tab = await openTab(a);
  const before = engine.calls.length;
  for (const [op, args] of [
    ["tab.close", {}],
    ["tab.select", {}],
    ["nav.goto", { url: "https://example.org/" }],
    ["nav.reload", {}],
    ["view.resize", { width: 800, height: 600 }],
    ["input.release", {}],
    ["input.key", { type: "down", key: "a" }],
    ["input.text", { text: "x" }],
    ["find.start", { term: "x" }],
    ["find.clear", {}],
    ["input.pointer", { epoch: tab.epoch, type: "down", x: 1, y: 1 }],
    ["input.wheel", { epoch: tab.epoch, x: 1, y: 1, dx: 0, dy: 5 }],
  ]) {
    const reply = await b.call(op, tab.tabId, args);
    assert.equal(reply.ok, false, op);
    assert.equal(reply.error.code, "not-found", op);
  }
  assert.equal(engine.calls.length, before);
  assert.equal(a.conn.stats().tabs, 1);
  assert.equal(b.conn.stats().tabs, 0);
});

test("a frame.ack for another socket's tab is only a stale ack", async () => {
  const { engine, connect, stream } = rig();
  const a = connect();
  const b = connect();
  const tab = await openTab(a);
  engine.frame(a.owner, tab.tabId);
  const [frame] = a.ws.frames();
  b.ack(frame);
  await flush();
  assert.equal(a.conn.stats().inflight?.seq, frame.header.seq);
  assert.equal(stream.stats().staleAcks, 1);
  assert.equal(b.ws.closes.length, 0);
});

test("bad controls get an error reply and repeated ones close the socket", async () => {
  const { connect, stream } = rig({ limits: { maxStrikes: 3 } });
  const client = connect();
  client.ws.emit("message", "{not json", false);
  client.ws.emit("message", JSON.stringify({ v: 1, id: "x1", op: "nope", args: {} }), false);
  client.ws.emit("message", JSON.stringify({ v: 1, id: "x2", op: "tab.close", args: {} }), false);
  client.ws.emit("message", Buffer.from([1, 2, 3]), true);
  const replies = client.ws.replies();
  assert.equal(replies.length, 3, "the 4th strike closes the socket after the first 3 replies are counted");
  assert.deepEqual(replies.map((reply) => reply.ok), [false, false, false]);
  assert.equal(replies[1].error.code, "unsupported");
  assert.equal(replies[2].error.code, "bad-request");
  await flush();
  assert.deepEqual(client.ws.closes[0], { code: 1008, reason: "too many invalid messages" });
  assert.equal(stream.stats().sockets, 0);
});

test("an oversized control message is refused without touching the engine", async () => {
  const { engine, connect } = rig();
  const client = connect();
  const before = engine.calls.length;
  client.ws.emit("message", JSON.stringify({ v: 1, id: "big", op: "input.text", tabId: "t1", args: { text: "x".repeat(20_000) } }), false);
  assert.equal(client.ws.replies()[0].ok, false);
  assert.equal(engine.calls.length, before);
});

test("a message flood closes the socket", async () => {
  const { connect } = rig({ limits: { maxMessagesPerSecond: 10 } });
  const client = connect();
  for (let index = 0; index < 11; index += 1) {
    client.send("tab.open", undefined, {});
  }
  await flush();
  assert.equal(client.ws.closes[0].code, 1008);
});

test("no-ack flood: one frame in flight, one replaceable pending frame", async () => {
  const { engine, connect, stream } = rig();
  const client = connect();
  const tab = await openTab(client);
  for (let index = 0; index < 500; index += 1) {
    engine.frame(client.owner, tab.tabId);
  }
  assert.equal(client.ws.binaries.length, 1);
  assert.equal(client.conn.stats().hasPending, true);
  assert.equal(stream.stats().framesReplaced, 498);
  const [first] = client.ws.frames();
  assert.equal(first.ok, true);
  assert.equal(first.header.epoch, tab.epoch);
  client.ack(first);
  await flush();
  assert.equal(client.ws.binaries.length, 2, "the newest pending frame goes out after the ack");
  assert.equal(client.ws.frames()[1].header.seq, 500, "it is the newest frame, not the oldest");
  assert.equal(client.conn.stats().hasPending, false);
});

test("stale and foreign acks do not free the slot", async () => {
  const { engine, connect, stream } = rig();
  const client = connect();
  const tab = await openTab(client);
  engine.frame(client.owner, tab.tabId);
  engine.frame(client.owner, tab.tabId);
  const [frame] = client.ws.frames();
  const { tabId, epoch, seq } = frame.header;
  client.send("frame.ack", undefined, { tabId, epoch, seq: seq + 1 });
  client.send("frame.ack", undefined, { tabId, epoch: epoch + 1, seq });
  client.send("frame.ack", undefined, { tabId: "other", epoch, seq });
  await flush();
  assert.equal(stream.stats().staleAcks, 3);
  assert.equal(client.ws.binaries.length, 1);
  client.send("frame.ack", undefined, { tabId, epoch, seq });
  await flush();
  assert.equal(client.ws.binaries.length, 2);
  client.send("frame.ack", undefined, { tabId, epoch, seq });
  await flush();
  assert.equal(stream.stats().staleAcks, 4, "a repeated ack is stale");
});

test("an ack timeout frees the slot and the pending frame goes out", async () => {
  const { engine, clock, connect, stream } = rig();
  const client = connect();
  const tab = await openTab(client);
  engine.frame(client.owner, tab.tabId);
  engine.frame(client.owner, tab.tabId);
  assert.equal(client.ws.binaries.length, 1);
  clock.advance(999);
  assert.equal(client.ws.binaries.length, 1);
  clock.advance(1);
  assert.equal(client.ws.binaries.length, 2);
  assert.equal(stream.stats().ackTimeouts, 1);
  const [first, second] = client.ws.frames();
  client.ack(first);
  await flush();
  assert.equal(stream.stats().staleAcks, 1, "the late ack of the first frame is stale");
  client.ack(second);
  await flush();
  assert.equal(client.conn.stats().inflight, null);
  assert.equal(client.conn.stats().consecutiveTimeouts, 0);
});

test("a persistently slow client is disconnected and its session is freed", async () => {
  const { engine, clock, connect, stream } = rig();
  const client = connect();
  const tab = await openTab(client);
  for (let round = 0; round < 5; round += 1) {
    engine.frame(client.owner, tab.tabId);
    clock.advance(1000);
  }
  await flush();
  assert.deepEqual(client.ws.closes[0], { code: 1008, reason: "client does not acknowledge frames" });
  assert.equal(stream.stats().slowDrops, 1);
  assert.equal(stream.stats().sockets, 0);
  assert.equal(engine.callsOf("dispose").length, 1);
  assert.equal(clock.timers, 0);
});

test("a client that acks again resets the timeout count", async () => {
  const { engine, clock, connect } = rig();
  const client = connect();
  const tab = await openTab(client);
  for (let round = 0; round < 4; round += 1) {
    engine.frame(client.owner, tab.tabId);
    clock.advance(1000);
  }
  engine.frame(client.owner, tab.tabId);
  client.ack(client.ws.frames().at(-1));
  await flush();
  assert.equal(client.conn.stats().consecutiveTimeouts, 0);
  for (let round = 0; round < 4; round += 1) {
    engine.frame(client.owner, tab.tabId);
    clock.advance(1000);
  }
  assert.equal(client.ws.closes.length, 0);
});

test("frames wait while the socket buffer is full, then go out or drop the client", async () => {
  const { engine, clock, connect, stream } = rig();
  const client = connect();
  const tab = await openTab(client);
  client.ws.bufferedAmount = 2 * 1024 * 1024;
  engine.frame(client.owner, tab.tabId);
  assert.equal(client.ws.binaries.length, 0);
  clock.advance(300);
  assert.equal(client.ws.binaries.length, 0);
  client.ws.bufferedAmount = 0;
  clock.advance(100);
  assert.equal(client.ws.binaries.length, 1);

  // A buffer that never drains drops the client.
  const stuck = connect();
  const stuckTab = await openTab(stuck);
  stuck.ws.bufferedAmount = 2 * 1024 * 1024;
  engine.frame(stuck.owner, stuckTab.tabId);
  clock.advance(5000);
  await flush();
  assert.equal(stuck.ws.closes[0].code, 1008);
  assert.equal(stream.stats().slowDrops, 1);
  assert.equal(stuck.ws.terminated, 1);
});

test("a hard buffer overflow disconnects at once", async () => {
  const { engine, connect } = rig();
  const client = connect();
  const tab = await openTab(client);
  client.ws.bufferedAmount = 16 * 1024 * 1024;
  engine.frame(client.owner, tab.tabId);
  await flush();
  assert.equal(client.ws.closes[0].code, 1008);
});

test("frames of another size, tab or epoch are dropped", async () => {
  const { engine, connect, stream } = rig();
  const client = connect();
  const tab = await openTab(client);
  engine.frame(client.owner, tab.tabId, 640, 480);
  engine.frame(client.owner, "unknown");
  assert.equal(client.ws.binaries.length, 0);
  assert.equal(stream.stats().framesDropped, 2);
  engine.frame(client.owner, tab.tabId);
  assert.equal(client.ws.binaries.length, 1);
});

test("pointer and wheel carry the epoch of the frame; a stale epoch is refused", async () => {
  const { engine, connect } = rig();
  const client = connect();
  const tab = await openTab(client);
  const pointer = { epoch: tab.epoch, type: "down", x: 10, y: 10 };
  assert.equal((await client.call("input.pointer", tab.tabId, pointer)).ok, true);
  assert.equal((await client.call("input.wheel", tab.tabId, { epoch: tab.epoch, x: 5, y: 5, dx: 0, dy: 10 })).ok, true);
  const sent = engine.callsOf("pointer")[0].args[1];
  assert.equal("epoch" in sent, false, "the epoch is not passed to the engine");

  const stale = await client.call("input.pointer", tab.tabId, { ...pointer, epoch: tab.epoch - 1 });
  assert.equal(stale.error.code, "stale-epoch");
  const staleWheel = await client.call("input.wheel", tab.tabId, { epoch: tab.epoch + 7, x: 5, y: 5, dx: 0, dy: 10 });
  assert.equal(staleWheel.error.code, "stale-epoch");
  assert.equal(engine.callsOf("pointer").length, 1);
  assert.equal(engine.callsOf("wheel").length, 1);

  const outside = await client.call("input.pointer", tab.tabId, { ...pointer, x: 1500 });
  assert.equal(outside.error.code, "bad-request");
});

test("resize bumps the epoch, drops old-size frames and refuses old-epoch input", async () => {
  const { engine, connect } = rig();
  const client = connect();
  const tab = await openTab(client);
  const reply = await client.call("view.resize", tab.tabId, { width: 800, height: 600 });
  assert.equal(reply.ok, true);
  assert.ok(reply.result.epoch > tab.epoch);
  assert.deepEqual([reply.result.width, reply.result.height], [800, 600]);
  engine.frame(client.owner, tab.tabId, 1280, 720);
  assert.equal(client.ws.binaries.length, 0, "an old-size frame is dropped");
  engine.frame(client.owner, tab.tabId, 800, 600);
  assert.equal(client.ws.binaries.length, 1);
  assert.equal(client.ws.frames()[0].header.epoch, reply.result.epoch);

  const old = await client.call("input.pointer", tab.tabId, { epoch: tab.epoch, type: "move", x: 1, y: 1 });
  assert.equal(old.error.code, "stale-epoch");
  const fresh = await client.call("input.pointer", tab.tabId, { epoch: reply.result.epoch, type: "move", x: 799, y: 599 });
  assert.equal(fresh.ok, true);
  const outside = await client.call("input.pointer", tab.tabId, { epoch: reply.result.epoch, type: "move", x: 900, y: 10 });
  assert.equal(outside.error.code, "bad-request", "the new viewport bounds apply");
});

test("a resize outside the viewport limit is refused before the engine sees it", async () => {
  const { engine, connect } = rig();
  const client = connect();
  const tab = await openTab(client);
  const before = engine.calls.length;
  const reply = await client.call("view.resize", tab.tabId, { width: 5000, height: 10 });
  assert.equal(reply.error.code, "bad-request");
  assert.equal(engine.calls.length, before);
});

test("switching tabs stops the old stream, gives a new epoch and drops the old tab's frames", async () => {
  const { engine, connect } = rig();
  const client = connect();
  const first = await openTab(client);
  const second = await openTab(client);
  assert.ok(second.epoch > first.epoch);
  assert.equal(client.conn.stats().activeTabId, second.tabId);

  engine.frame(client.owner, first.tabId);
  assert.equal(client.ws.binaries.length, 0, "frames of the hidden tab are dropped");
  engine.frame(client.owner, second.tabId);
  assert.equal(client.ws.binaries.length, 1);

  const stalePointer = await client.call("input.pointer", first.tabId, { epoch: first.epoch, type: "down", x: 1, y: 1 });
  assert.equal(stalePointer.error.code, "stale-epoch", "input to a tab that is not visible is refused");

  const selected = await client.call("tab.select", first.tabId);
  assert.equal(selected.ok, true);
  assert.ok(selected.result.epoch > second.epoch);
  assert.equal(client.conn.stats().hasPending, false, "the frame slot restarts on a switch");
  assert.equal(client.conn.stats().inflight, null);
  const selects = engine.callsOf("select").map((call) => call.args[0]);
  assert.deepEqual(selects, [first.tabId, second.tabId, first.tabId]);
  assert.equal(engine.callsOf("startScreencast").at(-1).args[0], first.tabId);
});

test("an ack of a frame from before a switch is stale", async () => {
  const { engine, connect, stream } = rig();
  const client = connect();
  const first = await openTab(client);
  engine.frame(client.owner, first.tabId);
  const [frame] = client.ws.frames();
  await client.call("tab.open", undefined, {});
  client.ack(frame);
  await flush();
  assert.equal(stream.stats().staleAcks, 1);
  const second = [...engine.owners.keys()].length;
  assert.equal(second, 1);
  engine.frame(client.owner, "t2");
  assert.equal(client.ws.binaries.length, 2, "the new tab's frame is sent right away");
});

test("hide stops the stream and releases input, show restarts with a new epoch", async () => {
  const { engine, connect } = rig();
  const client = connect();
  const tab = await openTab(client);
  engine.frame(client.owner, tab.tabId);
  await client.conn.hide();
  assert.equal(engine.callsOf("stopScreencast").at(-1).args[0], tab.tabId);
  assert.equal(engine.callsOf("release").at(-1).args[0], tab.tabId);
  assert.equal(client.conn.stats().inflight, null);
  assert.equal(client.conn.stats().hidden, true);

  const before = client.ws.binaries.length;
  engine.frame(client.owner, tab.tabId);
  assert.equal(client.ws.binaries.length, before, "no frames while hidden");
  const key = await client.call("input.key", tab.tabId, { type: "down", key: "a" });
  assert.equal(key.error.code, "stale-epoch", "no input while hidden");
  const pointer = await client.call("input.pointer", tab.tabId, { epoch: tab.epoch, type: "down", x: 1, y: 1 });
  assert.equal(pointer.error.code, "stale-epoch");

  const startsBefore = engine.callsOf("startScreencast").length;
  await client.conn.show();
  assert.equal(engine.callsOf("startScreencast").length, startsBefore + 1);
  engine.frame(client.owner, tab.tabId);
  const frame = client.ws.frames().at(-1);
  assert.ok(frame.header.epoch > tab.epoch);
  assert.equal(client.conn.stats().hidden, false);
});

test("input.release (blur) releases held input on any own tab", async () => {
  const { engine, connect } = rig();
  const client = connect();
  const first = await openTab(client);
  await openTab(client);
  const reply = await client.call("input.release", first.tabId);
  assert.equal(reply.ok, true);
  assert.equal(engine.callsOf("release").at(-1).args[0], first.tabId);
});

test("tab limit per socket is enforced, also for concurrent opens", async () => {
  const { engine, connect } = rig({ maxTabsPerSocket: 2 });
  const client = connect();
  await openTab(client);
  await openTab(client);
  const third = await client.call("tab.open", undefined, {});
  assert.equal(third.error.code, "limit");
  assert.equal(engine.callsOf("open").length, 2);

  const other = connect();
  let release = () => {};
  engine.gate = new Promise((resolve) => {
    release = resolve;
  });
  other.send("tab.open", undefined, {});
  other.send("tab.open", undefined, {});
  other.send("tab.open", undefined, {});
  release();
  engine.gate = null;
  await flush();
  await flush();
  const replies = other.ws.replies();
  assert.equal(replies.filter((reply) => reply.ok).length, 2);
  assert.equal(replies.filter((reply) => reply.error?.code === "limit").length, 1);
  assert.equal(other.conn.stats().tabs, 2);
});

test("a popup tab is adopted, and closed again over the limit", async () => {
  const { engine, connect } = rig({ maxTabsPerSocket: 2 });
  const client = connect();
  const tab = await openTab(client);
  const popup = engine.newTab(client.owner);
  const state = { tabId: popup, url: "https://example.com/p", title: "Popup", loading: false, canGoBack: false, canGoForward: false };
  engine.emit(client.owner, { type: "tab.opened", state, openerTabId: tab.tabId });
  assert.equal(client.conn.stats().tabs, 2);
  assert.equal(client.ws.replies().at(-1).ev, "tab.state");
  assert.equal(client.ws.replies().at(-1).tabId, popup);

  const extra = engine.newTab(client.owner);
  engine.emit(client.owner, { type: "tab.opened", state: { ...state, tabId: extra }, openerTabId: tab.tabId });
  await flush();
  assert.equal(client.conn.stats().tabs, 2);
  assert.equal(engine.callsOf("close").at(-1).args[0], extra);
  assert.equal(client.ws.replies().at(-1).ev, "status");
  assert.equal(client.ws.replies().at(-1).code, "limit");
});

test("engine events are forwarded: tab.closed forgets the tab and clears the stream", async () => {
  const { engine, connect } = rig();
  const client = connect();
  const tab = await openTab(client);
  engine.frame(client.owner, tab.tabId);
  engine.frame(client.owner, tab.tabId);
  engine.emit(client.owner, { type: "tab.closed", tabId: tab.tabId, reason: "crashed" });
  assert.equal(client.ws.replies().at(-1).ev, "tab.closed");
  assert.equal(client.conn.stats().tabs, 0);
  assert.equal(client.conn.stats().activeTabId, null);
  assert.equal(client.conn.stats().inflight, null);
  assert.equal(client.conn.stats().hasPending, false);

  engine.emit(client.owner, { type: "find.result", tabId: tab.tabId, count: 1, active: 1 });
  assert.notEqual(client.ws.replies().at(-1).ev, "find.result", "events of a forgotten tab are not sent");
  engine.emit(client.owner, { type: "status", code: "unavailable", message: "the browser stopped" });
  assert.equal(client.ws.replies().at(-1).ev, "status");
  engine.emit(client.owner, { type: "status", code: "made-up", message: "x" });
  assert.equal(client.ws.replies().filter((reply) => reply.code === "made-up").length, 0);
});

test("find results are forwarded for own tabs", async () => {
  const { engine, connect } = rig();
  const client = connect();
  const tab = await openTab(client);
  const reply = await client.call("find.start", tab.tabId, { term: "hello" });
  assert.deepEqual(reply.result, { count: 2, active: 1 });
  engine.emit(client.owner, { type: "find.result", tabId: tab.tabId, count: 3, active: 2 });
  assert.deepEqual(client.ws.replies().at(-1), { v: 1, ev: "find.result", tabId: tab.tabId, count: 3, active: 2 });
});

test("engine errors keep their code; unknown errors do not leak details", async () => {
  const { engine, connect } = rig({ log: () => {} });
  const client = connect();
  const tab = await openTab(client);
  const missing = await client.call("nav.goto", "nosuchtab", { url: "https://example.com/" });
  assert.equal(missing.error.code, "not-found");

  engine.gate = Promise.reject(new Error("/Users/barnu/.config/secret-token leaked"));
  engine.gate.catch(() => {});
  const failed = await client.call("nav.reload", tab.tabId);
  assert.equal(failed.ok, false);
  assert.equal(failed.error.code, "internal");
  assert.equal(failed.error.message, "the request failed");
  assert.equal(JSON.stringify(failed).includes("secret-token"), false);
});

test("commands run in arrival order and the pending queue is capped", async () => {
  const { engine, connect } = rig({ limits: { maxQueuedCommands: 3 } });
  const client = connect();
  const tab = await openTab(client);
  let release = () => {};
  engine.gate = new Promise((resolve) => {
    release = resolve;
  });
  const ids = [];
  for (let index = 0; index < 6; index += 1) {
    ids.push(client.send("nav.reload", tab.tabId));
  }
  await flush();
  const refused = client.ws.replies().filter((reply) => reply.error?.code === "limit");
  assert.equal(refused.length, 2, "1 running + 3 queued, the rest refused");
  release();
  engine.gate = null;
  await flush();
  await flush();
  const okIds = client.ws.replies().filter((reply) => reply.ok && ids.includes(reply.id)).map((reply) => reply.id);
  assert.deepEqual(okIds, ids.slice(0, 4));
});

test("the socket limit refuses extra sockets with a retry close code", () => {
  const { connect, stream } = rig({ maxSockets: 2 });
  connect();
  connect();
  const third = connect();
  assert.equal(third.conn, null);
  assert.deepEqual(third.ws.closes[0], { code: 1013, reason: "too many browser connections" });
  assert.equal(stream.stats().sockets, 2);
  assert.equal(stream.stats().refused, 1);
});

test("a closed socket frees its slot, session, timers and listeners", async () => {
  const { engine, clock, connect, stream } = rig();
  const client = connect();
  const tab = await openTab(client);
  engine.frame(client.owner, tab.tabId);
  engine.frame(client.owner, tab.tabId);
  assert.ok(clock.timers > 0);
  client.ws.emit("close");
  await flush();
  assert.equal(engine.callsOf("dispose").length, 1);
  assert.equal(clock.timers, 0);
  assert.equal(client.ws.listeners("message"), 0);
  assert.equal(stream.stats().sockets, 0);

  const sent = client.ws.texts.length + client.ws.binaries.length;
  client.ws.emit("message", JSON.stringify({ v: 1, id: "late", op: "tab.open", args: {} }), false);
  engine.emit(client.owner, { type: "tab.closed", tabId: tab.tabId });
  client.ws.emit("close");
  await flush();
  assert.equal(client.ws.texts.length + client.ws.binaries.length, sent, "nothing is sent after close");
  assert.equal(engine.callsOf("dispose").length, 1, "dispose runs once");
  assert.ok(connect().conn, "the slot is free again");
});

test("a socket error closes and disposes the connection", async () => {
  const { engine, connect, stream } = rig({ log: () => {} });
  const client = connect();
  await openTab(client);
  client.ws.emit("error", new Error("boom"));
  await flush();
  assert.equal(client.ws.closes[0].code, 1011);
  assert.equal(engine.callsOf("dispose").length, 1);
  assert.equal(stream.stats().sockets, 0);
});

test("a command that finishes after the socket closed sends nothing", async () => {
  const { engine, connect } = rig();
  const client = connect();
  const tab = await openTab(client);
  let release = () => {};
  engine.gate = new Promise((resolve) => {
    release = resolve;
  });
  client.send("nav.reload", tab.tabId);
  client.send("nav.reload", tab.tabId);
  client.ws.emit("close");
  const sent = client.ws.texts.length;
  release();
  engine.gate = null;
  await flush();
  await flush();
  assert.equal(client.ws.texts.length, sent);
  assert.equal(engine.callsOf("reload").length, 1, "the queued second command never ran");
});

test("disable closes every socket, shuts the engine down and refuses new sockets until enable", async () => {
  const { engine, connect, stream } = rig();
  const a = connect();
  const b = connect();
  await openTab(a);
  await stream.disable();
  assert.equal(a.ws.closes[0].code, 1001);
  assert.equal(b.ws.closes[0].code, 1001);
  assert.equal(engine.shutdowns, 1);
  assert.equal(engine.callsOf("dispose").length, 2);
  assert.equal(stream.stats().sockets, 0);
  assert.equal(stream.stats().enabled, false);

  const late = connect();
  assert.equal(late.conn, null);
  assert.equal(late.ws.closes[0].reason, "browser is disabled");

  assert.equal(stream.enable(), true);
  assert.ok(connect().conn);
});

test("shutdown stops everything and enable no longer works", async () => {
  const { engine, clock, connect, stream } = rig();
  const client = connect();
  const tab = await openTab(client);
  engine.frame(client.owner, tab.tabId);
  await stream.shutdown();
  assert.equal(client.ws.closes[0].code, 1001);
  assert.equal(engine.shutdowns, 1);
  assert.equal(clock.timers, 0);
  assert.equal(stream.enable(), false);
  assert.equal(connect().conn, null);
});

test("an engine that refuses a session closes the socket", () => {
  const { engine, connect, stream } = rig({ log: () => {} });
  engine.failOpenSession = true;
  const client = connect();
  assert.equal(client.conn, null);
  assert.equal(client.ws.closes[0].code, 1011);
  assert.equal(stream.stats().sockets, 0);
});

test("a send failure drops the connection", async () => {
  const { engine, connect } = rig();
  const client = connect();
  const tab = await openTab(client);
  client.ws.send = () => {
    throw new Error("EPIPE");
  };
  engine.frame(client.owner, tab.tabId);
  await flush();
  assert.equal(client.ws.closes[0].code, 1011);
  assert.equal(engine.callsOf("dispose").length, 1);
});

test("tab.close closes only the own tab and ends its stream", async () => {
  const { engine, connect } = rig();
  const client = connect();
  const tab = await openTab(client);
  engine.frame(client.owner, tab.tabId);
  engine.frame(client.owner, tab.tabId);
  const reply = await client.call("tab.close", tab.tabId);
  assert.equal(reply.ok, true);
  assert.equal(client.conn.stats().tabs, 0);
  assert.equal(client.conn.stats().hasPending, false);
  assert.equal(client.conn.stats().inflight, null);
  const again = await client.call("tab.close", tab.tabId);
  assert.equal(again.error.code, "not-found");
});
