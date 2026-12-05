import { toggleBreakpoint } from "./editor-capability-core.js";

const HEADER_END = "\r\n\r\n";

/** @typedef {{ seq: number, type: "request" | "event", command?: string, event?: string, arguments?: unknown, body?: unknown, success?: boolean, message?: string, request_seq?: number }} DapMessage */
/** @typedef {{ id: number, command: string, phase: string, threads: unknown[], stackFrames: unknown[], variables: Record<number, unknown[]> }} DebugSession */

/** @param {Uint8Array | ArrayBuffer} value */
const bytesOf = (value) => value instanceof Uint8Array ? value : new Uint8Array(value);

/** @param {string} text */
export function utf8Bytes(text) {
  return Uint8Array.from(unescape(encodeURIComponent(String(text))).split("").map((char) => char.charCodeAt(0)));
}

/** @param {Uint8Array} bytes */
export function utf8Text(bytes) {
  return decodeURIComponent(Array.from(bytes, (byte) => `%${byte.toString(16).padStart(2, "0")}`).join(""));
}

/** @param {unknown} message */
export function encodeDapMessage(message) {
  const body = JSON.stringify(message);
  return `Content-Length: ${utf8Bytes(body).length}${HEADER_END}${body}`;
}

export class DapDecoder {
  constructor() {
    /** @type {Uint8Array} */
    this.buffer = new Uint8Array(0);
  }

  /** @param {Uint8Array | ArrayBuffer | string} chunk @returns {DapMessage[]} */
  push(chunk) {
    const next = typeof chunk === "string" ? utf8Bytes(chunk) : bytesOf(chunk);
    const buffer = new Uint8Array(this.buffer.length + next.length);
    buffer.set(this.buffer);
    buffer.set(next, this.buffer.length);
    this.buffer = buffer;
    /** @type {DapMessage[]} */
    const messages = [];
    for (;;) {
      const end = headerEnd(this.buffer);
      if (end < 0) {
        return messages;
      }
      const header = utf8Text(this.buffer.slice(0, end));
      const length = /Content-Length:\s*(\d+)/i.exec(header);
      const bodyStart = end + HEADER_END.length;
      if (!length) {
        this.buffer = this.buffer.slice(bodyStart);
        continue;
      }
      const bodyEnd = bodyStart + Number(length[1]);
      if (this.buffer.length < bodyEnd) {
        return messages;
      }
      try {
        messages.push(/** @type {DapMessage} */ (JSON.parse(utf8Text(this.buffer.slice(bodyStart, bodyEnd)))));
      } catch {
        // Skip malformed frames so later messages remain usable.
      }
      this.buffer = this.buffer.slice(bodyEnd);
    }
  }
}

/** @param {Uint8Array} bytes */
function headerEnd(bytes) {
  for (let index = 0; index + 3 < bytes.length; index += 1) {
    if (bytes[index] === 13 && bytes[index + 1] === 10 && bytes[index + 2] === 13 && bytes[index + 3] === 10) {
      return index;
    }
  }
  return -1;
}

/** @param {number} seq @param {string} command @param {Record<string, unknown>} arguments_ */
export const dapRequest = (seq, command, arguments_) => ({ seq, type: "request", command, arguments: arguments_ });

/** @param {number} id @returns {DebugSession} */
export const createDebugSession = (id) => ({ id, command: "", phase: "inactive", threads: [], stackFrames: [], variables: {} });

/** @param {string} text */
export function parseLaunchConfigurations(text) {
  const withoutComments = String(text).replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
  const data = JSON.parse(withoutComments.replace(/,\s*([}\]])/g, "$1"));
  return Array.isArray(data.configurations) ? data.configurations : [];
}

/** @param {number} seq @param {string} mode @param {Record<string, unknown>} configuration */
export const launchOrAttachRequest = (seq, mode, configuration) => dapRequest(seq, mode === "attach" ? "attach" : "launch", configuration);

/** @param {number} seq @param {string} sourcePath @param {Array<{line: number, condition?: string, logMessage?: string}>} points */
export const setBreakpointsRequest = (seq, sourcePath, points) => dapRequest(seq, "setBreakpoints", {
  source: { path: sourcePath },
  breakpoints: points.map((point) => ({ line: point.line, condition: point.condition, logMessage: point.logMessage })),
});

/** @param {number} seq @param {number} threadId @param {number | null} granularity */
export const stepRequest = (seq, threadId, granularity = null) => dapRequest(seq, granularity === null ? "continue" : granularity, {
  threadId,
  ...(granularity ? { granularity } : {}),
});

/** @param {number} seq @param {number} threadId */
export const stackTraceRequest = (seq, threadId) => dapRequest(seq, "stackTrace", { threadId });

/** @param {number} seq @param {number} variablesReference */
export const variablesRequest = (seq, variablesReference) => dapRequest(seq, "variables", { variablesReference });

/** @param {number} seq @param {string} expression @param {number} [frameId] */
export const evaluateRequest = (seq, expression, frameId) => dapRequest(seq, "evaluate", { expression, ...(frameId ? { frameId } : {}), context: "watch" });

/** @param {DebugSession} session @param {DapMessage} message @returns {DebugSession} */
export function reduceDebugSession(session, message) {
  if (message.type === "event" && message.event === "initialized") {
    return { ...session, phase: "initialized" };
  }
  if (message.type === "event" && message.event === "stopped") {
    return { ...session, phase: "stopped" };
  }
  if (message.type === "event" && message.event === "continued") {
    return { ...session, phase: "running" };
  }
  if (message.type === "event" && message.event === "terminated") {
    return { ...session, phase: "terminated" };
  }
  if (message.type !== "response" && message.type !== "request") {
    return session;
  }
  const body = /** @type {any} */ (message.body ?? {});
  if (Array.isArray(body.threads)) {
    return { ...session, threads: body.threads };
  }
  if (Array.isArray(body.stackFrames)) {
    return { ...session, stackFrames: body.stackFrames };
  }
  if (Array.isArray(body.variables) && body.variablesReference) {
    return { ...session, variables: { ...session.variables, [body.variablesReference]: body.variables } };
  }
  return session;
}

export const DEBUG_COMMANDS = Object.freeze([
  { id: "debug.start", title: "Start Debugging" },
  { id: "debug.stop", title: "Stop Debugging" },
  { id: "debug.continue", title: "Continue" },
  { id: "debug.pause", title: "Pause" },
  { id: "debug.stepOver", title: "Step Over" },
  { id: "debug.stepInto", title: "Step Into" },
  { id: "debug.stepOut", title: "Step Out" },
  { id: "debug.restart", title: "Restart Debugging" },
]);

/** Breakpoint toggled by command. Same list shape as editor-capability-core.js. @param {any[]} breakpoints @param {string} path @param {number} line */
export const toggleLineBreakpoint = (breakpoints, path, line) => toggleBreakpoint(breakpoints, { path, line, kind: "line", condition: undefined });

/** The DAP source breakpoints of one file: enabled ones only, a conditional breakpoint keeps its condition, a logpoint its message. @param {any[]} breakpoints @param {string} path */
export const breakpointPoints = (breakpoints, path) => breakpoints
  .filter((item) => item.path === path && item.enabled !== false)
  .map((item) => ({
    line: item.line,
    ...(item.kind === "conditional" && item.condition ? { condition: item.condition } : {}),
    ...(item.kind === "logpoint" && item.condition ? { logMessage: item.condition } : {}),
  }));

/** Toolbar buttons and whether each one works in this phase. @param {string} phase */
export function debugToolbar(phase) {
  const live = phase === "initialized" || phase === "running" || phase === "stopped";
  const enabled = {
    "debug.start": !live,
    "debug.stop": live,
    "debug.restart": live,
    "debug.continue": phase === "stopped",
    "debug.pause": phase === "running",
    "debug.stepOver": phase === "stopped",
    "debug.stepInto": phase === "stopped",
    "debug.stepOut": phase === "stopped",
  };
  return DEBUG_COMMANDS.map((command) => ({ ...command, enabled: enabled[/** @type {keyof typeof enabled} */ (command.id)] }));
}

/** @param {any[]} frames */
export const stackRows = (frames) => frames.map((frame) => ({
  id: frame.id,
  label: `${frame.name}  ${frame.source?.name ?? "?"}:${frame.line}`,
  path: frame.source?.path,
  line: frame.line,
}));

/** @param {any[]} variables */
export const variableRows = (variables) => variables.map((item) => ({
  name: item.name,
  value: item.value,
  type: item.type,
  expandable: Boolean(item.variablesReference),
  reference: item.variablesReference || 0,
}));

/**
 * A DAP client over any byte transport: write(text) sends, feed(chunk) receives. It keeps the session, the
 * debug console and the breakpoints sent, and drives start, breakpoints, stepping, stack, variables and evaluate.
 */
export class DapClient {
  /** @param {(text: string) => void} write */
  constructor(write) {
    this.write = write;
    this.decoder = new DapDecoder();
    this.seq = 1;
    /** @type {Map<number, {resolve: Function, reject: Function}>} */
    this.pending = new Map();
    /** @type {Array<{phase: string, resolve: Function, reject: Function}>} */
    this.phaseWaiters = [];
    this.session = createDebugSession(1);
    /** @type {Array<{kind: "out" | "err" | "input" | "result" | "error", text: string}>} */
    this.console = [];
    this.threadId = 1;
    this.stopReason = "";
    /** @type {Set<string>} */
    this.syncedPaths = new Set();
    /** @type {(() => void) | undefined} Called after every message the client handled. */
    this.onUpdate = undefined;
  }

  /** @param {Uint8Array | ArrayBuffer | string} chunk */
  feed(chunk) {
    for (const message of this.decoder.push(chunk)) {
      this.receive(message);
    }
  }

  /** @param {DapMessage} message */
  receive(message) {
    if (message.type === /** @type {string} */ ("response")) {
      const waiter = this.pending.get(/** @type {number} */ (message.request_seq));
      this.pending.delete(/** @type {number} */ (message.request_seq));
      if (message.success === false) {
        waiter?.reject(new Error(message.message ?? "request failed"));
      } else {
        waiter?.resolve(message.body ?? {});
      }
      return;
    }
    const body = /** @type {any} */ (message.body ?? {});
    if (message.event === "output") {
      this.console.push({ kind: body.category === "stderr" ? "err" : "out", text: String(body.output ?? "") });
    } else if (message.event === "stopped") {
      this.threadId = body.threadId ?? this.threadId;
      this.stopReason = body.reason ?? "";
    }
    this.session = reduceDebugSession(this.session, message);
    this.settlePhase();
    this.onUpdate?.();
  }

  settlePhase() {
    const { phase } = this.session;
    this.phaseWaiters = this.phaseWaiters.filter((waiter) => {
      if (phase === waiter.phase) {
        waiter.resolve(this.session);
        return false;
      }
      if (phase === "terminated") {
        waiter.reject(new Error("the debug session ended"));
        return false;
      }
      return true;
    });
  }

  /** @param {string} phase @returns {Promise<DebugSession>} */
  waitForPhase(phase) {
    return new Promise((resolve, reject) => {
      this.phaseWaiters.push({ phase, resolve, reject });
      this.settlePhase();
    });
  }

  /** @param {string} command @param {Record<string, unknown>} [arguments_] @returns {Promise<any>} */
  request(command, arguments_ = {}) {
    const seq = this.seq++;
    return new Promise((resolve, reject) => {
      this.pending.set(seq, { resolve, reject });
      this.write(encodeDapMessage(dapRequest(seq, command, arguments_)));
    });
  }

  /** Send every file's breakpoints, and an empty list for a file that lost its last one. @param {any[]} breakpoints */
  async syncBreakpoints(breakpoints) {
    const paths = new Set(breakpoints.map((item) => item.path));
    const result = [];
    for (const path of new Set([...paths, ...this.syncedPaths])) {
      const body = await this.request("setBreakpoints", { source: { path }, breakpoints: breakpointPoints(breakpoints, path) });
      result.push(...(body.breakpoints ?? []).map((/** @type {any} */ item) => ({ ...item, path })));
    }
    this.syncedPaths = paths;
    return result;
  }

  /** Initialize, launch or attach, send the breakpoints, then run. @param {Record<string, unknown>} configuration @param {any[]} [breakpoints] */
  async start(configuration, breakpoints = []) {
    this.session = { ...createDebugSession(1), command: String(configuration.request ?? "launch") };
    const { request: mode = "launch", ...launchArguments } = configuration;
    await this.request("initialize", { adapterID: "herdr-vscode", linesStartAt1: true, columnsStartAt1: true, pathFormat: "path" });
    const launched = this.request(mode === "attach" ? "attach" : "launch", launchArguments);
    launched.catch(() => {});
    const initialized = this.waitForPhase("initialized");
    initialized.catch(() => {});
    await Promise.race([initialized, launched.then(() => initialized)]);
    await this.syncBreakpoints(breakpoints);
    await this.request("configurationDone");
    await launched;
    if (this.session.phase === "initialized") {
      this.session = { ...this.session, phase: "running" };
    }
    return this.session;
  }

  /** Continue or step, then wait for the next stop. @param {"continue" | "next" | "stepIn" | "stepOut"} command */
  async resume(command) {
    this.session = { ...this.session, phase: "running" };
    const stopped = this.waitForPhase("stopped");
    stopped.catch(() => {});
    await this.request(command, { threadId: this.threadId });
    return stopped;
  }

  /** The stack of the stopped thread as rows. */
  async stack() {
    const body = await this.request("stackTrace", { threadId: this.threadId });
    this.session = { ...this.session, stackFrames: body.stackFrames ?? [] };
    return stackRows(this.session.stackFrames);
  }

  /** Each scope of a frame with its variables as rows. @param {number} frameId */
  async scopes(frameId) {
    const { scopes } = await this.request("scopes", { frameId });
    return Promise.all(scopes.map(async (/** @type {any} */ scope) => ({ name: scope.name, variables: await this.variables(scope.variablesReference) })));
  }

  /** @param {number} reference */
  async variables(reference) {
    const body = await this.request("variables", { variablesReference: reference });
    this.session = { ...this.session, variables: { ...this.session.variables, [reference]: body.variables } };
    return variableRows(body.variables);
  }

  /** Debug console input. Results and errors are also logged to `console`. @param {string} expression @param {number} [frameId] */
  async evaluate(expression, frameId) {
    this.console.push({ kind: "input", text: expression });
    try {
      const body = await this.request("evaluate", { expression, context: "repl", ...(frameId ? { frameId } : {}) });
      this.console.push({ kind: "result", text: body.result });
      return body.result;
    } catch (error) {
      this.console.push({ kind: "error", text: /** @type {Error} */ (error).message });
      throw error;
    }
  }

  async stop() {
    await this.request("disconnect", {}).catch(() => {});
  }
}

/** Palette command name (mod.json, after "herdr-vscode-files.") to debug command id. */
export const DEBUG_PALETTE = Object.freeze({
  debugStart: "debug.start",
  debugStop: "debug.stop",
  debugContinue: "debug.continue",
  debugPause: "debug.pause",
  debugStepOver: "debug.stepOver",
  debugStepInto: "debug.stepInto",
  debugStepOut: "debug.stepOut",
  debugRestart: "debug.restart",
  debugToggleBreakpoint: "debug.toggleBreakpoint",
});

/** @param {string} name */
export const debugPaletteCommand = (name) => /** @type {Record<string, string>} */ (DEBUG_PALETTE)[name] ?? null;

const RESUME_REQUEST = /** @type {Record<string, "continue" | "next" | "stepIn" | "stepOut">} */ ({
  "debug.continue": "continue",
  "debug.stepOver": "next",
  "debug.stepInto": "stepIn",
  "debug.stepOut": "stepOut",
});

/**
 * One debug session for the view: breakpoints, the DapClient, and the rows of the last stop. `connect()` opens a
 * transport `{ write(text), close(), onData(listener) }` to a bridge. Commands are debug command ids.
 */
export class DebugController {
  /** @param {() => Promise<{ write: (text: string) => void, close: () => void, onData: (listener: (chunk: any) => void) => void }>} connect */
  constructor(connect) {
    this.connect = connect;
    /** @type {any[]} */
    this.breakpoints = [];
    /** @type {DapClient | null} */
    this.client = null;
    /** @type {{ close: () => void } | null} */
    this.transport = null;
    this.dirty = false;
    /** @type {any[]} */
    this.stack = [];
    /** @type {Array<{ name: string, variables: any[] }>} */
    this.scopes = [];
    this.error = "";
    this.program = "";
    this.cwd = "";
  }

  get phase() {
    return this.client?.session.phase ?? "inactive";
  }

  /** @param {any[]} breakpoints */
  async setBreakpoints(breakpoints) {
    this.breakpoints = breakpoints;
    if (this.client && ["initialized", "running", "stopped"].includes(this.phase)) {
      await this.client.syncBreakpoints(breakpoints).catch((/** @type {Error} */ error) => {
        this.error = error.message;
      });
    }
  }

  /** @param {string} path @param {number} line */
  toggleBreakpoint(path, line) {
    return this.setBreakpoints(toggleLineBreakpoint(this.breakpoints, path, line));
  }

  /** @param {string} command a debug command id @param {{ program?: string, cwd?: string }} [target] */
  async run(command, target = {}) {
    this.error = "";
    try {
      if (command === "debug.start") {
        return await this.start(target);
      }
      if (command === "debug.restart") {
        const again = { program: this.program, cwd: this.cwd, ...target };
        await this.run("debug.stop");
        return await this.start(again);
      }
      if (command === "debug.stop") {
        await this.end();
      } else if (command === "debug.pause") {
        await this.client?.request("pause", { threadId: this.client.threadId });
      } else if (RESUME_REQUEST[command] && this.phase === "stopped") {
        const stopped = /** @type {DapClient} */ (this.client).resume(RESUME_REQUEST[command]);
        stopped.catch(() => {});
        this.dirty = true;
        return stopped;
      }
    } catch (error) {
      this.error = /** @type {Error} */ (error).message;
    }
    return null;
  }

  /** @param {{ program?: string, cwd?: string }} target */
  async start(target) {
    if (this.client && this.phase !== "terminated") {
      return null;
    }
    if (!target.program) {
      this.error = "Open a file to debug.";
      return null;
    }
    this.program = target.program;
    this.cwd = target.cwd ?? "";
    this.transport?.close();
    this.stack = [];
    this.scopes = [];
    const transport = await this.connect();
    const client = new DapClient((text) => transport.write(text));
    client.onUpdate = () => {
      this.dirty = true;
    };
    transport.onData((chunk) => client.feed(chunk));
    this.transport = transport;
    this.client = client;
    await client.start({ program: this.program, ...(this.cwd ? { cwd: this.cwd } : {}) }, this.breakpoints);
    this.dirty = true;
    return client.session;
  }

  async end() {
    await this.client?.stop();
    this.transport?.close();
    this.transport = null;
    this.client = null;
    this.stack = [];
    this.scopes = [];
    this.dirty = true;
  }

  /** Reload the stack and variables of a stopped thread after the client changed. Returns true when the rows changed. */
  async refresh() {
    if (!this.dirty) {
      return false;
    }
    this.dirty = false;
    const client = this.client;
    if (client && client.session.phase === "stopped") {
      try {
        this.stack = await client.stack();
        this.scopes = this.stack.length ? await client.scopes(this.stack[0].id) : [];
      } catch (error) {
        this.error = /** @type {Error} */ (error).message;
      }
    } else {
      this.stack = [];
      this.scopes = [];
    }
    return true;
  }

  /** @param {string} expression */
  evaluate(expression) {
    return this.client?.evaluate(expression, this.stack[0]?.id).catch(() => null) ?? Promise.resolve(null);
  }

  snapshot() {
    return {
      phase: this.phase,
      toolbar: debugToolbar(this.phase),
      stack: this.stack,
      scopes: this.scopes,
      console: this.client?.console ?? [],
      breakpoints: this.breakpoints,
      error: this.error,
    };
  }
}
