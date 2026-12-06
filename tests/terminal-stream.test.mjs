import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { WebSocket, WebSocketServer } from "ws";
import {
  BATCH_BYTES,
  PAUSE_ABOVE,
  RESUME_BELOW,
  clampSize,
  createTerminalStreams,
  ensureSpawnHelperExecutable,
  parseControl,
  streamEnv,
} from "../web/server/terminal-stream.mjs";
import { resolveHc } from "../web/server/hc-path.mjs";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class FakeWs extends EventEmitter {
  constructor() {
    super();
    this.readyState = 1;
    this.bufferedAmount = 0;
    this.sent = [];
    this.closed = null;
    this.sendCallbacks = [];
  }
  send(data, options, callback) {
    if (typeof options === "function") {
      callback = options;
    }
    this.sent.push(data);
    if (callback) {
      this.sendCallbacks.push(callback);
    }
  }
  close(code, reason) {
    this.closed = { code, reason };
    this.readyState = 3;
    this.emit("close", code, reason);
  }
  get binary() {
    return Buffer.concat(this.sent.filter((item) => Buffer.isBuffer(item)));
  }
  get text() {
    return this.sent.filter((item) => typeof item === "string");
  }
}

function fakePty() {
  const term = {
    writes: [],
    resizes: [],
    killed: 0,
    pauses: 0,
    resumes: 0,
    dataHandler: null,
    exitHandler: null,
    onData: (handler) => { term.dataHandler = handler; },
    onExit: (handler) => { term.exitHandler = handler; },
    write: (data) => term.writes.push(Buffer.from(data)),
    resize: (cols, rows) => term.resizes.push([cols, rows]),
    kill: () => { term.killed += 1; },
    pause: () => { term.pauses += 1; },
    resume: () => { term.resumes += 1; },
  };
  return term;
}

function harness(options = {}) {
  const calls = [];
  const terms = [];
  const spawn = (file, args, opts) => {
    const term = fakePty();
    calls.push({ file, args, opts });
    terms.push(term);
    return term;
  };
  const streams = createTerminalStreams({ spawn, hcPath: "/bin/hc-fake", log: () => {}, ...options });
  return { streams, calls, terms };
}

test("clampSize and parseControl bound the size and ignore bad input", () => {
  assert.equal(clampSize(1000, 80), 500);
  assert.equal(clampSize(0, 80), 2);
  assert.equal(clampSize("abc", 80), 80);
  assert.deepEqual(parseControl('{"type":"resize","cols":100,"rows":9999}'), { type: "resize", cols: 100, rows: 500 });
  assert.equal(parseControl("not json"), null);
  assert.equal(parseControl('{"type":"other"}'), null);
  assert.equal(parseControl('{"type":"resize","cols":"x","rows":3}'), null);
});

test("streamEnv strips HERDR_* and HC_TERMINAL_ID and sets the terminal type", () => {
  const env = streamEnv({ HERDR_PANE: "1", HERDR_X: "2", HC_TERMINAL_ID: "t1", PATH: "/bin", LANG: "C" });
  assert.equal(env.HERDR_PANE, undefined);
  assert.equal(env.HERDR_X, undefined);
  assert.equal(env.HC_TERMINAL_ID, undefined);
  assert.equal(env.PATH, "/bin");
  assert.equal(env.TERM, "xterm-256color");
  assert.equal(env.COLORTERM, "truecolor");
  assert.equal(env.LANG, "en_US.UTF-8");
  assert.equal(streamEnv({ LANG: "de_DE.UTF-8" }).LANG, "de_DE.UTF-8");
});

test("attach spawns hc attach with the clamped size and a clean env", async () => {
  const { streams, calls } = harness();
  const ws = new FakeWs();
  await streams.attach(ws, { address: "t7", cols: 1000, rows: 1 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].file, "/bin/hc-fake");
  assert.deepEqual(calls[0].args, ["attach", "--history", "200", "t7"]);
  assert.equal(calls[0].opts.cols, 500);
  assert.equal(calls[0].opts.rows, 2);
  assert.equal(calls[0].opts.encoding, null);
  assert.equal(calls[0].opts.env.HC_TERMINAL_ID, undefined);
  assert.equal(streams.size, 1);
});

test("attach refuses a bad address without spawning", async () => {
  const { streams, calls } = harness();
  const ws = new FakeWs();
  await streams.attach(ws, { address: "--all", cols: 80, rows: 24 });
  assert.equal(calls.length, 0);
  assert.equal(ws.closed.code, 1008);
});

test("binary input is written to the pty and text resize is clamped", async () => {
  const { streams, terms } = harness();
  const ws = new FakeWs();
  await streams.attach(ws, { address: "t7", cols: 80, rows: 24 });
  ws.emit("message", Buffer.from("stty size\r"), true);
  ws.emit("message", Buffer.from('{"type":"resize","cols":100,"rows":30}'), false);
  ws.emit("message", Buffer.from('{"type":"resize","cols":9999,"rows":0}'), false);
  ws.emit("message", Buffer.from("garbage"), false);
  assert.equal(terms[0].writes.map(String).join(""), "stty size\r");
  assert.deepEqual(terms[0].resizes, [[100, 30], [500, 2]]);
});

test("output is batched into one binary message per 8 ms window", async () => {
  const { streams, terms } = harness();
  const ws = new FakeWs();
  await streams.attach(ws, { address: "t7", cols: 80, rows: 24 });
  terms[0].dataHandler(Buffer.from("he"));
  terms[0].dataHandler("llo");
  assert.equal(ws.sent.length, 0);
  await wait(40);
  assert.equal(ws.sent.length, 1);
  assert.equal(ws.binary.toString(), "hello");
});

test("output of 64 KiB or more flushes at once in 64 KiB messages", async () => {
  const { streams, terms } = harness();
  const ws = new FakeWs();
  await streams.attach(ws, { address: "t7", cols: 80, rows: 24 });
  terms[0].dataHandler(Buffer.alloc(BATCH_BYTES + 10, 97));
  assert.equal(ws.sent.length, 2);
  assert.equal(ws.sent[0].length, BATCH_BYTES);
  assert.equal(ws.sent[1].length, 10);
});

test("pty exit flushes output, sends exit with the code and closes with 1000", async () => {
  const { streams, terms } = harness();
  const ws = new FakeWs();
  await streams.attach(ws, { address: "t7", cols: 80, rows: 24 });
  terms[0].dataHandler(Buffer.from("bye"));
  terms[0].exitHandler({ exitCode: 3 });
  assert.equal(ws.binary.toString(), "bye");
  assert.deepEqual(ws.text.map((item) => JSON.parse(item)), [{ type: "exit", code: 3 }]);
  assert.equal(ws.closed.code, 1000);
  assert.equal(streams.size, 0);
});

test("backpressure pauses the pty above 1 MiB and resumes below 256 KiB", async () => {
  const { streams, terms } = harness();
  const ws = new FakeWs();
  await streams.attach(ws, { address: "t7", cols: 80, rows: 24 });
  ws.bufferedAmount = PAUSE_ABOVE + 1;
  terms[0].dataHandler(Buffer.alloc(BATCH_BYTES, 97));
  assert.equal(terms[0].pauses, 1);
  ws.bufferedAmount = RESUME_BELOW + 1;
  ws.sendCallbacks.splice(0).forEach((callback) => callback());
  assert.equal(terms[0].resumes, 0);
  ws.bufferedAmount = RESUME_BELOW - 1;
  terms[0].dataHandler(Buffer.alloc(BATCH_BYTES, 98));
  ws.sendCallbacks.splice(0).forEach((callback) => callback());
  assert.equal(terms[0].resumes, 1);
  assert.equal(terms[0].pauses, 1);
});

test("socket close kills the pty and drops the stream", async () => {
  const { streams, terms } = harness();
  const ws = new FakeWs();
  await streams.attach(ws, { address: "t7", cols: 80, rows: 24 });
  terms[0].dataHandler(Buffer.from("late"));
  ws.close(1001);
  assert.equal(terms[0].killed, 1);
  assert.equal(streams.size, 0);
  await wait(30);
  assert.equal(ws.sent.length, 0);
});

test("socket error also kills the pty", async () => {
  const { streams, terms } = harness();
  const ws = new FakeWs();
  await streams.attach(ws, { address: "t7", cols: 80, rows: 24 });
  ws.emit("error", new Error("boom"));
  assert.equal(terms[0].killed, 1);
  assert.equal(streams.size, 0);
});

test("closeAll kills every pty and closes every socket", async () => {
  const { streams, terms } = harness();
  const sockets = [new FakeWs(), new FakeWs()];
  for (const ws of sockets) {
    await streams.attach(ws, { address: "t7", cols: 80, rows: 24 });
  }
  streams.closeAll();
  assert.deepEqual(terms.map((term) => term.killed), [1, 1]);
  assert.deepEqual(sockets.map((ws) => ws.closed.code), [1001, 1001]);
  assert.equal(streams.size, 0);
});

test("the stream cap closes extra sockets with 1013", async () => {
  const { streams, calls } = harness({ maxStreams: 1 });
  await streams.attach(new FakeWs(), { address: "t7", cols: 80, rows: 24 });
  const extra = new FakeWs();
  await streams.attach(extra, { address: "t8", cols: 80, rows: 24 });
  assert.equal(extra.closed.code, 1013);
  assert.equal(calls.length, 1);
});

test("a failing spawn closes the socket with 1011 and logs", async () => {
  const logs = [];
  const streams = createTerminalStreams({
    spawn: () => { throw new Error("no pty"); },
    hcPath: "/bin/hc-fake",
    log: (message) => logs.push(message),
  });
  const ws = new FakeWs();
  await streams.attach(ws, { address: "t7", cols: 80, rows: 24 });
  assert.equal(ws.closed.code, 1011);
  assert.match(logs[0], /no pty/u);
  assert.equal(streams.size, 0);
});

test("messages that arrive before the spawn finishes are replayed", async () => {
  const term = fakePty();
  const streams = createTerminalStreams({
    spawn: () => term,
    hcPath: "/bin/hc-fake",
    log: () => {},
  });
  const ws = new FakeWs();
  const pending = streams.attach(ws, { address: "t7", cols: 80, rows: 24 });
  ws.emit("message", Buffer.from("x"), true);
  await pending;
  assert.equal(term.writes.map(String).join(""), "x");
});

// Real hc attach under node-pty, through a real WebSocket.
const hc = resolveHc();
const execFileAsync = promisify(execFile);
const hcAvailable = await execFileAsync(hc, ["ls"], { timeout: 10_000 }).then(() => true, () => false);

test("real hc attach: input, size 24x80, resize to 30x100", { skip: !hcAvailable && "hc not available", timeout: 60_000 }, async () => {
  const name = `plt-test-${process.pid}`;
  const env = { ...process.env };
  delete env.HC_TERMINAL_ID;
  await execFileAsync(hc, ["run", "--bg", "--no-parent", "--name", name, "--", "/bin/zsh", "-f"], { env });
  let client = null;
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  const streams = createTerminalStreams({ hcPath: hc });
  try {
    await new Promise((resolve) => server.once("listening", resolve));
    server.on("connection", (ws) => {
      streams.attach(ws, { address: name, cols: 80, rows: 24 });
    });
    client = new WebSocket(`ws://127.0.0.1:${server.address().port}/`);
    client.binaryType = "nodebuffer";
    let output = "";
    client.on("message", (data, isBinary) => {
      if (isBinary) {
        output += data.toString("utf8");
      }
    });
    await new Promise((resolve, reject) => {
      client.once("open", resolve);
      client.once("error", reject);
    });
    const waitFor = async (pattern, label) => {
      for (let i = 0; i < 100; i += 1) {
        if (pattern.test(output)) {
          return;
        }
        await wait(100);
      }
      assert.fail(`${label}: no ${pattern} in ${JSON.stringify(output.slice(-300))}`);
    };
    await waitFor(/%/u, "prompt");
    output = "";
    client.send(Buffer.from("stty size\r"), { binary: true });
    await waitFor(/\b24 80\b/u, "initial size");
    output = "";
    client.send(JSON.stringify({ type: "resize", cols: 100, rows: 30 }));
    await wait(200);
    client.send(Buffer.from("stty size\r"), { binary: true });
    await waitFor(/\b30 100\b/u, "resized size");
    client.close();
    await wait(300);
    assert.equal(streams.size, 0);
    // the terminal stays live after the viewer is killed
    const live = JSON.parse((await execFileAsync(hc, ["ls"], { env })).stdout).terminals.find((term) => term.name === name);
    assert.equal(live?.state, "live");
  } finally {
    streams.closeAll();
    client?.terminate();
    server.close();
    await execFileAsync(hc, ["kill", name], { env }).catch(() => {});
    await wait(500);
    await execFileAsync(hc, ["rm", name], { env }).catch(() => {});
  }
  const left = JSON.parse((await execFileAsync(hc, ["ls"], { env })).stdout).terminals.filter((term) => term.name === name);
  assert.deepEqual(left, []);
});

test("ensureSpawnHelperExecutable restores the execute bit on the prebuilt helper", async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, statSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const path = await import("node:path");
  const dir = mkdtempSync(path.join(tmpdir(), "pty-pkg-"));
  const helperDir = path.join(dir, "prebuilds", `${process.platform}-${process.arch}`);
  mkdirSync(helperDir, { recursive: true });
  const helper = path.join(helperDir, "spawn-helper");
  writeFileSync(helper, "#!/bin/sh\n", { mode: 0o644 });
  ensureSpawnHelperExecutable(dir);
  assert.equal(statSync(helper).mode & 0o111, 0o111);
});
