import { applyEdits, locationRows, offsetAt, positionParams, workspaceEditFiles } from "./lsp-core.js";

const MARKUP_KIND = Object.freeze({ plain: "plaintext", markdown: "markdown" });

function list(value) {
  return Array.isArray(value) ? value : value == null ? [] : [value];
}

export function completionParams(path, position, trigger = {}) {
  return {
    ...positionParams(path, position),
    context: {
      triggerKind: trigger.triggerKind ?? trigger.kind ?? 1,
      ...(trigger.triggerCharacter ?? trigger.character ? { triggerCharacter: trigger.triggerCharacter ?? trigger.character } : {}),
    },
  };
}

export function completionItems(result) {
  const items = Array.isArray(result) ? result : result?.items ?? [];
  return items.map((item) => ({
    label: String(item.label ?? ""),
    kind: Number(item.kind ?? 0),
    detail: String(item.detail ?? ""),
    documentation: markupText(item.documentation),
    insertText: String(item.insertText ?? item.label ?? ""),
    textEdit: item.textEdit ?? null,
    additionalTextEdits: item.additionalTextEdits ?? [],
    command: item.command ?? null,
    data: item.data,
  })).filter((item) => item.label);
}

export function signatureHelpItems(result) {
  const signatures = result?.signatures ?? [];
  const activeSignature = Math.max(0, Math.min(result?.activeSignature ?? 0, signatures.length - 1));
  return signatures.map((signature, signatureIndex) => ({
    label: String(signature.label ?? ""),
    documentation: markupText(signature.documentation),
    active: signatureIndex === activeSignature,
    activeParameter: Number(signatureIndex === activeSignature ? result?.activeParameter ?? 0 : -1),
    parameters: (signature.parameters ?? []).map((parameter) => ({
      label: parameter.label ?? "",
      documentation: markupText(parameter.documentation),
    })),
  }));
}

export function hoverModel(result) {
  if (!result) {
    return null;
  }
  return { contents: list(result.contents).map(markupText).filter(Boolean), range: result.range ?? null };
}

export function markupText(value) {
  if (typeof value === "string") {
    return { kind: MARKUP_KIND.markdown, value };
  }
  if (typeof value?.language === "string") {
    return { kind: MARKUP_KIND.markdown, value: `\`\`\`${value.language}\n${String(value.value ?? "")}\n\`\`\`` };
  }
  if (typeof value?.value === "string") {
    return { kind: value.kind === MARKUP_KIND.plain ? MARKUP_KIND.plain : MARKUP_KIND.markdown, value: value.value };
  }
  return { kind: MARKUP_KIND.plain, value: "" };
}

export function codeActionParams(path, range, diagnostics = [], triggerKind = 1, only = []) {
  return {
    textDocument: positionParams(path, range.start).textDocument,
    range,
    context: { diagnostics, triggerKind, ...(only.length ? { only } : {}) },
  };
}

export function codeActions(result) {
  return list(result).map((action) => ({
    title: String(action.title ?? ""),
    kind: String(action.kind ?? ""),
    isPreferred: Boolean(action.isPreferred),
    diagnostics: action.diagnostics ?? [],
    disabledReason: String(action.disabled?.reason ?? ""),
    edit: action.edit ?? null,
    textEdit: action.textEdit ?? null,
    insertText: action.insertText ?? null,
    label: action.label ?? null,
    command: action.command ?? null,
    data: action.data,
  })).filter((action) => action.title && !action.disabledReason);
}

export function sourceFixKinds(result) {
  return codeActions(result).filter((action) => action.kind.startsWith("source.fixAll") || action.kind.startsWith("source.organizeImports"));
}

export function inlayHints(result) {
  return list(result).map((hint) => ({
    position: hint.position,
    label: list(hint.label).map((part) => typeof part === "string" ? part : String(part?.value ?? "")).join(""),
    kind: Number(hint.kind ?? 0),
    paddingLeft: Boolean(hint.paddingLeft),
    paddingRight: Boolean(hint.paddingRight),
  }));
}

export function semanticTokens(result, legend) {
  const data = result?.data ?? [];
  const tokens = [];
  let line = 0;
  let start = 0;
  for (let index = 0; index + 4 < data.length; index += 5) {
    const [deltaLine, deltaStart, length, tokenType, tokenModifiers] = data.slice(index, index + 5);
    line += deltaLine;
    start = deltaLine === 0 ? start + deltaStart : deltaStart;
    const modifiers = (legend?.tokenModifiers ?? []).filter((_, bit) => (tokenModifiers & (1 << bit)) !== 0);
    tokens.push({ line, start, length, type: legend?.tokenTypes?.[tokenType] ?? String(tokenType), modifiers });
  }
  return tokens;
}

export function codeLenses(result) {
  return list(result).map((lens) => ({ range: lens.range, command: lens.command ?? null, data: lens.data })).filter((lens) => lens.range);
}

export function hierarchyRows(root, result) {
  return list(result).map((item) => ({
    root,
    uri: item.uri,
    range: item.range,
    selectionRange: item.selectionRange,
    name: String(item.name ?? ""),
    kind: Number(item.kind ?? 0),
    detail: String(item.detail ?? ""),
    data: item.data,
  }));
}

export function completionEditAt(text, item) {
  if (!item?.textEdit?.range) {
    return null;
  }
  return {
    start: offsetAt(text, item.textEdit.range.start),
    end: offsetAt(text, item.textEdit.range.end),
    newText: String(item.textEdit.newText ?? item.insertText ?? item.label ?? ""),
  };
}

const CODE_ACTION_KINDS = ["quickfix", "refactor", "refactor.extract", "refactor.inline", "refactor.rewrite", "source", "source.organizeImports", "source.fixAll"];

// What the client says it can do, merged into the initialize request. Without these a server such as
// typescript-language-server answers codeAction with bare commands only.
export function withFeatureCapabilities(message) {
  const capabilities = message.params.capabilities;
  return {
    ...message,
    params: {
      ...message.params,
      capabilities: {
        ...capabilities,
        workspace: { ...capabilities.workspace, applyEdit: true },
        textDocument: {
          ...capabilities.textDocument,
          typeDefinition: {},
          callHierarchy: {},
          codeAction: {
            isPreferredSupport: true,
            disabledSupport: true,
            dataSupport: true,
            resolveSupport: { properties: ["edit"] },
            codeActionLiteralSupport: { codeActionKind: { valueSet: CODE_ACTION_KINDS } },
          },
        },
      },
    },
  };
}

// Incoming ({from}) or outgoing ({to}) calls -> list rows that open the caller or callee.
export function callRows(root, direction, result) {
  return list(result).flatMap((call) => {
    const item = direction === "incoming" ? call.from : call.to;
    if (!item?.uri) {
      return [];
    }
    const [row] = locationRows(root, { uri: item.uri, range: item.selectionRange ?? item.range });
    return [{ ...row, label: String(item.name ?? ""), detail: `${item.detail ? `${item.detail} · ` : ""}${row.rel}:${row.line}` }];
  });
}

function before(first, second) {
  return first.line < second.line || (first.line === second.line && first.character <= second.character);
}

// The diagnostics whose range touches `range` (the quick fix context).
export function diagnosticsAt(diagnostics, range) {
  return list(diagnostics).filter((item) => item?.range && before(item.range.start, range.end) && before(range.start, item.range.end));
}

// Code actions -> overlay rows. `index` is the action's place in the list the viewer keeps.
export function quickFixRows(actions) {
  return actions.map((action, index) => ({
    index,
    label: action.title,
    detail: action.kind,
    preferred: Boolean(action.isPreferred),
  })).toSorted((first, second) => Number(second.preferred) - Number(first.preferred) || first.index - second.index);
}

// codeActionsOnSave -> kinds to run. VS Code values: true / "always" / "explicit" run on save,
// false / "never" / "notAvailable" do not. The old array form lists the kinds.
export function saveActionKinds(setting) {
  if (Array.isArray(setting)) {
    return setting.filter((kind) => typeof kind === "string" && kind);
  }
  if (!setting || typeof setting !== "object") {
    return [];
  }
  return Object.entries(setting).filter(([, value]) => value === true || value === "always" || value === "explicit").map(([kind]) => kind);
}

// The edits a set of resolved code actions makes to one file.
export function actionEditsFor(actions, path) {
  return actions.flatMap((action) => workspaceEditFiles(action.edit)[path] ?? []);
}

// The text after applying one kind's actions to the file; actions with only a command are skipped.
export function applySaveActions(text, actions, path) {
  const edits = actionEditsFor(actions, path);
  return edits.length ? applyEdits(text, edits) : text;
}
