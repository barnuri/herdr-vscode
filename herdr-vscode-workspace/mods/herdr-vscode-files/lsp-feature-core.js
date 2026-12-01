import { offsetAt, positionParams } from "./lsp-core.js";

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

export function codeActionParams(path, range, diagnostics = [], triggerKind = 1) {
  return {
    textDocument: positionParams(path, range.start).textDocument,
    range,
    context: { diagnostics, triggerKind },
  };
}

export function codeActions(result) {
  return list(result).map((action) => ({
    title: String(action.title ?? ""),
    kind: String(action.kind ?? ""),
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
