#!/usr/bin/env node
// @ts-nocheck Plain Node script run by `hc run`, not mod code (no Node types in this repo).
// DAP bridge: a Debug Adapter Protocol server for Node scripts, served on 127.0.0.1 (a free port).
// It runs `node --inspect-brk=127.0.0.1:0 <program>` and translates DAP to the Node inspector (CDP over
// WebSocket), so a mod needs only net.connect and the framing in shared/debug-core.js.
// Usage: node dap-bridge.mjs [<port-file>]
// - Prints DAP_BRIDGE_PORT=<n> and writes {port, pid} to <port-file>.
// - One debug session per client connection. The bridge exits when the client disconnects, or after IDLE_MS with no client.
// - launch: { program, args?, cwd?, env?, stopOnEntry?, runtimeExecutable?, runtimeArgs? }. attach: { port, host? }.
import net from "node:net";
import { spawn } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
let WebSocket;
try {
  ({ WebSocket } = await import("ws"));
} catch {
  const { createRequire } = await import("node:module");
  const req = createRequire(import.meta.url);
  ({ WebSocket } = req("/usr/local/lib/node_modules/ws"));
}

const IDLE_MS = 10 * 60 * 1000;
const START_MS = 15000;
const HEADER_END = "\r\n\r\n";
const THREAD = 1;
const portFile = process.argv[2];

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

const toPath = (/** @type {string} */ url) => {
  if (!url?.startsWith("file:")) {
    return undefined;
  }
  try {
    return fileURLToPath(url);
  } catch {
    return undefined;
  }
};

/** A CDP RemoteObject as the text DAP shows. @param {any} object */
function formatRemote(object) {
  if (!object) {
    return "undefined";
  }
  if (object.type === "undefined") {
    return "undefined";
  }
  if (object.subtype === "null") {
    return "null";
  }
  if (object.type === "string") {
    return JSON.stringify(object.value);
  }
  if (object.type === "object" || object.type === "function") {
    return object.description ?? object.className ?? object.type;
  }
  return object.unserializableValue ?? object.description ?? String(object.value);
}

class Session {
  /** @param {import("node:net").Socket} socket */
  constructor(socket) {
    this.socket = socket;
    this.seq = 1;
    this.cdpId = 1;
    /** @type {Map<number, {resolve: Function, reject: Function}>} */
    this.cdpPending = new Map();
    this.ws = null;
    this.child = null;
    this.attached = false;
    this.stopOnEntry = false;
    this.firstPause = true;
    this.stepping = false;
    this.pauseRequested = false;
    this.silentResume = false;
    this.frames = [];
    this.nextRef = 1;
    /** @type {Map<number, string>} */
    this.refs = new Map();
    /** @type {Map<string, string[]>} */
    this.breakpoints = new Map();
    this.finished = false;
    /** @type {Map<string, string>} */
    this.scriptUrls = new Map();
  }

  send(/** @type {any} */ msg) {
    if (!this.socket.destroyed) {
      this.socket.write(frame({ seq: this.seq++, ...msg }));
    }
  }

  event(/** @type {string} */ event, /** @type {any} */ body = {}) {
    this.send({ type: "event", event, body });
  }

  respond(/** @type {any} */ request, /** @type {any} */ body = {}) {
    this.send({ type: "response", request_seq: request.seq, command: request.command, success: true, body });
  }

  fail(/** @type {any} */ request, /** @type {string} */ message) {
    this.send({ type: "response", request_seq: request.seq, command: request.command, success: false, message });
  }

  cdp(/** @type {string} */ method, /** @type {any} */ params = {}) {
    return new Promise((resolve, reject) => {
      const id = this.cdpId++;
      this.cdpPending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  onCdpMessage(/** @type {string} */ text) {
    const msg = JSON.parse(text);
    if (msg.id !== undefined) {
      const waiter = this.cdpPending.get(msg.id);
      this.cdpPending.delete(msg.id);
      if (msg.error) {
        waiter?.reject(new Error(msg.error.message));
      } else {
        waiter?.resolve(msg.result);
      }
      return;
    }
    if (msg.method === "Debugger.scriptParsed") {
      this.scriptUrls.set(msg.params.scriptId, msg.params.url);
    } else if (msg.method === "Debugger.paused") {
      this.onPaused(msg.params);
    } else if (msg.method === "Debugger.resumed") {
      this.frames = [];
      if (!this.silentResume) {
        this.event("continued", { threadId: THREAD, allThreadsContinued: true });
      }
      this.silentResume = false;
    }
  }

  onPaused(/** @type {any} */ params) {
    this.frames = params.callFrames ?? [];
    this.refs.clear();
    const breakOnStart = this.firstPause && params.reason === "Break on start";
    this.firstPause = false;
    if (breakOnStart && !this.stopOnEntry) {
      this.silentResume = true;
      this.cdp("Debugger.resume").catch(() => {});
      return;
    }
    let reason = "breakpoint";
    if (breakOnStart) {
      reason = "entry";
    } else if (params.reason === "exception" || params.reason === "promiseRejection") {
      reason = "exception";
    } else if (this.stepping) {
      reason = "step";
    } else if (this.pauseRequested) {
      reason = "pause";
    }
    this.stepping = false;
    this.pauseRequested = false;
    this.event("stopped", { reason, threadId: THREAD, allThreadsStopped: true, preserveFocusHint: false });
  }

  ref(/** @type {string} */ objectId) {
    const id = this.nextRef++;
    this.refs.set(id, objectId);
    return id;
  }

  variable(/** @type {string} */ name, /** @type {any} */ object) {
    return {
      name,
      value: formatRemote(object),
      type: object?.type,
      variablesReference: object?.objectId && object.type !== "function" ? this.ref(object.objectId) : 0,
    };
  }

  async connect(/** @type {string} */ url) {
    this.ws = new WebSocket(url);
    this.ws.onmessage = (event) => this.onCdpMessage(String(event.data));
    this.ws.onclose = () => {
      if (this.attached) {
        this.end();
      }
    };
    await new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = () => reject(new Error(`cannot connect to the inspector at ${url}`));
    });
    await this.cdp("Runtime.enable");
    await this.cdp("Debugger.enable");
  }

  spawnProgram(/** @type {any} */ args) {
    const exec = args.runtimeExecutable || process.execPath;
    const child = spawn(exec, ["--inspect-brk=127.0.0.1:0", ...(args.runtimeArgs ?? []), args.program, ...(args.args ?? [])], {
      cwd: args.cwd || process.cwd(),
      env: { ...process.env, FORCE_COLOR: "0", NO_COLOR: "1", ...args.env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.child = child;
    child.stdout.on("data", (chunk) => this.event("output", { category: "stdout", output: String(chunk) }));
    child.on("exit", (code, signal) => {
      this.event("exited", { exitCode: code ?? (signal ? 1 : 0) });
      this.end();
    });
    return new Promise((resolve, reject) => {
      let text = "";
      const timer = setTimeout(() => reject(new Error("the Node inspector did not start")), START_MS);
      child.on("error", (error) => reject(error));
      child.on("exit", () => reject(new Error(`the program exited before the debugger attached:\n${text}`)));
      child.stderr.on("data", (chunk) => {
        const piece = String(chunk);
        const match = /Debugger listening on (ws:\/\/\S+)/.exec(text + piece);
        if (match && !text.includes(match[1])) {
          clearTimeout(timer);
          resolve(match[1]);
        }
        text += piece;
        if (/Waiting for the debugger to disconnect/.test(piece)) {
          // The program finished. Node exits once the inspector connection closes.
          this.ws?.close();
        } else if (!/Debugger listening|For help, see|Debugger attached/.test(piece)) {
          this.event("output", { category: "stderr", output: piece });
        }
      });
    });
  }

  async launch(/** @type {any} */ request) {
    const args = request.arguments ?? {};
    this.stopOnEntry = Boolean(args.stopOnEntry);
    if (request.command === "attach") {
      this.attached = true;
      const host = args.host || "127.0.0.1";
      const list = await (await fetch(`http://${host}:${args.port}/json/list`)).json();
      const url = list.find((/** @type {any} */ item) => item.webSocketDebuggerUrl)?.webSocketDebuggerUrl;
      if (!url) {
        throw new Error(`no inspector target at ${host}:${args.port}`);
      }
      this.firstPause = false;
      await this.connect(url);
    } else {
      if (!args.program) {
        throw new Error("launch needs a program");
      }
      await this.connect(await this.spawnProgram(args));
    }
    this.respond(request);
    this.event("initialized");
  }

  async setBreakpoints(/** @type {any} */ request) {
    const args = request.arguments;
    const path = args.source?.path;
    const wanted = args.breakpoints ?? args.lines?.map((/** @type {number} */ line) => ({ line })) ?? [];
    for (const id of this.breakpoints.get(path) ?? []) {
      await this.cdp("Debugger.removeBreakpoint", { breakpointId: id }).catch(() => {});
    }
    const ids = [];
    const result = [];
    for (const point of wanted) {
      const condition = point.logMessage
        ? `(console.log(${JSON.stringify(point.logMessage)}), false)`
        : point.condition;
      try {
        const set = await this.cdp("Debugger.setBreakpointByUrl", {
          lineNumber: point.line - 1,
          url: pathToFileURL(path).href,
          ...(condition ? { condition } : {}),
        });
        ids.push(set.breakpointId);
        result.push({ verified: true, line: (set.locations?.[0]?.lineNumber ?? point.line - 1) + 1, id: ids.length });
      } catch (error) {
        result.push({ verified: false, line: point.line, message: String(error.message) });
      }
    }
    this.breakpoints.set(path, ids);
    this.respond(request, { breakpoints: result });
  }

  async variables(/** @type {any} */ request) {
    const objectId = this.refs.get(request.arguments.variablesReference);
    if (!objectId) {
      return this.respond(request, { variables: [] });
    }
    const { result } = await this.cdp("Runtime.getProperties", { objectId, ownProperties: true });
    const variables = result
      .filter((/** @type {any} */ item) => item.name !== "__proto__")
      .map((/** @type {any} */ item) => item.value
        ? this.variable(item.name, item.value)
        : { name: item.name, value: item.get ? "(...)" : "undefined", variablesReference: 0 });
    this.respond(request, { variables });
  }

  async evaluate(/** @type {any} */ request) {
    const { expression, frameId } = request.arguments;
    const frame = frameId ? this.frames[frameId - 1] : null;
    const result = frame
      ? await this.cdp("Debugger.evaluateOnCallFrame", { callFrameId: frame.callFrameId, expression, objectGroup: "repl", includeCommandLineAPI: true })
      : await this.cdp("Runtime.evaluate", { expression, objectGroup: "repl", includeCommandLineAPI: true });
    if (result.exceptionDetails) {
      return this.fail(request, result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    }
    const shown = this.variable("", result.result);
    this.respond(request, { result: shown.value, type: shown.type, variablesReference: shown.variablesReference });
  }

  async handle(/** @type {any} */ request) {
    const args = request.arguments ?? {};
    switch (request.command) {
      case "initialize":
        return this.respond(request, {
          supportsConfigurationDoneRequest: true,
          supportsConditionalBreakpoints: true,
          supportsLogPoints: true,
          supportsEvaluateForHovers: true,
          supportsTerminateRequest: true,
          exceptionBreakpointFilters: [
            { filter: "uncaught", label: "Uncaught Exceptions", default: false },
            { filter: "all", label: "All Exceptions", default: false },
          ],
        });
      case "launch":
      case "attach":
        return await this.launch(request);
      case "setBreakpoints":
        return await this.setBreakpoints(request);
      case "setExceptionBreakpoints": {
        const filters = args.filters ?? [];
        await this.cdp("Debugger.setPauseOnExceptions", { state: filters.includes("all") ? "all" : filters.includes("uncaught") ? "uncaught" : "none" });
        return this.respond(request);
      }
      case "configurationDone":
        this.respond(request);
        return void await this.cdp("Runtime.runIfWaitingForDebugger");
      case "threads":
        return this.respond(request, { threads: [{ id: THREAD, name: "main" }] });
      case "stackTrace": {
        const stackFrames = this.frames.map((/** @type {any} */ item, index) => {
          const url = item.url || this.scriptUrls.get(item.location.scriptId) || "";
          const path = toPath(url);
          return {
            id: index + 1,
            name: item.functionName || "(anonymous)",
            line: item.location.lineNumber + 1,
            column: (item.location.columnNumber ?? 0) + 1,
            ...(url ? { source: { name: (path ?? url).split("/").pop(), ...(path ? { path } : {}) } } : {}),
            ...(url.startsWith("node:") ? { presentationHint: "subtle" } : {}),
          };
        });
        return this.respond(request, { stackFrames, totalFrames: stackFrames.length });
      }
      case "scopes": {
        const item = this.frames[args.frameId - 1];
        const scopes = (item?.scopeChain ?? [])
          .filter((/** @type {any} */ scope) => scope.type !== "global")
          .map((/** @type {any} */ scope) => ({
            name: scope.type[0].toUpperCase() + scope.type.slice(1),
            variablesReference: this.ref(scope.object.objectId),
            expensive: false,
          }));
        return this.respond(request, { scopes });
      }
      case "variables":
        return await this.variables(request);
      case "evaluate":
        return await this.evaluate(request);
      case "continue":
        this.respond(request, { allThreadsContinued: true });
        return void await this.cdp("Debugger.resume");
      case "next":
      case "stepIn":
      case "stepOut":
        this.stepping = true;
        this.respond(request);
        return void await this.cdp({ next: "Debugger.stepOver", stepIn: "Debugger.stepInto", stepOut: "Debugger.stepOut" }[request.command]);
      case "pause":
        this.pauseRequested = true;
        this.respond(request);
        return void await this.cdp("Debugger.pause");
      case "terminate":
      case "disconnect":
        this.respond(request);
        return this.end();
      default:
        return this.fail(request, `unsupported request: ${request.command}`);
    }
  }

  end() {
    if (this.finished) {
      return;
    }
    this.finished = true;
    this.event("terminated");
    if (!this.attached) {
      this.child?.kill();
    }
    try {
      this.ws?.close();
    } catch {
      // already closed
    }
    setTimeout(() => this.socket.end(), 50);
  }
}

let idleTimer = null;
let clients = 0;

function armIdle() {
  clearTimeout(idleTimer);
  if (!clients) {
    idleTimer = setTimeout(() => process.exit(0), IDLE_MS);
  }
}

const listener = net.createServer((socket) => {
  clients += 1;
  armIdle();
  const session = new Session(socket);
  socket.on("data", decoder((request) => {
    if (request.type === "request") {
      session.handle(request).catch((error) => session.fail(request, String(error?.message ?? error)));
    }
  }));
  socket.on("close", () => {
    clients -= 1;
    session.end();
    armIdle();
    if (!clients) {
      setTimeout(() => process.exit(0), 200);
    }
  });
  socket.on("error", () => {});
});
listener.listen(0, "127.0.0.1", () => {
  const { port } = /** @type {any} */ (listener.address());
  if (portFile) {
    mkdirSync(dirname(portFile), { recursive: true });
    writeFileSync(portFile, JSON.stringify({ port, pid: process.pid, at: Date.now() }));
  }
  console.log(`DAP_BRIDGE_PORT=${port}`);
  armIdle();
});
