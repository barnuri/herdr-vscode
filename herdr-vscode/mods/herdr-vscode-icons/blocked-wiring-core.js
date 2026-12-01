import { accessibleViewText, accessibilityMode, unfocusedOpacity } from "./blocked-accessibility-core.js";
import { conflictDecorations } from "./blocked-editor-core.js";
import { extensionCommand, mapGalleryResponse, packageImportSpec } from "./blocked-extension-core.js";
import { iconThemeMap, resolveProductIcon } from "./blocked-icons-core.js";
import { floatingWindowSpec, splitGroupRequest, withLockedGroup } from "./blocked-workbench-core.js";

export const BLOCKED_COMMANDS = Object.freeze({
  "view.mergeEditor": "merge",
  "view.splitEditorGroup": "workbench",
  "window.openFloating": "workbench",
  "view.toggleAccessibleView": "accessibility",
  "view.showExtensionsMarketplace": "extensions",
  "extension.install": "extensions",
  "extension.uninstall": "extensions",
  "extension.enable": "extensions",
  "extension.disable": "extensions",
  "extension.importPackage": "extensions",
});

/** @param {string} command @param {Record<string, any>} capabilities */
export function registerBlockedCommand(command, capabilities) {
  const capability = BLOCKED_COMMANDS[command];
  return capability && capabilities[capability] ? command : null;
}

/** @param {Record<string, any>} capabilities */
export function registeredBlockedCommands(capabilities) {
  return Object.keys(BLOCKED_COMMANDS).filter((command) => registerBlockedCommand(command, capabilities));
}

/** @param {Record<string, any>} capabilities @param {Record<string, any>} model */
export async function runBlockedCommand(capabilities, model) {
  const command = model?.command;
  if (!registerBlockedCommand(command, capabilities)) {
    return null;
  }
  if (command === "view.mergeEditor") {
    const groups = capabilities.merge.groups();
    const group = model.groupId ?? groups?.[0]?.id;
    return capabilities.merge.setLayout(group, model.layout);
  }
  if (command === "view.splitEditorGroup") {
    const request = splitGroupRequest(String(model.groupId ?? ""), String(model.side ?? ""));
    return request ? capabilities.workbench.setGroupState(request.groupId, request) : null;
  }
  if (command === "window.openFloating") {
    const spec = floatingWindowSpec(String(model.key ?? ""), model.size);
    return spec ? capabilities.workbench.openWindow(spec) : null;
  }
  if (command === "view.toggleAccessibleView") {
    const items = (model.items ?? []).map(accessibleViewText);
    return capabilities.accessibility.show(items);
  }
  if (command === "view.showExtensionsMarketplace") {
    return mapGalleryResponse(await capabilities.extensions.query(model.query ?? ""));
  }
  if (command === "extension.importPackage") {
    const spec = packageImportSpec(model.id, model.version, Boolean(model.prerelease));
    return spec ? capabilities.extensions.importPackage(spec) : null;
  }
  const action = command.slice("extension.".length);
  const request = extensionCommand(model.id, action);
  if (!request) {
    return null;
  }
  if (action === "install") {
    return capabilities.extensions.install(request.id);
  }
  if (action === "uninstall") {
    return capabilities.extensions.uninstall(request.id);
  }
  return capabilities.extensions.setEnabled(request.id, action === "enable");
}

/** @param {Record<string, any>} capabilities @param {string} editor @param {string} text */
export function setBlockedEditorDecorations(capabilities, editor, text) {
  if (!capabilities.editor) {
    return null;
  }
  const ranges = conflictDecorations(text);
  capabilities.editor.set(editor, ranges);
  return ranges;
}

/** @param {Record<string, any>} capabilities @param {string} terminal @param {(event: any) => void} listener */
export function watchBlockedTerminal(capabilities, terminal, listener) {
  return capabilities.terminal ? capabilities.terminal.watch(terminal, listener) : null;
}

/** @param {Record<string, any>} capabilities @param {Record<string, any>[]} groups @param {string} groupId @param {boolean} locked */
export function lockBlockedGroup(capabilities, groups, groupId, locked) {
  const next = withLockedGroup(groups, groupId, locked);
  if (!next || !capabilities.workbench) {
    return null;
  }
  capabilities.workbench.setGroupState(groupId, { locked: Boolean(locked) });
  return next;
}

/** @param {Record<string, any>} capabilities */
export function blockedAccessibilityView(capabilities) {
  if (!capabilities.accessibility) {
    return null;
  }
  const state = capabilities.accessibility.state();
  return { ...accessibilityMode(state?.screenReader), opacity: unfocusedOpacity(state?.dimUnfocused) };
}

/** @param {Record<string, any>} capabilities @param {string} id @param {string} fallback */
export function blockedProductIcon(capabilities, id, fallback) {
  return capabilities.icons ? resolveProductIcon(iconThemeMap(capabilities.icons.icons()), id, fallback) : fallback;
}

/** @param {Record<string, any>} capabilities @param {Record<string, any>} state @param {string} text */
export function sendBlockedModalInput(capabilities, state, text) {
  return capabilities.modalInput ? capabilities.modalInput.send(state, text) : null;
}
