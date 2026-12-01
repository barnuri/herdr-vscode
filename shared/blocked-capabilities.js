import { debugAdapterCapability } from "./caps-debug.js";
import { editorIntegrationsCapability } from "./caps-editor-integrations.js";
import { notebookCapability } from "./caps-notebooks.js";

/** @param {unknown} host @param {{ debug?: boolean, editorIntegrations?: boolean, notebooks?: boolean }} features */
export function availableBlockedCapabilities(host, features = {}) {
  return {
    debug: features.debug === false ? null : debugAdapterCapability(host),
    editorIntegrations: features.editorIntegrations === false ? null : editorIntegrationsCapability(host),
    notebooks: features.notebooks === false ? null : notebookCapability(host),
  };
}
