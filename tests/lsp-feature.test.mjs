import { test } from "node:test";
import assert from "node:assert/strict";
import { initializeRequest } from "../shared/lsp-core.js";
import {
  actionEditsFor, applySaveActions, callRows, diagnosticsAt, quickFixRows, saveActionKinds, withFeatureCapabilities,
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

test("initialize advertises type definition, call hierarchy and code action literals", () => {
  const message = withFeatureCapabilities(initializeRequest(1, "/r"));
  const { textDocument, workspace } = message.params.capabilities;
  assert.deepEqual(textDocument.typeDefinition, {});
  assert.deepEqual(textDocument.callHierarchy, {});
  assert.ok(textDocument.codeAction.codeActionLiteralSupport.codeActionKind.valueSet.includes("source.organizeImports"));
  assert.equal(workspace.applyEdit, true);
  assert.deepEqual(textDocument.definition, {});
  assert.equal(workspace.workspaceFolders, true);
});

test("codeActionParams adds only for source kinds and leaves the context alone otherwise", () => {
  const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
  assert.deepEqual(codeActionParams("/r/a.ts", range, [], 2, ["source.organizeImports"]).context, { diagnostics: [], triggerKind: 2, only: ["source.organizeImports"] });
  assert.deepEqual(codeActionParams("/r/a.ts", range).context, { diagnostics: [], triggerKind: 1 });
});

test("call rows open the caller or the callee", () => {
  const item = { name: "outer", detail: "a", uri: "file:///r/a.ts", range: {}, selectionRange: { start: { line: 4, character: 16 }, end: {} } };
  assert.deepEqual(callRows("/r", "incoming", [{ from: item, fromRanges: [] }]), [
    { root: "/r", rel: "a.ts", line: 5, col: 17, label: "outer", detail: "a · a.ts:5" },
  ]);
  assert.equal(callRows("/r", "outgoing", [{ to: item }])[0].label, "outer");
  assert.deepEqual(callRows("/r", "outgoing", [{ from: item }]), []);
  assert.deepEqual(callRows("/r", "incoming", null), []);
});

const at = (line, from, to) => ({ range: { start: { line, character: from }, end: { line, character: to } } });

test("quick fix context holds the diagnostics that touch the selection", () => {
  const diagnostics = [at(2, 4, 8), at(2, 9, 12), at(5, 0, 3)];
  const caret = { start: { line: 2, character: 8 }, end: { line: 2, character: 8 } };
  assert.deepEqual(diagnosticsAt(diagnostics, caret), [diagnostics[0]]);
  assert.deepEqual(diagnosticsAt(diagnostics, { start: { line: 2, character: 0 }, end: { line: 5, character: 1 } }), diagnostics);
  assert.deepEqual(diagnosticsAt(undefined, caret), []);
});

test("quick fix rows list the preferred action first and keep the action index", () => {
  const actions = codeActions([
    { title: "Move to a new file", kind: "refactor.move" },
    { title: "Add import", kind: "quickfix", isPreferred: true },
    { title: "Disabled", kind: "quickfix", disabled: { reason: "no" } },
  ]);
  assert.deepEqual(quickFixRows(actions), [
    { index: 1, label: "Add import", detail: "quickfix", preferred: true },
    { index: 0, label: "Move to a new file", detail: "refactor.move", preferred: false },
  ]);
});

test("codeActionsOnSave runs the kinds set to true, always or explicit", () => {
  assert.deepEqual(saveActionKinds({ "source.fixAll": "explicit", "source.organizeImports": true, "source.x": "always", "source.y": false, "source.z": "never" }), ["source.fixAll", "source.organizeImports", "source.x"]);
  assert.deepEqual(saveActionKinds(["source.organizeImports", 3, ""]), ["source.organizeImports"]);
  assert.deepEqual(saveActionKinds(undefined), []);
  assert.deepEqual(saveActionKinds("source.fixAll"), []);
});

test("save actions apply the edits for the saved file only, and skip a command-only action", () => {
  const edit = { changes: {
    "file:///r/a.ts": [{ range: { start: { line: 0, character: 0 }, end: { line: 1, character: 0 } }, newText: "" }],
    "file:///r/b.ts": [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, newText: "X" }],
  } };
  const actions = codeActions([{ title: "Organize", kind: "source.organizeImports", edit }, { title: "Run", kind: "source.fixAll", command: { command: "c" } }]);
  assert.equal(actionEditsFor(actions, "/r/a.ts").length, 1);
  assert.equal(applySaveActions("unused\nkeep\n", actions, "/r/a.ts"), "keep\n");
  assert.equal(applySaveActions("same", [actions[1]], "/r/a.ts"), "same");
});
