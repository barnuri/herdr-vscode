import { test } from "node:test";
import assert from "node:assert/strict";
import {
  encodeMessage, FrameDecoder, positionAt, offsetAt, wordAt, serverFor, diagnosticsToItems, mergeLspChecks,
  locationRows, symbolRows, utf8Encode, utf8Decode, workspaceEditFiles, applyEdits, pathToUri, uriToPath, portFromOutput, didChange, initializeRequest, normalizeTextEdits,
  lspRootFor, lspFailed, lspMayStart, lspMayConnect, LSP_OFF_MESSAGE,
} from "../shared/lsp-core.js";

test("encodeMessage counts bytes, not characters", () => {
  const frame = encodeMessage({ text: "é" });
  const body = JSON.stringify({ text: "é" });
  assert.equal(frame, `Content-Length: ${body.length + 1}\r\n\r\n${body}`);
});

test("FrameDecoder joins split chunks and reads several frames", () => {
  const decoder = new FrameDecoder();
  const both = encodeMessage({ id: 1, text: "ünï" }) + encodeMessage({ id: 2 });
  const bytes = new TextEncoder().encode(both);
  assert.deepEqual(decoder.push(bytes.slice(0, 10)), []);
  assert.deepEqual(decoder.push(bytes.slice(10, 30)), []);
  assert.deepEqual(decoder.push(bytes.slice(30)), [{ id: 1, text: "ünï" }, { id: 2 }]);
  assert.equal(decoder.buffer.length, 0);
});

test("FrameDecoder skips a frame without Content-Length and a broken body", () => {
  const decoder = new FrameDecoder();
  assert.deepEqual(decoder.push("X: 1\r\n\r\nContent-Length: 3\r\n\r\n{x}" + encodeMessage({ ok: true })), [{ ok: true }]);
});

test("positionAt and offsetAt are inverse", () => {
  const text = "ab\ncdé\n\nx";
  for (let offset = 0; offset <= text.length; offset += 1) {
    assert.equal(offsetAt(text, positionAt(text, offset)), offset);
  }
  assert.deepEqual(positionAt(text, 4), { line: 1, character: 1 });
  assert.equal(offsetAt(text, { line: 1, character: 99 }), 6);
  assert.equal(offsetAt(text, { line: 9, character: 0 }), text.length);
});

test("wordAt finds the identifier around the caret", () => {
  assert.equal(wordAt("const fooBar = 1", 8), "fooBar");
  assert.equal(wordAt("a.$x(", 3), "$x");
  assert.equal(wordAt("  ", 1), "");
});

test("serverFor picks the server by extension", () => {
  assert.equal(serverFor("src/a.tsx")?.languageId, "typescriptreact");
  assert.equal(serverFor("a.py")?.id, "pyright");
  assert.equal(serverFor("README.md"), null);
  assert.equal(serverFor("Makefile"), null);
});

test("uris round-trip paths with spaces", () => {
  assert.equal(pathToUri("/a b/c.ts"), "file:///a%20b/c.ts");
  assert.equal(uriToPath(pathToUri("/a b/c#.ts")), "/a b/c#.ts");
});

test("diagnosticsToItems maps to 1-based Problems items", () => {
  const items = diagnosticsToItems("/r", { uri: "file:///r/src/a.ts", diagnostics: [{ range: { start: { line: 2, character: 4 } }, severity: 2, message: "unused", source: "ts", code: 6133 }] });
  assert.deepEqual(items, [{ rel: "src/a.ts", line: 3, col: 5, endLine: 3, endCol: 5, level: "warning", message: "unused", rule: "ts 6133" }]);
});

test("mergeLspChecks adds an lsp script to the root and keeps check items", () => {
  const checks = { "/r": { at: 1, scripts: ["lint"], items: [{ level: "error" }] } };
  const merged = mergeLspChecks(checks, { "/r": { "a.ts": [{ level: "warning" }] }, "/s": { "b.ts": [] } });
  assert.deepEqual(merged["/r"].scripts, ["lint", "lsp"]);
  assert.equal(merged["/r"].items.length, 2);
  assert.equal(merged["/r"].items[1].source, "lsp");
  assert.equal(mergeLspChecks(merged, { "/r": { "a.ts": [{ level: "warning" }] } })["/r"].items.length, 2);
  assert.equal(merged["/s"], undefined);
  assert.deepEqual(checks["/r"].scripts, ["lint"]);
});

test("locationRows reads Location and LocationLink", () => {
  const rows = locationRows("/r", [
    { uri: "file:///r/a.ts", range: { start: { line: 0, character: 2 } } },
    { targetUri: "file:///r/b.ts", targetSelectionRange: { start: { line: 4, character: 0 } } },
  ]);
  assert.deepEqual(rows.map((row) => row.label), ["a.ts:1", "b.ts:5"]);
  assert.equal(rows[0].col, 3);
  assert.deepEqual(locationRows("/r", null), []);
  assert.equal(locationRows("/r", { uri: "file:///r/impl.ts", range: { start: { line: 8, character: 3 } } })[0].line, 9);
});

test("symbolRows labels kind and container", () => {
  const [row] = symbolRows("/r", [{ name: "foo", kind: 12, containerName: "mod", location: { uri: "file:///r/a.ts", range: { start: { line: 1, character: 0 } } } }]);
  assert.equal(row.label, "foo");
  assert.equal(row.detail, "Function · mod · a.ts:2");
});

test("workspaceEditFiles and applyEdits rename in place", () => {
  const files = workspaceEditFiles({
    changes: { "file:///r/a.ts": [{ range: { start: { line: 0, character: 6 }, end: { line: 0, character: 9 } }, newText: "bar" }] },
    documentChanges: [{ textDocument: { uri: "file:///r/a.ts" }, edits: [{ range: { start: { line: 1, character: 0 }, end: { line: 1, character: 3 } }, newText: "bar" }] }],
  });
  assert.deepEqual(Object.keys(files), ["/r/a.ts"]);
  assert.equal(applyEdits("const foo = 1\nfoo()", files["/r/a.ts"]), "const bar = 1\nbar()");
  assert.deepEqual(normalizeTextEdits("x", [{ kind: "create" }, null, {}]), []);
});

test("portFromOutput and request bodies", () => {
  assert.equal(portFromOutput("x\nLSP_BRIDGE_PORT=5123\n"), 5123);
  assert.equal(portFromOutput("nothing"), null);
  assert.equal(didChange("/r/a.ts", 3, "x").params.contentChanges[0].text, "x");
  const initialize = initializeRequest(1, "/r");
  assert.equal(initialize.params.rootUri, "file:///r");
  assert.deepEqual(initialize.params.initializationOptions, {});
  assert.deepEqual(initialize.params.capabilities.textDocument.implementation, {});
  assert.equal(initialize.params.capabilities.textDocument.publishDiagnostics.relatedInformation, true);
});

test("utf8Encode and utf8Decode match TextEncoder", () => {
  const text = "a é € 😀 \u0000";
  assert.deepEqual(utf8Encode(text), new TextEncoder().encode(text));
  assert.equal(utf8Decode(new TextEncoder().encode(text)), text);
});

test("lspRootFor allows only open workspace roots", () => {
  const roots = ["/ws/one", "/ws/two/"];
  assert.equal(lspRootFor("/ws/one", roots), "/ws/one");
  assert.equal(lspRootFor("/ws/two/pkg", roots), "/ws/two/pkg");
  assert.equal(lspRootFor("/ws/onex", roots), null);
  assert.equal(lspRootFor("/Users/me/herdr-vscode", roots, ["/Users/me/herdr-vscode"]), null);
  assert.equal(lspRootFor("/Users/me/herdr-vscode/shared", roots), null);
  assert.equal(lspRootFor(null, roots), null);
});

test("lspRootFor falls back to the open folder without workspace roots", () => {
  assert.equal(lspRootFor("/a/b", [], ["/a/b"]), "/a/b");
  assert.equal(lspRootFor("/a/b/c", [], [null, "/a/b"]), "/a/b/c");
  assert.equal(lspRootFor("/x", [], ["/a/b"]), null);
  assert.equal(lspRootFor("/x", [], []), null);
});

test("lspFailed toasts once and stops retrying after 3 failures", () => {
  const state = new Map();
  assert.deepEqual(lspFailed(state, "k"), { toast: true, retry: true });
  assert.equal(lspMayStart(state, "k"), true);
  assert.deepEqual(lspFailed(state, "k"), { toast: false, retry: true });
  assert.deepEqual(lspFailed(state, "k"), { toast: false, retry: false });
  assert.equal(lspMayStart(state, "k"), false);
  assert.equal(lspMayStart(state, "other"), true);
});

test("features.lsp off blocks new bridge starts and names the setting", () => {
  const state = new Map();
  assert.equal(lspMayConnect(false, state, "k"), false);
  assert.equal(state.has("k"), false);
  assert.equal(lspMayConnect(true, state, "k"), true);
  assert.match(LSP_OFF_MESSAGE, /features\.lsp/);
});
