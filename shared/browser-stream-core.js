// Browser stream protocol v1: the JSON control messages and the binary frame format shared by the
// browser server (web/server) and the web client. Pure: no sockets, no DOM.
//
// Client -> server (text): { v, id, op, tabId?, args? }
// Server -> client (text): { v, id, ok: true, result? } | { v, id, ok: false, error: { code, message } }
//                          | { v, ev, ... }  (pushed events)
// Server -> client (binary): [u32 BE header length][header JSON][JPEG bytes]
//   header: { v, tabId, epoch, seq, width, height }
// Every limit below is enforced before a message is acted on. A parse error never throws.

import { validateWebUrl } from "./browser-favorites-core.js";

export const PROTOCOL_VERSION = 1;

export const MAX_CONTROL_BYTES = 16 * 1024;
export const MAX_FRAME_BYTES = 2 * 1024 * 1024;
export const MAX_FRAME_HEADER_BYTES = 512;
export const MAX_VIEWPORT_WIDTH = 1920;
export const MAX_VIEWPORT_HEIGHT = 1080;
export const MAX_SOCKETS = 2;
export const MAX_TABS_PER_SOCKET = 8;
export const FRAME_ACK_TIMEOUT_MS = 1000;
export const MAX_TEXT_INPUT = 4096;
export const MAX_FIND_TERM = 256;
export const MAX_TITLE = 300;
export const MAX_KEY_NAME = 32;
export const MAX_WHEEL_DELTA = 10000;

export const ERROR_CODES = Object.freeze(["bad-request", "unsupported", "not-found", "limit", "stale-epoch", "unavailable", "forbidden", "blocked-url", "internal"]);

const OPAQUE_ID = /^[A-Za-z0-9_-]{1,64}$/u;
const CONTROL_CHARACTERS = /[\p{Cc}\p{Zl}\p{Zp}]/u;
const MODIFIER_MASK = 0b1111; // alt 1, ctrl 2, meta 4, shift 8
const BUTTONS = Object.freeze(["left", "middle", "right"]);

/** @param {unknown} value */
const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
/** @param {unknown} value @param {number} min @param {number} max */
const isInt = (value, min, max) => typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
/** @param {unknown} value @param {number} min @param {number} max */
const isNumber = (value, min, max) => typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
/** @param {unknown} value */
export const isOpaqueId = (value) => typeof value === "string" && OPAQUE_ID.test(value);
/** @param {string} text */
const byteLength = (text) => new TextEncoder().encode(text).length;

/**
 * Argument validators. Each takes the raw `args` object and returns the cleaned args or null.
 * Unknown keys make the whole message invalid.
 * @type {Record<string, (args: Record<string, unknown>) => Record<string, unknown> | null>}
 */
const ARG_VALIDATORS = {
  none: (args) => (Object.keys(args).length === 0 ? {} : null),
  open: (args) => {
    if (!onlyKeys(args, ["url"])) {
      return null;
    }
    if (args.url === undefined) {
      return {};
    }
    const url = validateWebUrl(args.url);
    return url.ok ? { url: url.value } : null;
  },
  goto: (args) => {
    if (!onlyKeys(args, ["url"])) {
      return null;
    }
    const url = validateWebUrl(args.url);
    return url.ok ? { url: url.value } : null;
  },
  resize: (args) => {
    if (!onlyKeys(args, ["width", "height"]) || !isInt(args.width, 1, MAX_VIEWPORT_WIDTH) || !isInt(args.height, 1, MAX_VIEWPORT_HEIGHT)) {
      return null;
    }
    return { width: args.width, height: args.height };
  },
  pointer: (args) => {
    if (!onlyKeys(args, ["epoch", "type", "x", "y", "button", "clickCount", "modifiers"])) {
      return null;
    }
    if (!isEpoch(args.epoch) || !["down", "up", "move"].includes(/** @type {string} */ (args.type))) {
      return null;
    }
    if (!isNumber(args.x, 0, MAX_VIEWPORT_WIDTH) || !isNumber(args.y, 0, MAX_VIEWPORT_HEIGHT)) {
      return null;
    }
    const button = args.button ?? "left";
    const clickCount = args.clickCount ?? 1;
    const modifiers = args.modifiers ?? 0;
    if (!BUTTONS.includes(/** @type {string} */ (button)) || !isInt(clickCount, 1, 3) || !isInt(modifiers, 0, MODIFIER_MASK)) {
      return null;
    }
    return { epoch: args.epoch, type: args.type, x: args.x, y: args.y, button, clickCount, modifiers };
  },
  wheel: (args) => {
    if (!onlyKeys(args, ["epoch", "x", "y", "dx", "dy", "modifiers"])) {
      return null;
    }
    const modifiers = args.modifiers ?? 0;
    if (!isEpoch(args.epoch) || !isNumber(args.x, 0, MAX_VIEWPORT_WIDTH) || !isNumber(args.y, 0, MAX_VIEWPORT_HEIGHT)) {
      return null;
    }
    if (!isNumber(args.dx, -MAX_WHEEL_DELTA, MAX_WHEEL_DELTA) || !isNumber(args.dy, -MAX_WHEEL_DELTA, MAX_WHEEL_DELTA) || !isInt(modifiers, 0, MODIFIER_MASK)) {
      return null;
    }
    return { epoch: args.epoch, x: args.x, y: args.y, dx: args.dx, dy: args.dy, modifiers };
  },
  key: (args) => {
    if (!onlyKeys(args, ["type", "key", "code", "modifiers"]) || !["down", "up"].includes(/** @type {string} */ (args.type))) {
      return null;
    }
    const modifiers = args.modifiers ?? 0;
    const code = args.code ?? "";
    if (!isKeyName(args.key) || typeof code !== "string" || code.length > MAX_KEY_NAME || CONTROL_CHARACTERS.test(code) || !isInt(modifiers, 0, MODIFIER_MASK)) {
      return null;
    }
    return { type: args.type, key: args.key, code, modifiers };
  },
  text: (args) => {
    if (!onlyKeys(args, ["text"]) || typeof args.text !== "string" || args.text === "" || args.text.length > MAX_TEXT_INPUT || args.text.includes("\u0000")) {
      return null;
    }
    return { text: args.text };
  },
  find: (args) => {
    if (!onlyKeys(args, ["term"]) || typeof args.term !== "string" || args.term === "" || args.term.length > MAX_FIND_TERM || CONTROL_CHARACTERS.test(args.term)) {
      return null;
    }
    return { term: args.term };
  },
  ack: (args) => {
    if (!onlyKeys(args, ["tabId", "epoch", "seq"]) || !isOpaqueId(args.tabId) || !isEpoch(args.epoch) || !isEpoch(args.seq)) {
      return null;
    }
    return { tabId: args.tabId, epoch: args.epoch, seq: args.seq };
  },
};

/** @param {Record<string, unknown>} args @param {string[]} keys */
const onlyKeys = (args, keys) => Object.keys(args).every((key) => keys.includes(key));
/** @param {unknown} value */
const isEpoch = (value) => isInt(value, 0, Number.MAX_SAFE_INTEGER);
/** @param {unknown} value */
const isKeyName = (value) => typeof value === "string" && value.length >= 1 && value.length <= MAX_KEY_NAME && !CONTROL_CHARACTERS.test(value);

/**
 * Operation table. tabId: "required" | "none" (must be absent). The ack carries its own tab id in
 * args because it names a frame, not a command target.
 * @type {Readonly<Record<string, { tabId: "required" | "none", args: keyof typeof ARG_VALIDATORS }>>}
 */
export const OPERATIONS = Object.freeze({
  "tab.open": { tabId: "none", args: "open" },
  "tab.close": { tabId: "required", args: "none" },
  "tab.select": { tabId: "required", args: "none" },
  "nav.goto": { tabId: "required", args: "goto" },
  "nav.back": { tabId: "required", args: "none" },
  "nav.forward": { tabId: "required", args: "none" },
  "nav.reload": { tabId: "required", args: "none" },
  "view.resize": { tabId: "required", args: "resize" },
  "input.pointer": { tabId: "required", args: "pointer" },
  "input.wheel": { tabId: "required", args: "wheel" },
  "input.key": { tabId: "required", args: "key" },
  "input.text": { tabId: "required", args: "text" },
  "input.release": { tabId: "required", args: "none" },
  "find.start": { tabId: "required", args: "find" },
  "find.next": { tabId: "required", args: "none" },
  "find.prev": { tabId: "required", args: "none" },
  "find.clear": { tabId: "required", args: "none" },
  "frame.ack": { tabId: "none", args: "ack" },
});

/**
 * @typedef {{ v: 1, id: string, op: string, tabId?: string, args: Record<string, unknown> }} ControlMessage
 * @typedef {{ ok: boolean, message?: any, code?: string, id?: string | null }} ControlParse
 */

/** @param {string} code @param {string} message @param {string | null} [id] */
const reject = (code, message, id = null) => ({ ok: false, code, message, id });

/**
 * Parse and validate one client control message (the server side).
 * @param {unknown} raw text, or bytes of UTF-8 text
 * @returns {ControlParse}
 */
export function parseControlMessage(raw) {
  let text;
  if (typeof raw === "string") {
    text = raw;
    if (text.length > MAX_CONTROL_BYTES || byteLength(text) > MAX_CONTROL_BYTES) {
      return reject("bad-request", "control message is too large");
    }
  } else if (raw instanceof Uint8Array) {
    if (raw.byteLength > MAX_CONTROL_BYTES) {
      return reject("bad-request", "control message is too large");
    }
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
    } catch {
      return reject("bad-request", "control message is not UTF-8");
    }
  } else {
    return reject("bad-request", "control message must be text");
  }
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return reject("bad-request", "control message is not JSON");
  }
  if (!isPlainObject(value)) {
    return reject("bad-request", "control message must be an object");
  }
  const message = /** @type {Record<string, unknown>} */ (value);
  const id = isOpaqueId(message.id) ? /** @type {string} */ (message.id) : null;
  if (message.v !== PROTOCOL_VERSION) {
    return reject("unsupported", "unsupported protocol version", id);
  }
  if (id === null) {
    return reject("bad-request", "id must be 1-64 letters, digits, - or _");
  }
  if (Object.keys(message).some((key) => !["v", "id", "op", "tabId", "args"].includes(key))) {
    return reject("bad-request", "unknown field", id);
  }
  if (typeof message.op !== "string" || !Object.hasOwn(OPERATIONS, message.op)) {
    return reject("unsupported", "unknown op", id);
  }
  const spec = OPERATIONS[message.op];
  if (spec.tabId === "required" ? !isOpaqueId(message.tabId) : message.tabId !== undefined) {
    return reject("bad-request", spec.tabId === "required" ? "tabId is required" : "tabId is not allowed", id);
  }
  const rawArgs = message.args ?? {};
  if (!isPlainObject(rawArgs)) {
    return reject("bad-request", "args must be an object", id);
  }
  const args = ARG_VALIDATORS[spec.args](/** @type {Record<string, unknown>} */ (rawArgs));
  if (args === null) {
    return reject("bad-request", "invalid args", id);
  }
  /** @type {ControlMessage} */
  const clean = { v: PROTOCOL_VERSION, id, op: message.op, args };
  if (spec.tabId === "required") {
    clean.tabId = /** @type {string} */ (message.tabId);
  }
  return { ok: true, message: clean };
}

/** Build a client control message. Throws on a message the server would refuse. @param {{ id: string, op: string, tabId?: string, args?: Record<string, unknown> }} input */
export function encodeControlMessage(input) {
  const text = JSON.stringify({ v: PROTOCOL_VERSION, id: input.id, op: input.op, ...(input.tabId === undefined ? {} : { tabId: input.tabId }), ...(input.args === undefined ? {} : { args: input.args }) });
  const parsed = parseControlMessage(text);
  if (!parsed.ok) {
    throw new Error(`browser stream: ${parsed.message}`);
  }
  return text;
}

/** Two frame keys name the same frame. Acks for any other key are ignored. @param {{ tabId: string, epoch: number, seq: number } | null | undefined} a @param {{ tabId: string, epoch: number, seq: number } | null | undefined} b */
export const sameFrameKey = (a, b) => Boolean(a && b && a.tabId === b.tabId && a.epoch === b.epoch && a.seq === b.seq);

/** @param {unknown} value */
function cleanTabState(value) {
  if (!isPlainObject(value)) {
    return null;
  }
  const state = /** @type {Record<string, unknown>} */ (value);
  const loading = state.loading;
  if (!isOpaqueId(state.tabId) || typeof state.url !== "string" || state.url.length > 2048 || typeof state.title !== "string" || state.title.length > MAX_TITLE) {
    return null;
  }
  if (typeof loading !== "boolean" || typeof state.canGoBack !== "boolean" || typeof state.canGoForward !== "boolean") {
    return null;
  }
  return { tabId: state.tabId, url: state.url, title: state.title, loading, canGoBack: state.canGoBack, canGoForward: state.canGoForward };
}

/**
 * Build a server reply. The error code must be one of ERROR_CODES. @param {string} id @param {Record<string, unknown>} [result]
 */
export const okReply = (id, result) => JSON.stringify({ v: PROTOCOL_VERSION, id, ok: true, ...(result === undefined ? {} : { result }) });

/** @param {string | null} id @param {string} code @param {string} message */
export function errorReply(id, code, message) {
  const safeCode = ERROR_CODES.includes(code) ? code : "internal";
  return JSON.stringify({ v: PROTOCOL_VERSION, id, ok: false, error: { code: safeCode, message: String(message).slice(0, 200) } });
}

/** @param {Record<string, unknown>} state @returns {string} */
export function tabStateEvent(state) {
  const clean = cleanTabState(state);
  if (clean === null) {
    throw new Error("browser stream: invalid tab state");
  }
  return JSON.stringify({ v: PROTOCOL_VERSION, ev: "tab.state", ...clean });
}

/**
 * Parse one server text message on the client.
 * @param {unknown} raw
 * @returns {{ ok: boolean, kind?: string, code?: string, id?: string | null, success?: boolean, result?: Record<string, unknown> | null, error?: { code: string, message: string } | null, ev?: string, data?: Record<string, unknown> }}
 */
export function parseServerMessage(raw) {
  if (typeof raw !== "string" || raw.length > MAX_CONTROL_BYTES || byteLength(raw) > MAX_CONTROL_BYTES) {
    return { ok: false, code: "bad-message" };
  }
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    return { ok: false, code: "bad-message" };
  }
  if (!isPlainObject(value) || value.v !== PROTOCOL_VERSION) {
    return { ok: false, code: "bad-message" };
  }
  const message = /** @type {Record<string, unknown>} */ (value);
  if (typeof message.ev === "string") {
    return parseEvent(message);
  }
  if (typeof message.ok !== "boolean" || !(message.id === null || isOpaqueId(message.id))) {
    return { ok: false, code: "bad-message" };
  }
  const id = /** @type {string | null} */ (message.id);
  if (message.ok) {
    const result = message.result === undefined ? null : isPlainObject(message.result) ? /** @type {Record<string, unknown>} */ (message.result) : undefined;
    return result === undefined ? { ok: false, code: "bad-message" } : { ok: true, kind: "reply", id, success: true, result, error: null };
  }
  const error = /** @type {Record<string, any>} */ (message.error);
  if (!isPlainObject(error) || typeof error.code !== "string" || !ERROR_CODES.includes(error.code) || typeof error.message !== "string" || error.message.length > 200) {
    return { ok: false, code: "bad-message" };
  }
  return { ok: true, kind: "reply", id, success: false, result: null, error: { code: error.code, message: error.message } };
}

/** @param {Record<string, unknown>} message */
function parseEvent(message) {
  const ev = /** @type {string} */ (message.ev);
  if (ev === "tab.state") {
    const state = cleanTabState(message);
    return state ? { ok: true, kind: "event", ev, data: state } : { ok: false, code: "bad-message" };
  }
  if (ev === "tab.closed") {
    return isOpaqueId(message.tabId) ? { ok: true, kind: "event", ev, data: { tabId: message.tabId } } : { ok: false, code: "bad-message" };
  }
  if (ev === "find.result") {
    if (!isOpaqueId(message.tabId) || !isInt(message.count, 0, 1_000_000) || !isInt(message.active, 0, 1_000_000)) {
      return { ok: false, code: "bad-message" };
    }
    return { ok: true, kind: "event", ev, data: { tabId: message.tabId, count: message.count, active: message.active } };
  }
  if (ev === "status") {
    if (typeof message.code !== "string" || !ERROR_CODES.includes(message.code) || typeof message.message !== "string" || message.message.length > 200) {
      return { ok: false, code: "bad-message" };
    }
    return { ok: true, kind: "event", ev, data: { code: message.code, message: message.message } };
  }
  return { ok: false, code: "unknown-event" };
}

/**
 * @typedef {{ v: 1, tabId: string, epoch: number, seq: number, width: number, height: number }} FrameHeader
 * @typedef {{ ok: true, header: FrameHeader, jpeg: Uint8Array } | { ok: false, code: string }} FrameParse
 */

const HEADER_KEYS = ["v", "tabId", "epoch", "seq", "width", "height"];

/** @param {unknown} header @returns {header is FrameHeader} */
function isFrameHeader(header) {
  if (!isPlainObject(header)) {
    return false;
  }
  const h = /** @type {Record<string, unknown>} */ (header);
  return (
    Object.keys(h).length === HEADER_KEYS.length &&
    HEADER_KEYS.every((key) => Object.hasOwn(h, key)) &&
    h.v === PROTOCOL_VERSION &&
    isOpaqueId(h.tabId) &&
    isEpoch(h.epoch) &&
    isEpoch(h.seq) &&
    isInt(h.width, 1, MAX_VIEWPORT_WIDTH) &&
    isInt(h.height, 1, MAX_VIEWPORT_HEIGHT)
  );
}

/** @param {Uint8Array} bytes */
const isJpeg = (bytes) => bytes.byteLength >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;

/**
 * Encode one frame message. Throws when the header or image breaks a limit.
 * @param {FrameHeader} header @param {Uint8Array} jpeg
 */
export function encodeFrame(header, jpeg) {
  if (!isFrameHeader(header)) {
    throw new Error("browser stream: invalid frame header");
  }
  if (!(jpeg instanceof Uint8Array) || !isJpeg(jpeg) || jpeg.byteLength > MAX_FRAME_BYTES) {
    throw new Error("browser stream: invalid frame image");
  }
  const json = new TextEncoder().encode(JSON.stringify({ v: header.v, tabId: header.tabId, epoch: header.epoch, seq: header.seq, width: header.width, height: header.height }));
  if (json.byteLength > MAX_FRAME_HEADER_BYTES) {
    throw new Error("browser stream: frame header is too large");
  }
  const out = new Uint8Array(4 + json.byteLength + jpeg.byteLength);
  new DataView(out.buffer).setUint32(0, json.byteLength, false);
  out.set(json, 4);
  out.set(jpeg, 4 + json.byteLength);
  return out;
}

/**
 * Decode one frame message (the client side). Never throws; a malformed message returns a code.
 * @param {ArrayBuffer | Uint8Array} data
 * @returns {FrameParse}
 */
export function decodeFrame(data) {
  const bytes = data instanceof Uint8Array ? data : data instanceof ArrayBuffer ? new Uint8Array(data) : null;
  if (bytes === null) {
    return { ok: false, code: "frame-type" };
  }
  if (bytes.byteLength < 4) {
    return { ok: false, code: "frame-short" };
  }
  if (bytes.byteLength > 4 + MAX_FRAME_HEADER_BYTES + MAX_FRAME_BYTES) {
    return { ok: false, code: "frame-too-large" };
  }
  const headerLength = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, false);
  if (headerLength === 0 || headerLength > MAX_FRAME_HEADER_BYTES) {
    return { ok: false, code: "frame-header-size" };
  }
  if (4 + headerLength >= bytes.byteLength) {
    return { ok: false, code: "frame-truncated" };
  }
  let header;
  try {
    header = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(4, 4 + headerLength)));
  } catch {
    return { ok: false, code: "frame-header-json" };
  }
  if (!isFrameHeader(header)) {
    return { ok: false, code: "frame-header-fields" };
  }
  const jpeg = bytes.subarray(4 + headerLength);
  if (jpeg.byteLength > MAX_FRAME_BYTES) {
    return { ok: false, code: "frame-too-large" };
  }
  if (!isJpeg(jpeg)) {
    return { ok: false, code: "frame-not-jpeg" };
  }
  return { ok: true, header, jpeg };
}
