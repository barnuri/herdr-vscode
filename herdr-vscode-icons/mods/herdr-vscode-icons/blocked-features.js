import { debugAdapterCapability } from "./caps-debug.js";
import { editorIntegrationsCapability } from "./caps-editor-integrations.js";
import { notebookCapability } from "./caps-notebooks.js";
import { buildBlockedRegistrations, registrationsForOwner } from "./blocked-wiring.js";
import { editorDecorationsCapability } from "./caps-blocked-editor.js";
import { mergeEditorCapability } from "./caps-blocked-merge.js";
import { terminalEventsCapability } from "./caps-blocked-terminal.js";
import { extensionLifecycleCapability } from "./caps-blocked-extensions.js";
import { workbenchLayoutCapability } from "./caps-blocked-workbench.js";
import { accessibilityCapability } from "./caps-blocked-accessibility.js";
import { productIconCapability } from "./caps-blocked-icons.js";
import { languageServiceCapability } from "./caps-language-service.js";
import { editorLanguageCapability } from "./caps-language-ui.js";
import { editorNavigationCapability } from "./caps-editor-navigation.js";
import { semanticTokenCapability } from "./caps-semantic-tokens.js";

/** @type {Record<string, object>} */
const installed = {};
let featureIsEnabled = () => false;
import { modalInputCapability } from "./caps-blocked-modal-input.js";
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
  return featureIsEnabled(feature) ? detect(installed[feature] ?? {}) : null;
}

/** @param {(feature: string) => boolean} check */
export function installBlockedFeatureToggle(check) {
  featureIsEnabled = check;
}

/** @param {string} feature @param {object} host */
export function installBlockedFeatureHost(feature, host) {
  installed[feature] = host;
}

export function clearBlockedFeatureHosts() {
  featureIsEnabled = () => false;
  for (const feature of Object.keys(installed)) {
    delete installed[feature];
  }
}

export const blockedEditorDecorations = () => active("blockedEditorDecorations", editorDecorationsCapability);
export const blockedMergeEditor = () => active("blockedMergeEditor", mergeEditorCapability);
export const blockedTerminalEvents = () => active("blockedTerminalEvents", terminalEventsCapability);
export const blockedExtensionLifecycle = () => active("blockedExtensionLifecycle", extensionLifecycleCapability);
export const blockedWorkbenchLayout = () => active("blockedWorkbenchLayout", workbenchLayoutCapability);
export const blockedAccessibility = () => active("blockedAccessibility", accessibilityCapability);
export const blockedProductIcons = () => active("blockedProductIcons", productIconCapability);
export const blockedLanguageService = () => active("languageIntelligence", languageServiceCapability);
export const blockedLanguageUi = (kind) => active("languageIntelligence", (host) => editorLanguageCapability(host, kind));
export const blockedEditorNavigation = () => active("editorInlineUi", editorNavigationCapability);
export const blockedInlineAi = () => active("inlineAi", (host) => editorLanguageCapability(host, "ghostText") ?? editorLanguageCapability(host, "inlineWidget"));
export const blockedSemanticTokens = () => active("languageIntelligence", semanticTokenCapability);

export function blockedFeatureRegistrations(host, enabled) {
  const featureEnabled = enabled ?? (() => true);
  return buildBlockedRegistrations({
    debug: featureEnabled("debug") ? debugAdapterCapability(host) : null,
    editorIntegrations: featureEnabled("editorIntegrations") ? editorIntegrationsCapability(host) : null,
    notebooks: featureEnabled("notebooks") ? notebookCapability(host) : null,
  });
}

export function blockedOwnerRegistration(owner, host, enabled) {
  return registrationsForOwner(blockedFeatureRegistrations(host, enabled), owner);
}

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
export const partialEditor = () => active("blockedPartialEditor", partialEditorCapability);
export const partialSettingsSync = () => active("blockedSettingsSync", settingsSyncCapability);
export const partialKeybindings = () => active("blockedKeybindings", keybindingsCapability);
export const partialEditorGroups = () => active("blockedEditorGroups", editorGroupsCapability);
export const partialExtensions = () => active("blockedExtensionLifecycle", extensionDetailsCapability);
export const partialPathCompletion = () => active("blockedPathCompletion", pathCompletionCapability);
export const partialAccessibility = () => active("blockedAccessibilitySignals", accessibilitySignalsCapability);
export const partialRebase = () => active("blockedRebaseLaunchpad", rebaseLaunchpadCapability);
