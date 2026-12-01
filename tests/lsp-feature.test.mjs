import { test } from "node:test";
import assert from "node:assert/strict";
import {
  codeActionParams, codeActions, codeLenses, completionEditAt, completionItems, completionParams,
  hierarchyRows, hoverModel, inlayHints, semanticTokens, signatureHelpItems, sourceFixKinds,
} from "../shared/lsp-feature-core.js";

test("completion maps candidates and request context", () => {
  const request = completionParams("/r/a.ts", { line: 2, character: 3 }, { triggerKind: 2, triggerCharacter: "." });
  assert.equal(request.textDocument.uri, "file:///r/a.ts");
  assert.equal(request.context.triggerCharacter, ".");
  assert.deepEqual(completionItems({ items: [{ label: "map", kind: 2, insertText: "map", detail: "Array.map" }] })[0], {
    label: "map", kind: 2, detail: "Array.map", documentation: { kind: "plaintext", value: "" },
    insertText: "map", textEdit: null, additionalTextEdits: [], command: null, data: undefined,
  });
});

test("completion edit uses UTF-16 LSP ranges", () => {
  const item = completionItems([{ label: "cat", textEdit: { range: { start: { line: 0, character: 2 }, end: { line: 0, character: 4 } }, newText: "cat" } }])[0];
  assert.deepEqual(completionEditAt("abxx", item), { start: 2, end: 4, newText: "cat" });
});

test("signature and hover responses become display models", () => {
  const signatures = signatureHelpItems({ activeSignature: 1, activeParameter: 0, signatures: [
    { label: "one()", parameters: [] }, { label: "two(value)", documentation: "two docs", parameters: [{ label: "value" }] },
  ] });
  assert.equal(signatures[1].active, true);
  assert.equal(signatures[1].activeParameter, 0);
  assert.deepEqual(hoverModel({ contents: { language: "ts", value: "const x: string" } }), {
    contents: [{ kind: "markdown", value: "```ts\nconst x: string\n```" }], range: null,
  });
});

test("code action models include diagnostics and source fixes", () => {
  const diagnostic = { message: "unused" };
  const params = codeActionParams("/r/a.ts", { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, [diagnostic], 2);
  assert.equal(params.context.triggerKind, 2);
  const actions = codeActions([
    { title: "Fix", kind: "quickfix", edit: {} },
    { title: "Organize", kind: "source.organizeImports", command: {} },
    { title: "Disabled", disabled: { reason: "none" } },
  ]);
  assert.equal(actions.length, 2);
  assert.equal(sourceFixKinds(actions).length, 1);
});

test("inline token responses decode into presentation models", () => {
  assert.deepEqual(inlayHints([{ position: { line: 1, character: 2 }, label: [{ value: ": " }, "string"], paddingRight: true }])[0].label, ": string");
  assert.deepEqual(codeLenses([{ range: { start: {}, end: {} }, command: { title: "2 refs" } }])[0].command.title, "2 refs");
  assert.deepEqual(semanticTokens({ data: [0, 2, 4, 1, 3] }, { tokenTypes: ["x", "function"], tokenModifiers: ["a", "declaration", "b"] }), [
    { line: 0, start: 2, length: 4, type: "function", modifiers: ["a", "declaration"] },
  ]);
});

test("hierarchy responses retain ids and positions", () => {
  const rows = hierarchyRows("/r", [{ uri: "file:///r/a.ts", name: "run", kind: 12, range: {}, selectionRange: {}, data: 1 }]);
  assert.equal(rows[0].name, "run");
  assert.equal(rows[0].data, 1);
});
