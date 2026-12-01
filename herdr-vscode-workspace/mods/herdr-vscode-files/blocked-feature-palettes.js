import { blockedLanguageService, blockedLanguageUi, blockedSemanticTokens, blockedInlineAi } from "./blocked-features.js";
import { languageRegistrations } from "./blocked-feature-wiring.js";

function supportsPreparedCommand(name) {
  return ({
    showCompletions: blockedLanguageUi("popup"),
    showCompletionDetails: blockedLanguageUi("popup"),
    completionSettings: blockedLanguageUi("popup"),
    showSignatureHelp: blockedLanguageUi("popup"),
    showHover: blockedLanguageUi("hover"),
    showPeek: blockedLanguageUi("inlineWidget"),
    codeActions: blockedLanguageUi("popup"),
    refactor: blockedLanguageUi("popup"),
    sourceFixes: blockedLanguageUi("popup"),
    showInlayHints: blockedLanguageUi("inlineWidget"),
    semanticHighlighting: blockedSemanticTokens(),
    showCodeLens: blockedLanguageUi("inlineWidget"),
    showGhostText: blockedInlineAi(),
    inlineChat: blockedInlineAi(),
  })[name];
}

export function filesPreparedCommands() {
  const service = blockedLanguageService();
  if (!service) {
    return [];
  }
  const commands = languageRegistrations({ service, ui: {} });
  return commands.filter((command) => supportsPreparedCommand(command.id) !== null || ["goToTypeDefinition", "callHierarchy", "typeHierarchy"].includes(command.id));
}

export function preparedCommandRuntime(command) {
  if (["semanticHighlighting"].includes(command)) {
    return blockedSemanticTokens();
  }
  if (["showCompletions", "showCompletionDetails", "completionSettings", "showSignatureHelp", "codeActions", "refactor", "sourceFixes"].includes(command)) {
    return blockedLanguageUi("popup");
  }
  if (command === "showHover") {
    return blockedLanguageUi("hover");
  }
  if (["showPeek", "showInlayHints", "showCodeLens", "inlineChat"].includes(command)) {
    return blockedLanguageUi("inlineWidget");
  }
  if (command === "showGhostText") {
    return blockedInlineAi();
  }
  return blockedLanguageService();
}
