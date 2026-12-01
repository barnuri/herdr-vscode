#!/usr/bin/env node
// @ts-nocheck Plain Node script run by `hc run`, not mod code (no Node types in this repo).
// LSP bridge: runs one language server over stdio and serves it on 127.0.0.1 (a free port) to any number
// of mod clients. Usage: node lsp-bridge.mjs <port-file> <cmd> [args...] [-- <fallback cmd> [args...]]
// - Prints LSP_BRIDGE_PORT=<n> and writes {port, pid} to <port-file>.
// - Remaps request ids per client, answers the first initialize from the server and later ones from cache,
//   sends server notifications (diagnostics) to every client, answers server requests itself.
// - Exits when the server exits, or after IDLE_MS with no client.
import net from "node:net";
import { spawn } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const IDLE_MS = 10 * 60 * 1000;
const HEADER_END = "\r\n\r\n";
const [portFile, ...rest] = process.argv.slice(2);
const split = rest.indexOf("--");
const primary = split < 0 ? rest : rest.slice(0, split);
const fallback = split < 0 ? [] : rest.slice(split + 1);

/** @param {(msg: any) => void} onMessage */
function decoder(onMessage) {
  let buffer = Buffer.alloc(0);
  return (/** @type {Buffer} */ chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const headerEnd = buffer.indexOf(HEADER_END);
      if (headerEnd < 0) {
        return;
      }
      const length = Number(/content-length:\s*(\d+)/i.exec(buffer.subarray(0, headerEnd).toString())?.[1] ?? -1);
      const start = headerEnd + HEADER_END.length;
      if (length < 0) {
        buffer = buffer.subarray(start);
        continue;
      }
      if (buffer.length < start + length) {
        return;
      }
      const body = buffer.subarray(start, start + length).toString();
      buffer = buffer.subarray(start + length);
      try {
        onMessage(JSON.parse(body));
      } catch {
        // skip a broken frame
      }
    }
  };
}

const frame = (/** @type {any} */ msg) => {
  const body = JSON.stringify(msg);
  return `Content-Length: ${Buffer.byteLength(body)}${HEADER_END}${body}`;
};

function start(/** @type {string[]} */ cmd, /** @type {boolean} */ last) {
  const child = spawn(cmd[0], cmd.slice(1), { stdio: ["pipe", "pipe", "inherit"] });
  child.on("error", (error) => {
    if (!last && /** @type {any} */ (error).code === "ENOENT" && fallback.length) {
      console.error(`${cmd[0]} not found, trying ${fallback.join(" ")}`);
      server = start(fallback, true);
      return;
    }
    console.error(String(error));
    process.exit(1);
  });
  child.on("exit", (code) => {
    if (server === child) {
      console.error(`server exited ${code}`);
      process.exit(code ?? 0);
    }
  });
  child.stdout.on("data", decoder(fromServer));
  return child;
}

let server = start(primary, !fallback.length);
let nextId = 1;
let initResult = null;
/** @type {Array<{client: any, id: any}>} */
let initWaiters = [];
/** @type {Map<number, {client: any, id: any}>} */
const pending = new Map();
/** @type {Set<any>} */
const clients = new Set();
let idleTimer = null;

const toServer = (/** @type {any} */ msg) => server.stdin.write(frame(msg));

function fromServer(/** @type {any} */ msg) {
  if (msg.id !== undefined && msg.method) {
    // A server request (workspace/configuration, registerCapability, progress): answer it here.
    const result = msg.method === "workspace/configuration" ? (msg.params?.items ?? []).map(() => null) : null;
    toServer({ jsonrpc: "2.0", id: msg.id, result });
    return;
  }
  if (msg.id !== undefined) {
    const owner = pending.get(msg.id);
    pending.delete(msg.id);
    if (owner?.id === "init") {
      initResult = msg.result;
      toServer({ jsonrpc: "2.0", method: "initialized", params: {} });
      for (const waiter of initWaiters) {
        waiter.client.write(frame({ ...msg, id: waiter.id }));
      }
      initWaiters = [];
      return;
    }
    if (owner && !owner.client.destroyed) {
      owner.client.write(frame({ ...msg, id: owner.id }));
    }
    return;
  }
  for (const client of clients) {
    client.write(frame(msg));
  }
}

function fromClient(/** @type {any} */ client, /** @type {any} */ msg) {
  if (msg.method === "initialize") {
    if (initResult) {
      client.write(frame({ jsonrpc: "2.0", id: msg.id, result: initResult }));
    } else {
      initWaiters.push({ client, id: msg.id });
      if (initWaiters.length === 1) {
        const id = nextId++;
        pending.set(id, { client, id: "init" });
        toServer({ ...msg, id });
      }
    }
    return;
  }
  if (msg.method === "initialized" || msg.method === "shutdown" || msg.method === "exit") {
    return;
  }
  if (msg.id !== undefined) {
    const id = nextId++;
    pending.set(id, { client, id: msg.id });
    toServer({ ...msg, id });
    return;
  }
  toServer(msg);
}

function armIdle() {
  clearTimeout(idleTimer);
  if (!clients.size) {
    idleTimer = setTimeout(() => {
      server.kill();
      process.exit(0);
    }, IDLE_MS);
  }
}

const listener = net.createServer((client) => {
  clients.add(client);
  armIdle();
  client.on("data", decoder((msg) => fromClient(client, msg)));
  client.on("close", () => {
    clients.delete(client);
    armIdle();
  });
  client.on("error", () => clients.delete(client));
});
listener.listen(0, "127.0.0.1", () => {
  const { port } = /** @type {any} */ (listener.address());
  if (portFile) {
    mkdirSync(dirname(portFile), { recursive: true });
    writeFileSync(portFile, JSON.stringify({ port, pid: process.pid, at: Date.now() }));
  }
  console.log(`LSP_BRIDGE_PORT=${port}`);
  armIdle();
});
