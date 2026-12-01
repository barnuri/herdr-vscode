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
