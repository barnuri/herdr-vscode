import { imageExtensionForType } from "./clipboard-render-core.js";

// Pure logic for the web terminal panel: the stream URL and control messages of the `hc attach`
// stream, key bytes for the mobile keys row, and the hc operations of file and terminal actions.
// No DOM, no node, no herdr imports, so node tests cover it.

/** @typedef {{ type: "send", text: string } | { type: "keys", keys: string[] }} TerminalOp */
/** @typedef {{ type: "resize", cols: number, rows: number }} ResizeControl */

/** @type {Record<string, string>} */
const KEY_BYTES = {
  enter: "\r",
  tab: "\t",
  esc: "\u001b",
  backspace: "\u007f",
  up: "\u001b[A",
  down: "\u001b[B",
  right: "\u001b[C",
  left: "\u001b[D",
  home: "\u001b[H",
  end: "\u001b[F",
  delete: "\u001b[3~",
  pageup: "\u001b[5~",
  pagedown: "\u001b[6~",
  f1: "\u001bOP",
  f2: "\u001bOQ",
  f3: "\u001bOR",
  f4: "\u001bOS",
  f5: "\u001b[15~",
  f6: "\u001b[17~",
  f7: "\u001b[18~",
  f8: "\u001b[19~",
  f9: "\u001b[20~",
  f10: "\u001b[21~",
  f11: "\u001b[23~",
  f12: "\u001b[24~",
};

// Clamps a terminal size to the 2..500 range that `hc attach` and node-pty accept. Non-numbers give 2.
/** @param {unknown} value @returns {number} */
export function clampSize(value) {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) ? Math.min(500, Math.max(2, number)) : 2;
}

// The WebSocket path of one terminal stream, or null when the address is not a valid hc address.
/** @param {unknown} address @param {unknown} cols @param {unknown} rows @returns {string | null} */
export function streamPath(address, cols, rows) {
  if (!isAddress(address)) {
    return null;
  }
  return `/term/ws?address=${encodeURIComponent(address)}&cols=${clampSize(cols)}&rows=${clampSize(rows)}`;
}

// The bytes one list of key operations sends to a terminal, in order. Unknown key names send nothing.
/** @param {TerminalOp[]} ops @returns {string} */
export function keyBytes(ops) {
  let bytes = "";
  for (const op of ops) {
    if (op.type === "send") {
      bytes += op.text;
      continue;
    }
    for (const key of op.keys) {
      bytes += KEY_BYTES[key] ?? controlBytes(key);
    }
  }
  return bytes;
}

// The byte of a `ctrl+<a-z>` key name, or "" for any other name.
/** @param {string} key */
function controlBytes(key) {
  const match = key.match(/^ctrl\+([a-z])$/u);
  return match ? String.fromCharCode(match[1].charCodeAt(0) - 96) : "";
}

// The control message a client sends on the stream as text. Null for anything but a valid resize.
/** @param {string} text @returns {ResizeControl | null} */
export function parseControl(text) {
  let message;
  try {
    message = JSON.parse(text);
  } catch {
    return null;
  }
  if (message?.type !== "resize" || !Number.isFinite(Number(message.cols)) || !Number.isFinite(Number(message.rows))) {
    return null;
  }
  return { type: "resize", cols: clampSize(message.cols), rows: clampSize(message.rows) };
}

// The hc argv for one operation on a terminal.
/** @param {string} address @param {TerminalOp} op @returns {string[]} */
export function opArgs(address, op) {
  return op.type === "send" ? ["send", address, op.text] : ["keys", address, ...op.keys];
}

// The argv of `hc run` that opens a shell (or `argv`) in its own terminal, detached from the server.
/** @param {unknown} mime @param {string} name */
export function imageExtension(mime, name) {
  const extension = imageExtensionForType(mime);
  if (extension && ["png", "jpg", "webp", "gif"].includes(extension)) {
    return extension;
  }
  const match = String(name).toLowerCase().match(/\.([a-z0-9]+)$/u);
  return match && ["png", "jpg", "jpeg", "webp", "gif"].includes(match[1]) ? match[1] : null;
}

/** @param {string} address @param {string} file */
export const putArgs = (address, file) => ["put", address, file];

/** @param {{ argv?: string[], folder?: string | null, name?: string | null }} [options] @returns {string[]} */
export function openArgs(options = {}) {
  const args = ["run", "--bg", "--no-parent", "--json"];
  if (options.folder) {
    args.push("--cwd", options.folder);
  }
  if (options.name) {
    args.push("--name", options.name);
  }
  return [...args, ...(options.argv ?? [])];
}

// Hc terminal addresses and names: letters, digits, `-`, `_` and one optional `machine/` prefix.
/** @param {unknown} address @returns {address is string} */
export const isAddress = (address) => typeof address === "string" && /^(?:[a-z0-9][\w-]{0,63}\/)?[a-z0-9][\w-]{0,63}$/iu.test(address);
