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
