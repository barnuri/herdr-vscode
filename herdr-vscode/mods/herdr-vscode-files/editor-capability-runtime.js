import { getEditorSelectionsCapability } from "./caps-editor-selections.js";
import { getEditorDecorationsCapability } from "./caps-editor-decorations.js";
import { getEditorViewportCapability } from "./caps-editor-viewport.js";
import { getEditorOptionsCapability } from "./caps-editor-options.js";
import { getEditorCaretCapability } from "./caps-editor-caret.js";
import { getClipboardImageCapability } from "./caps-clipboard-image.js";
import { getClipboardRichCapability } from "./caps-clipboard-rich.js";
import { getWebviewCapability } from "./caps-webview.js";

/** @typedef {"editorSelections"|"editorDecorations"|"editorViewport"|"editorOptions"|"editorCaret"|"clipboardImage"|"clipboardRich"|"webview"} CapabilityName */

const adapters = Object.freeze({
  editorSelections: getEditorSelectionsCapability,
  editorDecorations: getEditorDecorationsCapability,
  editorViewport: getEditorViewportCapability,
  editorOptions: getEditorOptionsCapability,
  editorCaret: getEditorCaretCapability,
  clipboardImage: getClipboardImageCapability,
  clipboardRich: getClipboardRichCapability,
  webview: getWebviewCapability,
});

/** @type {Map<CapabilityName, unknown>} */
const installedHosts = new Map();
/** @type {Map<CapabilityName, unknown>} */
const resolved = new Map();

/** @param {CapabilityName} name @param {unknown} host */
export function installEditorCapabilityHost(name, host) {
  installedHosts.set(name, host);
  resolved.delete(name);
}

/** @param {CapabilityName} name */
export function editorCapability(name) {
  if (!resolved.has(name)) {
    resolved.set(name, adapters[name](installedHosts.get(name)));
  }
  return resolved.get(name) ?? null;
}

/** @param {CapabilityName} name @param {(key: string) => boolean} isEnabled */
export function activeEditorCapability(name, isEnabled) {
  if (!isEnabled(featureToggleFor(name))) {
    return null;
  }
  return editorCapability(name);
}

/** @param {CapabilityName} name */
export function featureToggleFor(name) {
  return ({
    editorSelections: "multiCursor",
    editorDecorations: "editorDecorations",
    editorViewport: "editorViewport",
    editorOptions: "editorOptions",
    editorCaret: "caretCompletions",
    clipboardImage: "markdownPasteImages",
    clipboardRich: "richCopyDrop",
    webview: "markdownExtendedPreview",
  })[name];
}
