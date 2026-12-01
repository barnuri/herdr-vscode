import * as herdr from "herdr";
import { featureEnabled } from "./settings.js";
import { editorDecorationsCapability } from "./caps-blocked-editor.js";
import { mergeEditorCapability } from "./caps-blocked-merge.js";
import { terminalEventsCapability } from "./caps-blocked-terminal.js";
import { extensionLifecycleCapability } from "./caps-blocked-extensions.js";
import { workbenchLayoutCapability } from "./caps-blocked-workbench.js";
import { accessibilityCapability } from "./caps-blocked-accessibility.js";
import { productIconCapability } from "./caps-blocked-icons.js";
import { partialEditorCapability } from "./caps-partial-editor.js";
import { settingsSyncCapability } from "./caps-partial-settings-sync.js";
import { keybindingsCapability } from "./caps-partial-keybindings.js";
import { editorGroupsCapability } from "./caps-partial-workbench.js";
import { extensionDetailsCapability } from "./caps-partial-extensions.js";
import { pathCompletionCapability } from "./caps-partial-completion.js";
import { accessibilitySignalsCapability } from "./caps-partial-accessibility.js";
import { rebaseLaunchpadCapability } from "./caps-partial-rebase.js";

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
export const partialEditor = () => active("blockedPartialEditor", partialEditorCapability);
export const partialSettingsSync = () => active("blockedSettingsSync", settingsSyncCapability);
export const partialKeybindings = () => active("blockedKeybindings", keybindingsCapability);
export const partialEditorGroups = () => active("blockedEditorGroups", editorGroupsCapability);
export const partialExtensions = () => active("blockedExtensionLifecycle", extensionDetailsCapability);
export const partialPathCompletion = () => active("blockedPathCompletion", pathCompletionCapability);
export const partialAccessibility = () => active("blockedAccessibilitySignals", accessibilitySignalsCapability);
export const partialRebase = () => active("blockedRebaseLaunchpad", rebaseLaunchpadCapability);
