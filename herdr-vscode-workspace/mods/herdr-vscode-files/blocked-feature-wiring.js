import {
  completionItems, completionParams, codeActionParams, codeActions, hoverModel, inlayHints,
  codeLenses, semanticTokens, signatureHelpItems, sourceFixKinds, hierarchyRows,
} from "./lsp-feature-core.js";
import { ghostTextState, insertGhostText, peekLocations, reviewDecorations } from "./editor-cap-core.js";

export const ASSIGNED_LANGUAGE_COMMANDS = Object.freeze([
  "showCompletions", "showCompletionDetails", "completionSettings", "showSignatureHelp", "showHover",
  "goToTypeDefinition", "showPeek", "codeActions", "refactor", "sourceFixes", "showInlayHints",
  "semanticHighlighting", "showCodeLens", "callHierarchy", "typeHierarchy", "showGhostText", "inlineChat",
]);

export function languageRegistrations(api) {
  if (!api?.service || !api?.ui) {
    return [];
  }
  return ASSIGNED_LANGUAGE_COMMANDS.map((id) => ({ id, title: id }));
}

export function languageViewModels(request) {
  return {
    completion: completionItems(request.completion),
    completionParams: completionParams(request.path, request.position, request.trigger),
    signatures: signatureHelpItems(request.signatures),
    hover: hoverModel(request.hover),
    actions: codeActions(request.actions),
    actionParams: codeActionParams(request.path, request.range, request.diagnostics, request.triggerKind),
    fixes: sourceFixKinds(request.actions),
    inlays: inlayHints(request.inlays),
    tokens: semanticTokens(request.tokens, request.legend),
    lenses: codeLenses(request.lenses),
    hierarchies: hierarchyRows(request.root, request.hierarchy),
  };
}

export function applyPreparedLanguageEdit(editor, item) {
  const text = editor.value();
  const range = item?.textEdit?.range;
  if (!range) {
    return null;
  }
  const lineStarts = [0];
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === "\n") {
      lineStarts.push(index + 1);
    }
  }
  const offset = (position) => Math.min(text.length, (lineStarts[position.line] ?? text.length) + Math.max(0, position.character ?? 0));
  const start = offset(range.start);
  const end = offset(range.end);
  const newText = String(item.textEdit.newText ?? item.insertText ?? item.label ?? "");
  const next = text.slice(0, start) + newText + text.slice(end);
  editor.set_selected_range({ start: 0, end: text.length });
  editor.replace(next);
  editor.set_selected_range({ start: start + newText.length, end: start + newText.length });
  return next;
}

export function preparedLanguageRuntime(capability, editor, request = {}) {
  if (!capability?.ui) {
    return null;
  }
  const models = languageViewModels(request);
  const popup = models.completion.length ? capability.ui.showPopup(models.completion) : null;
  if (models.signatures.length && capability.ui.capabilities?.includes("popup")) {
    capability.ui.showPopup(models.signatures);
  }
  if (models.hover && capability.ui.capabilities?.includes("hover")) {
    capability.ui.showPopup(models.hover);
  }
  if (models.inlays.length && capability.ui.capabilities?.includes("inlineWidget")) {
    capability.ui.showInline(request.range, models.inlays);
  }
  if (models.tokens.length && capability.ui.capabilities?.includes("decoration")) {
    capability.ui.decorate(models.tokens);
  }
  const ghost = ghostTextState(editor?.value?.() ?? "", request.suggestion ?? "");
  if (ghost.accepts && capability.ui.capabilities?.includes("ghostText")) {
    capability.ui.ghost(request.range, ghost.suffix);
  }
  return { popup, models, ghost };
}

export function preparedReviewRuntime(capability, comments) {
  if (!capability) {
    return null;
  }
  const items = reviewDecorations(comments);
  capability.showReview(items);
  return items;
}

export function preparedQuickFixRuntime(capability, problem, editor) {
  if (!capability) {
    return null;
  }
  const actions = codeActions(problem?.actions);
  capability.showPopup(actions);
  if (actions[0] && editor) {
    applyPreparedLanguageEdit(editor, actions[0]);
  }
  return actions;
}

export function preparedGhostEdit(text, selection, suggestion) {
  const ghost = ghostTextState(text, suggestion);
  return ghost.accepts ? insertGhostText(text, selection, ghost.suffix) : { text, selection: selection?.start ?? 0 };
}

export function preparedPeekRuntime(capability, rows) {
  if (!capability) {
    return null;
  }
  const items = peekLocations(rows);
  capability.showPeek(items);
  return items;
}
