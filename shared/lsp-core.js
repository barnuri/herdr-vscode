// LSP over TCP, the pure part: JSON-RPC framing (Content-Length), request bodies, offset <-> position
// mapping, and turning server results into Problems items and result rows. No herdr or DOM imports.

const HEADER_END = "\r\n\r\n";
const LENGTH_HEADER = /^content-length:\s*(\d+)\s*$/im;
const SEVERITY = ["error", "error", "warning", "info", "hint"];
export const LSP_SOURCE = "lsp";

// Language servers by file extension. `cmd` is tried first; `fallback` (npx) when it is not installed.
/** @typedef {{ id: string, languageId: string, cmd: string[], fallback: string[] }} LspServer */
const TS = { id: "typescript", cmd: ["typescript-language-server", "--stdio"], fallback: ["npx", "-y", "-p", "typescript", "-p", "typescript-language-server", "typescript-language-server", "--stdio"] };
const PY = { id: "pyright", cmd: ["pyright-langserver", "--stdio"], fallback: ["npx", "-y", "-p", "pyright", "pyright-langserver", "--stdio"] };
/** @type {Record<string, {server: Omit<LspServer, "languageId">, languageId: string}>} */
const BY_EXTENSION = {
  ts: { server: TS, languageId: "typescript" },
  tsx: { server: TS, languageId: "typescriptreact" },
  mts: { server: TS, languageId: "typescript" },
  cts: { server: TS, languageId: "typescript" },
  js: { server: TS, languageId: "javascript" },
  jsx: { server: TS, languageId: "javascriptreact" },
  mjs: { server: TS, languageId: "javascript" },
  cjs: { server: TS, languageId: "javascript" },
  py: { server: PY, languageId: "python" },
  pyi: { server: PY, languageId: "python" },
};

/** @param {string} path */
const trimSlash = (path) => path.replace(/\/+$/, "");

// A language server starts only for a file root inside an open workspace root (never the mod's own
// install or repo folder). With no workspace roots, `fallback` (the active repo, the space folder) is
// the open folder. Returns the file root when allowed, else null.
/** @param {string | null | undefined} fileRoot @param {(string | null | undefined)[] | null | undefined} workspaceRoots @param {(string | null | undefined)[] | null | undefined} [fallback] @returns {string | null} */
export function lspRootFor(fileRoot, workspaceRoots, fallback = []) {
  if (!fileRoot) {
    return null;
  }
  const clean = (/** @type {(string | null | undefined)[] | null | undefined} */ list) => (list ?? []).filter((/** @type {any} */ path) => typeof path === "string" && path).map(trimSlash);
  const open = clean(workspaceRoots);
  const allowed = open.length ? open : clean(fallback);
  const base = trimSlash(fileRoot);
  return allowed.some((root) => base === root || base.startsWith(`${root}/`)) ? fileRoot : null;
}

export const LSP_MAX_FAILURES = 3;

// Failure bookkeeping per server key: toast the first failure only, stop retrying after
// LSP_MAX_FAILURES. `state` is a Map the caller keeps; it mutates it. Returns { toast, retry }.
/** @param {Map<string, number>} state @param {string} key @param {number} [max] @returns {{ toast: boolean, retry: boolean }} */
export function lspFailed(state, key, max = LSP_MAX_FAILURES) {
  const count = (state.get(key) ?? 0) + 1;
  state.set(key, count);
  return { toast: count === 1, retry: count < max };
}

/** @param {Map<string, number>} state @param {string} key @param {number} [max] @returns {boolean} */
export const lspMayStart = (state, key, max = LSP_MAX_FAILURES) => (state.get(key) ?? 0) < max;

// features.lsp off: no new bridge start. A connection that is already up keeps running.
export const LSP_OFF_MESSAGE = "Language server is off: turn on features.lsp in Settings (⌘,).";

/** @param {boolean} enabled @param {Map<string, number>} state @param {string} key @param {number} [max] @returns {boolean} */
export const lspMayConnect = (enabled, state, key, max = LSP_MAX_FAILURES) => enabled && lspMayStart(state, key, max);

/** @param {string} rel @returns {LspServer | null} */
export function serverFor(rel) {
  const ext = String(rel ?? "").split(".").pop()?.toLowerCase() ?? "";
  const hit = rel?.includes(".") ? BY_EXTENSION[ext] : undefined;
  return hit ? { ...hit.server, languageId: hit.languageId } : null;
}

// The Herdr runtime has no TextEncoder / TextDecoder: UTF-8 by hand.
/** @param {string} text @returns {Uint8Array} */
export function utf8Encode(text) {
  const out = [];
  for (const char of String(text)) {
    const code = /** @type {number} */ (char.codePointAt(0));
    if (code < 0x80) {
      out.push(code);
    } else if (code < 0x800) {
      out.push(0xC0 | (code >> 6), 0x80 | (code & 0x3F));
    } else if (code < 0x10000) {
      out.push(0xE0 | (code >> 12), 0x80 | ((code >> 6) & 0x3F), 0x80 | (code & 0x3F));
    } else {
      out.push(0xF0 | (code >> 18), 0x80 | ((code >> 12) & 0x3F), 0x80 | ((code >> 6) & 0x3F), 0x80 | (code & 0x3F));
    }
  }
  return Uint8Array.from(out);
}

/** @param {Uint8Array} bytes @returns {string} */
export function utf8Decode(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length;) {
    const first = bytes[i];
    const size = first < 0x80 ? 1 : first < 0xE0 ? 2 : first < 0xF0 ? 3 : 4;
    let code = size === 1 ? first : first & (0xFF >> (size + 1));
    for (let k = 1; k < size; k += 1) {
      code = (code << 6) | (bytes[i + k] & 0x3F);
    }
    out += String.fromCodePoint(code);
    i += size;
  }
  return out;
}

/** @param {unknown} message @returns {string} */
export function encodeMessage(message) {
  const body = JSON.stringify(message);
  return `Content-Length: ${utf8Encode(body).length}${HEADER_END}${body}`;
}

// Collects bytes from the socket and returns every complete message. Content-Length counts bytes,
// so the buffer stays bytes until a whole body is in.
export class FrameDecoder {
  constructor() {
    /** @type {Uint8Array} */
    this.buffer = new Uint8Array(0);
  }

  /** @param {Uint8Array | string} chunk @returns {any[]} */
  push(chunk) {
    const bytes = typeof chunk === "string" ? utf8Encode(chunk) : chunk;
    const joined = new Uint8Array(this.buffer.length + bytes.length);
    joined.set(this.buffer);
    joined.set(bytes, this.buffer.length);
    this.buffer = joined;
    const messages = [];
    for (;;) {
      const headerEnd = indexOfHeaderEnd(this.buffer);
      if (headerEnd < 0) {
        return messages;
      }
      const header = utf8Decode(this.buffer.slice(0, headerEnd));
      const match = LENGTH_HEADER.exec(header);
      const start = headerEnd + HEADER_END.length;
      if (!match) {
        this.buffer = this.buffer.slice(start);
        continue;
      }
      const end = start + Number(match[1]);
      if (this.buffer.length < end) {
        return messages;
      }
      const body = utf8Decode(this.buffer.slice(start, end));
      this.buffer = this.buffer.slice(end);
      try {
        messages.push(JSON.parse(body));
      } catch {
        // A broken body is skipped; the next frame still parses.
      }
    }
  }
}

/** @param {Uint8Array} bytes */
function indexOfHeaderEnd(bytes) {
  const CR = 13;
  const LF = 10;
  for (let i = 0; i + 3 < bytes.length; i += 1) {
    if (bytes[i] === CR && bytes[i + 1] === LF && bytes[i + 2] === CR && bytes[i + 3] === LF) {
      return i;
    }
  }
  return -1;
}

/** @param {string} path */
export const pathToUri = (path) => `file://${String(path).split("/").map((part) => encodeURIComponent(part)).join("/")}`;

/** @param {string} uri */
export const uriToPath = (uri) => decodeURIComponent(String(uri).replace(/^file:\/\//, ""));

// LSP positions are 0-based lines and UTF-16 columns; JS string offsets are UTF-16 too.
/** @param {string} text @param {number} offset @returns {{line: number, character: number}} */
export function positionAt(text, offset) {
  const before = String(text).slice(0, Math.max(0, offset));
  const line = before.split("\n").length - 1;
  return { line, character: before.length - (before.lastIndexOf("\n") + 1) };
}

/** @param {string} text @param {{line: number, character: number}} position @returns {number} */
export function offsetAt(text, position) {
  const lines = String(text).split("\n");
  let offset = 0;
  for (let i = 0; i < Math.min(position.line, lines.length); i += 1) {
    offset += lines[i].length + 1;
  }
  const line = lines[position.line] ?? "";
  return Math.min(offset + Math.min(position.character, line.length), String(text).length);
}

/** @param {string} text @param {number} offset @returns {string} */
export function wordAt(text, offset) {
  const left = /[\w$]*$/.exec(String(text).slice(0, offset))?.[0] ?? "";
  const right = /^[\w$]*/.exec(String(text).slice(offset))?.[0] ?? "";
  return left + right;
}

/** @param {number} id @param {string} rootPath */
export function initializeRequest(id, rootPath) {
  return {
    jsonrpc: "2.0", id, method: "initialize",
    params: {
      initializationOptions: {},
      processId: /** @type {number | null} */ (null),
      rootUri: pathToUri(rootPath),
      workspaceFolders: [{ uri: pathToUri(rootPath), name: rootPath.split("/").pop() }],
      capabilities: {
        textDocument: {
          synchronization: { didSave: true },
          publishDiagnostics: { relatedInformation: true },
          definition: {}, implementation: {}, references: {}, rename: { prepareSupport: false },
        },
        workspace: { symbol: {}, workspaceFolders: true, configuration: true },
      },
    },
  };
}

/** @param {string} method @param {unknown} params */
export const notification = (method, params) => ({ jsonrpc: "2.0", method, params });

/** @param {number} id @param {string} method @param {unknown} params */
export const request = (id, method, params) => ({ jsonrpc: "2.0", id, method, params });

/** @param {string} path @param {string} languageId @param {number} version @param {string} text */
export const didOpen = (path, languageId, version, text) => notification("textDocument/didOpen", { textDocument: { uri: pathToUri(path), languageId, version, text } });

/** @param {string} path @param {number} version @param {string} text */
export const didChange = (path, version, text) => notification("textDocument/didChange", { textDocument: { uri: pathToUri(path), version }, contentChanges: [{ text }] });

/** @param {string} path @param {{line: number, character: number}} position */
export const positionParams = (path, position) => ({ textDocument: { uri: pathToUri(path) }, position });

/** @param {string} root @param {string} path */
function relTo(root, path) {
  return path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path;
}

// publishDiagnostics -> Problems panel items ({rel, line, col, level, message, rule}, 1-based).
/** @param {string} root @param {{uri: string, diagnostics?: any[]}} params */
export function diagnosticsToItems(root, params) {
  const rel = relTo(root, uriToPath(params.uri));
  return (params.diagnostics ?? []).map((diagnostic) => ({
    rel,
    line: (diagnostic.range?.start?.line ?? 0) + 1,
    col: (diagnostic.range?.start?.character ?? 0) + 1,
    endLine: (diagnostic.range?.end?.line ?? diagnostic.range?.start?.line ?? 0) + 1,
    endCol: (diagnostic.range?.end?.character ?? diagnostic.range?.start?.character ?? 0) + 1,
    level: SEVERITY[diagnostic.severity ?? 1] ?? "error",
    message: String(diagnostic.message ?? ""),
    rule: [diagnostic.source, diagnostic.code].filter((part) => part !== undefined && part !== null && part !== "").join(" "),
  }));
}

// LSP diagnostics are kept per root and file; the Problems panel and status bar read them merged with
// the check runs (`herdr-vscode.checks`), as an "lsp" script of the same root.
/** @param {Record<string, any>} checks @param {Record<string, Record<string, any[]>>} lsp */
export function mergeLspChecks(checks, lsp) {
  /** @type {Record<string, any>} */
  const merged = {};
  for (const [root, entry] of Object.entries(checks ?? {})) {
    const scripts = (entry.scripts ?? []).filter((/** @type {string} */ script) => script !== LSP_SOURCE);
    const items = (entry.items ?? []).filter((/** @type {any} */ item) => item.source !== LSP_SOURCE);
    merged[root] = { ...entry, scripts, items };
  }
  for (const [root, files] of Object.entries(lsp ?? {})) {
    const diagnostics = Object.values(files ?? {}).flat().map((/** @type {any} */ item) => ({ ...item, source: LSP_SOURCE }));
    if (!diagnostics.length) {
      continue;
    }
    const entry = merged[root] ?? {};
    merged[root] = {
      ...entry,
      at: entry.at ?? Date.now(),
      scripts: [...(entry.scripts ?? []), LSP_SOURCE],
      items: [...(entry.items ?? []), ...diagnostics],
    };
  }
  return merged;
}

/** @typedef {{ root: string, rel: string, line: number, col: number, label: string, detail: string }} LspRow */

// Location | Location[] | LocationLink[] -> rows (definition, references).
/** @param {string} root @param {any} result @returns {LspRow[]} */
export function locationRows(root, result) {
  const list = Array.isArray(result) ? result : result ? [result] : [];
  return list.map((location) => {
    const uri = location.targetUri ?? location.uri;
    const range = location.targetSelectionRange ?? location.range ?? location.targetRange;
    const rel = relTo(root, uriToPath(uri));
    const line = (range?.start?.line ?? 0) + 1;
    return { root, rel, line, col: (range?.start?.character ?? 0) + 1, label: `${rel}:${line}`, detail: "" };
  });
}

const SYMBOL_KINDS = ["", "File", "Module", "Namespace", "Package", "Class", "Method", "Property", "Field", "Constructor", "Enum", "Interface", "Function", "Variable", "Constant", "String", "Number", "Boolean", "Array", "Object", "Key", "Null", "EnumMember", "Struct", "Event", "Operator", "TypeParameter"];

/** @param {string} root @param {any[]} result @returns {LspRow[]} */
export function symbolRows(root, result) {
  return (result ?? []).filter((symbol) => symbol.location?.uri).map((symbol) => {
    const [row] = locationRows(root, symbol.location);
    const container = symbol.containerName ? ` · ${symbol.containerName}` : "";
    return { ...row, label: String(symbol.name), detail: `${SYMBOL_KINDS[symbol.kind] ?? "Symbol"}${container} · ${row.rel}:${row.line}` };
  });
}

// WorkspaceEdit (changes or documentChanges) -> { path: TextEdit[] }.
/** @param {any} edit @returns {Record<string, any[]>} */
export function workspaceEditFiles(edit) {
  /** @type {Record<string, any[]>} */
  const files = {};
  for (const [uri, edits] of Object.entries(edit?.changes ?? {})) {
    files[uriToPath(uri)] = [...(files[uriToPath(uri)] ?? []), ...(/** @type {any[]} */ (edits))];
  }
  for (const change of edit?.documentChanges ?? []) {
    if (change.textDocument?.uri && change.edits) {
      const path = uriToPath(change.textDocument.uri);
      files[path] = [...(files[path] ?? []), ...change.edits];
    }
  }
  return files;
}

/** @param {string} text @param {any[]} edits */
export function normalizeTextEdits(text, edits) {
  return (edits ?? []).flatMap((edit) => {
    if (edit?.kind === "create" || edit?.kind === "delete") {
      return [];
    }
    if (!edit?.range) {
      return [];
    }
    return [{ start: offsetAt(text, edit.range.start), end: offsetAt(text, edit.range.end), newText: String(edit.newText ?? "") }];
  });
}

// Applies TextEdits to a text, last edit first so earlier offsets stay right.
/** @param {string} text @param {any[]} edits @returns {string} */
export function applyEdits(text, edits) {
  const spans = normalizeTextEdits(text, edits)
    .sort((first, second) => second.start - first.start || second.end - first.end);
  let out = String(text);
  for (const span of spans) {
    out = out.slice(0, span.start) + span.newText + out.slice(span.end);
  }
  return out;
}

// The bridge prints one line with the port it listens on.
/** @param {string} output @returns {number | null} */
export function portFromOutput(output) {
  const match = /LSP_BRIDGE_PORT=(\d+)/.exec(String(output ?? ""));
  return match ? Number(match[1]) : null;
}
