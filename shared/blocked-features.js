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
