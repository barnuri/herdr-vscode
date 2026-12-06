import { imageExtensionForType } from "./clipboard-render-core.js";

// Pure logic for the web terminal panel: turns xterm.js input into hc operations and hc screens
// into xterm output. No DOM, no node, no herdr imports, so node tests cover it.
//
// Until hc streams output (herdr #1597), the web terminal is line based: printable input stays in
// a local line buffer (echoed by the client), Enter submits it with `hc send`, and control keys go
// out at once with `hc keys`. The screen comes from `hc read` polling.

/** @typedef {{ type: "send", text: string } | { type: "keys", keys: string[] }} TerminalOp */
/** @typedef {{ type: "resize", cols: number, rows: number }} ResizeControl */
/** @typedef {{ line: string }} LineState */
/** @typedef {{ state: LineState, ops: TerminalOp[], echo: string }} InputResult */

/** @type {Record<string, string>} */
const ESCAPE_KEYS = {
  "\u001b[A": "up",
  "\u001b[B": "down",
  "\u001b[C": "right",
  "\u001b[D": "left",
  "\u001b[H": "home",
  "\u001b[F": "end",
  "\u001b[3~": "delete",
  "\u001b[5~": "pageup",
  "\u001b[6~": "pagedown",
  "\u001bOP": "f1",
  "\u001bOQ": "f2",
  "\u001bOR": "f3",
  "\u001bOS": "f4",
};

const ESCAPE_SEQUENCES = Object.keys(ESCAPE_KEYS).sort((left, right) => right.length - left.length);

/** @returns {LineState} */
export const emptyLine = () => ({ line: "" });

/** @param {number} width @param {number} height @returns {{ cols: number, rows: number }} */
export function terminalSize(width, height) {
  return {
    cols: Math.max(2, Math.floor((width - 16) / 8)),
    rows: Math.max(2, Math.floor((height - 8) / 17)),
  };
}

// The hc key name of one control character, or null for a printable one.
/** @param {string} char @returns {string | null} */
export function controlKey(char) {
  const code = char.charCodeAt(0);
  if (char === "\r" || char === "\n") {
    return "enter";
  }
  if (char === "\t") {
    return "tab";
  }
  if (char === "\u007f" || char === "\b") {
    return "backspace";
  }
  if (char === "\u001b") {
    return "esc";
  }
  if (code >= 1 && code <= 26) {
    return `ctrl+${String.fromCharCode(code + 96)}`;
  }
  return null;
}

/** @param {TerminalOp[]} ops @param {string} key */
function pushKey(ops, key) {
  const last = ops.at(-1);
  if (last?.type === "keys") {
    last.keys.push(key);
  } else {
    ops.push({ type: "keys", keys: [key] });
  }
}

// Applies one xterm `onData` chunk to the line buffer. Returns the new buffer, the hc operations to
// run in order, and the text to echo locally.
/** @param {LineState} state @param {string} data @returns {InputResult} */
export function applyInput(state, data) {
  let line = state.line;
  let echo = "";
  /** @type {TerminalOp[]} */
  const ops = [];
  let index = 0;
  while (index < data.length) {
    const sequence = data[index] === "\u001b" ? ESCAPE_SEQUENCES.find((candidate) => data.startsWith(candidate, index)) : undefined;
    if (sequence) {
      pushKey(ops, ESCAPE_KEYS[sequence]);
      index += sequence.length;
      continue;
    }
    const char = data[index];
    index += 1;
    const key = controlKey(char);
    if (key === null) {
      line += char;
      echo += char;
    } else if (key === "enter") {
      if (line) {
        ops.push({ type: "send", text: line });
        pushKey(ops, "enter");
        echo += "\r\n";
        line = "";
      } else {
        pushKey(ops, "enter");
      }
    } else if (key === "backspace" && line) {
      line = line.slice(0, -1);
      echo += "\b \b";
    } else {
      pushKey(ops, key);
    }
  }
  return { state: { line }, ops, echo };
}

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

// The byte of a `ctrl+<a-z>` key name, or "" for any other name.
/** @param {string} key */
function controlBytes(key) {
  const match = key.match(/^ctrl\+([a-z])$/u);
  return match ? String.fromCharCode(match[1].charCodeAt(0) - 96) : "";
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

// An `hc read` screen as xterm output: trailing blanks cut, lines joined with CRLF, drawn from the
// top-left corner over a cleared screen. Null when the screen did not change.
/** @param {string | null} previous @param {string} screen @returns {string | null} */
export function screenFrame(previous, screen) {
  if (previous === screen) {
    return null;
  }
  const lines = screen.split("\n").map((row) => row.replace(/\s+$/u, ""));
  while (lines.length > 1 && lines.at(-1) === "") {
    lines.pop();
  }
  return `\u001b[H\u001b[2J${lines.join("\r\n")}`;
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
