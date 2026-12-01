import { test } from "node:test";
import assert from "node:assert/strict";
import { activeEditorCapability, featureToggleFor, installEditorCapabilityHost } from "../shared/editor-capability-runtime.js";

test("capability runtime: disabled features never resolve a host", () => {
  let factoryCalls = 0;
  installEditorCapabilityHost("editorDecorations", () => {
    factoryCalls++;
    return {};
  });
  assert.equal(activeEditorCapability("editorDecorations", () => false), null);
  assert.equal(factoryCalls, 0);
});

test("capability runtime: enabled absent capability performs no host work", () => {
  let callbackCalls = 0;
  installEditorCapabilityHost("editorViewport", undefined);
  assert.equal(activeEditorCapability("editorViewport", () => true), null);
  assert.equal(callbackCalls, 0);
});

test("capability runtime: every blocker maps to one feature toggle", () => {
  assert.deepEqual([
    "editorSelections",
    "editorDecorations",
    "editorViewport",
    "editorOptions",
    "editorCaret",
    "clipboardImage",
    "clipboardRich",
    "webview",
  ].map(featureToggleFor), [
    "multiCursor",
    "editorDecorations",
    "editorViewport",
    "editorOptions",
    "caretCompletions",
    "markdownPasteImages",
    "richCopyDrop",
    "markdownExtendedPreview",
  ]);
});
