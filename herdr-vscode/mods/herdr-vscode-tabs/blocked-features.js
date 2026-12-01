import * as herdr from "herdr";
import { featureEnabled } from "./settings.js";
import { editorDecorationsCapability } from "./caps-blocked-editor.js";
import { mergeEditorCapability } from "./caps-blocked-merge.js";
import { terminalEventsCapability } from "./caps-blocked-terminal.js";
import { extensionLifecycleCapability } from "./caps-blocked-extensions.js";
import { workbenchLayoutCapability } from "./caps-blocked-workbench.js";
import { accessibilityCapability } from "./caps-blocked-accessibility.js";
import { productIconCapability } from "./caps-blocked-icons.js";
import { modalInputCapability } from "./caps-blocked-modal-input.js";

/** @param {string} feature @param {(host: object) => any} detect */
function active(feature, detect) {
  return featureEnabled(feature) ? detect(herdr) : null;
}

export const blockedEditorDecorations = () => active("blockedEditorDecorations", editorDecorationsCapability);
export const blockedMergeEditor = () => active("blockedMergeEditor", mergeEditorCapability);
export const blockedTerminalEvents = () => active("blockedTerminalEvents", terminalEventsCapability);
export const blockedExtensionLifecycle = () => active("blockedExtensionLifecycle", extensionLifecycleCapability);
export const blockedWorkbenchLayout = () => active("blockedWorkbenchLayout", workbenchLayoutCapability);
export const blockedAccessibility = () => active("blockedAccessibility", accessibilityCapability);
export const blockedProductIcons = () => active("blockedProductIcons", productIconCapability);
export const blockedModalInput = () => active("blockedModalInput", modalInputCapability);

export function blockedFeatureCapabilities() {
  return {
    editor: blockedEditorDecorations(),
    merge: blockedMergeEditor(),
    terminal: blockedTerminalEvents(),
    extensions: blockedExtensionLifecycle(),
    workbench: blockedWorkbenchLayout(),
    accessibility: blockedAccessibility(),
    icons: blockedProductIcons(),
    modalInput: blockedModalInput(),
  };
}
