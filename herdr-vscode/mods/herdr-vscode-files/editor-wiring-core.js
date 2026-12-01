import {
  applyMultiSelectionEdit,
  occurrenceDecorationDescriptors,
  unicodeDecorationDescriptors,
  indentGuideDescriptors,
  bracketPairAt,
  bracketDecorationDescriptors,
  stickyScrollContext,
  minimapModel,
  applyOvertype,
  expandSnippet,
  expandEmmetAbbreviation,
  whitespaceMarkDescriptors,
  rulerGuideLocations,
  occurrenceRanges,
  boxSelectionRanges,
} from "./editor-capabilities-core.js";
import { buildRichCopyPayload, imageDropMarkdown, parseMarkdownRenderBlocks } from "./clipboard-render-core.js";

/** @typedef {{ start: number, end: number }} Range */
/** @typedef {{ anchor: number, active: number }} Selection */

/** @param {unknown} value */
function enabled(value) {
  return value !== null && value !== undefined;
}

/** @param {string} command */
export function editorCapabilityForCommand(command) {
  if (["addSelectionToNextFindMatch", "addCursorsToAllMatches", "columnSelection", "linkedEditing"].includes(command)) {
    return "selections";
  }
  if (["jumpToBracket", "bracketPairColorizer", "indentGuides", "occurrenceHighlight", "unicodeHighlight"].includes(command)) {
    return "decorations";
  }
  if (command === "stickyScroll") {
    return "viewport";
  }
  if (["toggleMinimap", "toggleOvertype", "renderWhitespace", "editorRulers"].includes(command)) {
    return "options";
  }
  if (["insertSnippet", "expandEmmet"].includes(command)) {
    return "caret";
  }
  if (command === "copyWithFormatting" || command === "dropIntoEditor") {
    return "clipboardRich";
  }
  if (command === "pasteMarkdownImage") {
    return "clipboardImage";
  }
  if (command === "renderMarkdownExtensions") {
    return "webview";
  }
  return null;
}

/** @param {Record<string, any>} capabilities @param {string} command */
export function editorCommandEnabled(capabilities, command) {
  const capability = editorCapabilityForCommand(command);
  return capability ? enabled(capabilities?.[capability]) : false;
}

/** @param {Record<string, any>} capabilities */
export function editorCommandTitles(capabilities) {
  const commands = [
    ["addSelectionToNextFindMatch", "Add Selection to Next Find Match"],
    ["addCursorsToAllMatches", "Add Cursors to All Matches"],
    ["columnSelection", "Column Selection"],
    ["linkedEditing", "Linked Editing"],
    ["jumpToBracket", "Go to Bracket"],
    ["bracketPairColorizer", "Refresh Bracket Pair Colours"],
    ["indentGuides", "Refresh Indent Guides"],
    ["occurrenceHighlight", "Refresh Occurrence Highlight"],
    ["unicodeHighlight", "Refresh Unicode Highlight"],
    ["stickyScroll", "Refresh Sticky Scroll"],
    ["toggleMinimap", "Toggle Minimap"],
    ["toggleOvertype", "Toggle Overtype"],
    ["renderWhitespace", "Refresh Render Whitespace"],
    ["editorRulers", "Refresh Rulers"],
    ["insertSnippet", "Insert Snippet"],
    ["expandEmmet", "Expand Emmet Abbreviation"],
    ["copyWithFormatting", "Copy With Formatting"],
    ["dropIntoEditor", "Drop Into Editor"],
    ["pasteMarkdownImage", "Paste Markdown Image"],
    ["renderMarkdownExtensions", "Render Markdown Extensions"],
  ];
  return commands.filter(([command]) => editorCommandEnabled(capabilities, command)).map(([command, title]) => ({ command, title }));
}

/** @param {string} text @param {Range} range */
function selectedWord(text, range) {
  const selected = text.slice(range.start, range.end);
  if (selected) {
    return selected;
  }
  let start = range.start;
  let end = range.end;
  while (start > 0 && /[\p{L}\p{N}_]/u.test(text[start - 1])) {
    start -= 1;
  }
  while (end < text.length && /[\p{L}\p{N}_]/u.test(text[end])) {
    end += 1;
  }
  return start === end ? "" : text.slice(start, end);
}

/** @param {string} text @param {Range} range */
function decorationDescriptors(text, range) {
  const word = selectedWord(text, range);
  return [
    ...bracketDecorationDescriptors(text),
    ...indentGuideDescriptors(text),
    ...unicodeDecorationDescriptors(text),
    ...whitespaceMarkDescriptors(text),
    ...occurrenceDecorationDescriptors(text, word, { caseSensitive: false, activeRange: range }),
  ];
}

/** @param {Record<string, any>} capabilities @param {any} editor @param {string} command @param {any} [args] */
export function applyEditorWiringCommand(capabilities, editor, command, args = {}) {
  if (!editor || !editorCommandEnabled(capabilities, command)) {
    return null;
  }
  const text = editor.value();
  const primary = editor.selected_range();
  if (command === "addSelectionToNextFindMatch" || command === "addCursorsToAllMatches") {
    const ranges = capabilities.selections.selectedRanges(editor);
    const word = selectedWord(text, primary);
    const matches = occurrenceRanges(text, word).map(({ start, end }) => ({ anchor: start, active: end }));
    const next = command === "addCursorsToAllMatches" ? matches : matches.slice(0, Math.min(matches.length, ranges.length + 1));
    capabilities.selections.setSelectedRanges(editor, next);
    return { selections: next };
  }
  if (command === "columnSelection") {
    const anchor = args.anchor ?? { line: args.startLine ?? 0, column: args.startColumn ?? 0 };
    const active = args.active ?? { line: args.endLine ?? 0, column: args.endColumn ?? 0 };
    const ranges = boxSelectionRanges(text, anchor, active);
    capabilities.selections.setSelectedRanges(editor, ranges);
    return { selections: ranges };
  }
  if (command === "linkedEditing") {
    const ranges = capabilities.selections.selectedRanges(editor);
    const edited = applyMultiSelectionEdit(text, ranges, args.text ?? "");
    return { text: edited.text, start: edited.selections[0]?.anchor ?? primary.start, end: edited.selections[0]?.active ?? primary.end, selections: edited.selections };
  }
  if (command === "jumpToBracket") {
    const pair = bracketPairAt(text, primary.start);
    if (!pair) {
      return null;
    }
    const offset = primary.start === pair.open ? pair.close : pair.open;
    editor.set_selected_range({ start: offset, end: offset });
    return { selections: [{ anchor: offset, active: offset }] };
  }
  if (capabilities.decorations && ["bracketPairColorizer", "indentGuides", "occurrenceHighlight", "unicodeHighlight", "renderWhitespace", "editorRulers"].includes(command)) {
    let descriptors = decorationDescriptors(text, primary);
    if (command === "bracketPairColorizer") {
      descriptors = bracketDecorationDescriptors(text);
    } else if (command === "indentGuides") {
      descriptors = indentGuideDescriptors(text, args.tabSize ?? 4);
    } else if (command === "occurrenceHighlight") {
      descriptors = occurrenceDecorationDescriptors(text, selectedWord(text, primary), { activeRange: primary });
    } else if (command === "unicodeHighlight") {
      descriptors = unicodeDecorationDescriptors(text);
    } else if (command === "renderWhitespace") {
      descriptors = whitespaceMarkDescriptors(text, args);
    } else if (command === "editorRulers") {
      descriptors = rulerGuideLocations(args);
    }
    capabilities.decorations.setEditorDecorations(editor, descriptors);
    return { decorations: descriptors };
  }
  if (command === "stickyScroll") {
    const range = capabilities.viewport.visibleRange(editor);
    return { context: stickyScrollContext(text, range, args.maxContexts ?? 3) };
  }
  if (command === "toggleOvertype") {
    const options = { overtype: args.enabled !== false };
    capabilities.options.setEditorOptions(editor, options);
    if (options.overtype && args.insert !== undefined) {
      return applyOvertype(text, primary, String(args.insert));
    }
    return { options };
  }
  if (command === "toggleMinimap" || command === "renderWhitespace" || command === "editorRulers") {
    const options = command === "toggleMinimap"
      ? { minimap: minimapModel(text, args) }
      : command === "renderWhitespace"
        ? { renderWhitespace: args.mode ?? true }
        : { rulers: args.rulers ?? [] };
    capabilities.options.setEditorOptions(editor, options);
    return { options };
  }
  if (command === "insertSnippet" || command === "expandEmmet") {
    const expanded = command === "insertSnippet" ? expandSnippet(args.snippet ?? "") : expandEmmetAbbreviation(args.abbreviation ?? "div");
    capabilities.caret.showCaretPopup(editor, { kind: command === "insertSnippet" ? "snippet" : "emmet", ...expanded });
    return { popup: expanded };
  }
  if (command === "copyWithFormatting") {
    const payload = buildRichCopyPayload({ text, start: primary.start, end: primary.end, ...args });
    capabilities.clipboardRich.writeClipboardRich(payload);
    return { clipboard: payload };
  }
  if (command === "dropIntoEditor") {
    const paths = args.paths ?? capabilities.clipboardRich.readDroppedPaths?.(args.drop) ?? [];
    const insert = Array.isArray(paths) ? paths.join("\n") : "";
    return { text: text.slice(0, primary.start) + insert + text.slice(primary.end), start: primary.start + insert.length, end: primary.start + insert.length };
  }
  if (command === "pasteMarkdownImage") {
    return capabilities.clipboardImage.readClipboardImage().then((image) => ({ image, markdown: imageDropMarkdown(image ?? {}) }));
  }
  if (command === "renderMarkdownExtensions") {
    const parsed = parseMarkdownRenderBlocks(text);
    const handle = capabilities.webview.renderEmbeddedHtml(args.container, parsed.text, { blocks: parsed.descriptors, sandbox: true });
    return { blocks: parsed.descriptors, handle };
  }
  return null;
}
