// Editor commands on the open file's EditorState (VS Code's line, comment, case, sort, selection and
// format commands). keys.json and the palette send them as herdr-vscode-files.<command>. Each one is
// applied with a single `replace` of the changed span, so ⌘Z undoes it in one step.
import { exec } from "herdr";
import {
  toggleLineComment, toggleBlockComment, moveLines, copyLines, deleteLines, joinLines, indentLines, transformCase, sortLines,
  expandLineSelection, insertLine, deleteDuplicateLines, reverseLines, transposeCharacters, deleteAllSide, duplicateSelection, transformWords,
  trimTrailingWhitespace, expandSelection, shrinkSelection, diffSpan, autoCloseEdit, commentTokensFor, formatterFor, formatResult, FORMAT_MAX_CHARS,
} from "./edit-core.js";
import { featureEnabled, getSetting } from "./settings.js";
import { logError, toast } from "./log.js";
import { applyEditorWiringCommand, editorCommandTitles } from "./editor-wiring-core.js";
import { partialEditor } from "./blocked-features.js";
import { formatEditCapability, partialFeatureWiring } from "./partial-feature-core.js";
import { saveActionKinds } from "./lsp-feature-core.js";

const MOD = "herdr-vscode-files";
const TOAST_MS = 4000;
const NO_FORMATTER = "Supported: prettier (JS, TS, JSON, CSS, HTML, Markdown, YAML), ruff or black (Python), gofmt (Go), rustfmt (Rust).";
/** The language settings that pick a file's formatter and comment style. */
const languageSettings = () => ({ defaultFormatter: getSetting("editor", "defaultFormatter", "auto"), associations: getSetting("files", "associations", {}) });

/** @typedef {{ text: string, sel: { start: number, end: number }, rel: string, unit: string }} EditInput */
/** @type {Record<string, (input: EditInput) => { text: string, start: number, end: number } | null>} */
const TRANSFORMS = {
  toggleLineComment: ({ text, sel, rel }) => {
    const { line, block } = commentTokensFor(rel, languageSettings());
    if (line) {
      return toggleLineComment(text, sel, line);
    }
    return block ? toggleBlockComment(text, sel, block) : null;
  },
  toggleBlockComment: ({ text, sel, rel }) => {
    const { block } = commentTokensFor(rel, languageSettings());
    return block ? toggleBlockComment(text, sel, block) : null;
  },
  moveLinesUp: ({ text, sel }) => moveLines(text, sel, -1),
  moveLinesDown: ({ text, sel }) => moveLines(text, sel, 1),
  copyLinesUp: ({ text, sel }) => copyLines(text, sel, -1),
  copyLinesDown: ({ text, sel }) => copyLines(text, sel, 1),
  deleteLines: ({ text, sel }) => deleteLines(text, sel),
  joinLines: ({ text, sel }) => joinLines(text, sel),
  indentLines: ({ text, sel, unit }) => indentLines(text, sel, unit, 1),
  outdentLines: ({ text, sel, unit }) => indentLines(text, sel, unit, -1),
  transformToUppercase: ({ text, sel }) => transformCase(text, sel, "upper"),
  transformToLowercase: ({ text, sel }) => transformCase(text, sel, "lower"),
  transformToTitlecase: ({ text, sel }) => transformCase(text, sel, "title"),
  sortLinesAscending: ({ text, sel }) => sortLines(text, sel, false),
  sortLinesDescending: ({ text, sel }) => sortLines(text, sel, true),
  expandLineSelection: ({ text, sel }) => expandLineSelection(text, sel),
  insertLineBelow: ({ text, sel }) => insertLine(text, sel, 1),
  insertLineAbove: ({ text, sel }) => insertLine(text, sel, -1),
  deleteDuplicateLines: ({ text, sel }) => deleteDuplicateLines(text, sel),
  reverseLines: ({ text, sel }) => reverseLines(text, sel),
  transposeCharacters: ({ text, sel }) => transposeCharacters(text, sel),
  deleteAllLeft: ({ text, sel }) => deleteAllSide(text, sel, -1),
  deleteAllRight: ({ text, sel }) => deleteAllSide(text, sel, 1),
  duplicateSelection: ({ text, sel }) => duplicateSelection(text, sel),
  transformToSnakeCase: ({ text, sel }) => transformWords(text, sel, "snake"),
  transformToKebabCase: ({ text, sel }) => transformWords(text, sel, "kebab"),
  transformToCamelCase: ({ text, sel }) => transformWords(text, sel, "camel"),
  trimTrailingWhitespace: ({ text, sel }) => trimTrailingWhitespace(text, sel),
};
const SELECTION_STEPS = { expandSelection, shrinkSelection };

/** Runs the file's formatter on text: { status: "ok", text } | { status: "none" | "missing" } | { status: "error", error }. */
async function formatText(/** @type {any} */ file, /** @type {string} */ text) {
  const formatter = formatterFor(file.rel, languageSettings());
  if (!formatter || file.on) {
    return { status: "none" };
  }
  if (text.length > FORMAT_MAX_CHARS) {
    return { status: "error", error: `The file is too large to format here (over ${FORMAT_MAX_CHARS.toLocaleString()} characters).` };
  }
  const result = await exec("sh", ["-c", formatter.script, "herdr-vscode-format", text, file.rel], { cwd: file.root }).catch(/** @returns {null} */ () => null);
  const out = formatResult(result, text, formatter.name);
  if (out.status === "error") {
    logError(MOD, `${formatter.name} failed`, `${file.root}/${file.rel}: ${out.error}`);
  }
  return out.status === "missing" ? { status: "missing", name: formatter.name } : out;
}

function formatToast(/** @type {any} */ out, /** @type {string} */ rel) {
  const name = rel.split("/").pop();
  if (out.status === "none") {
    toast(MOD, /** @type {any} */ ({ title: `There is no formatter for '${name}' files installed.`, body: NO_FORMATTER, timeout: TOAST_MS }));
  } else if (out.status === "missing") {
    toast(MOD, /** @type {any} */ ({ title: `${out.name} is not installed`, body: `Install ${out.name} to format '${name}'. ${NO_FORMATTER}`, timeout: TOAST_MS }));
  } else if (out.status === "error") {
    toast(MOD, /** @type {any} */ ({ title: "Format failed", body: out.error, level: "error", timeout: TOAST_MS }));
  }
}

/** @type {Object<string, any>} */
export const editMethods = {
  // A key or palette command for the open editor. Unknown commands and read-only views do nothing.
  availableEditorCommands() {
    return editorCommandTitles(this.editorCapabilities ?? {});
  },

  /** @param {string} command @param {any} cx @param {any} [args] */
  runEditCommand(command, cx, args = {}) {
    const { editor, file } = this;
    if (!editor || !file || this.recoveryLoading || this.conflict?.recovery) {
      return;
    }
    const wired = applyEditorWiringCommand(this.editorCapabilities ?? {}, editor, command, args);
    if (wired instanceof Promise) {
      cx.spawn(async (/** @type {any} */ spawnCx) => {
        const resolved = await wired;
        if (resolved?.markdown && resolved.image && this.editor === editor && this.file === file) {
          this.applyEdit(editor.value(), { text: resolved.markdown.markdown, start: editor.selected_range().start, end: editor.selected_range().end }, spawnCx);
        }
      });
      return;
    }
    if (wired?.text !== undefined) {
      this.applyEdit(editor.value(), wired, cx);
      if (wired.selections && this.editorCapabilities?.selections) {
        this.editorCapabilities.selections.setSelectedRanges(editor, wired.selections);
      }
      return;
    }
    if (wired) {
      cx.notify();
      return;
    }
    const formatting = partialFeatureWiring("ED-23", partialEditor());
    if (formatting.commands.includes(command)) {
      const result = formatEditCapability(partialEditor(), editor.value(), editor.selected_range());
      if (result) {
        this.applyEdit(editor.value(), result, cx);
      }
      return;
    }
    if (command === "formatDocument") {
      this.formatDocument(cx);
      return;
    }
    const step = /** @type {any} */ (SELECTION_STEPS)[command];
    if (step) {
      const result = step(editor.value(), editor.selected_range(), this.expandState ?? null);
      this.expandState = result.state;
      editor.set_selected_range(result.range);
      cx.notify();
      return;
    }
    const transform = TRANSFORMS[command];
    if (!transform) {
      return;
    }
    const text = editor.value();
    const indent = this.fileIndent(text);
    const unit = indent.insertSpaces ? " ".repeat(indent.tabSize) : "\t";
    const result = transform({ text, sel: editor.selected_range(), rel: this.file.rel, unit });
    if (result) {
      this.applyEdit(text, result, cx);
    }
  },

  /** @param {string} before @param {any} cx */
  applyTypingAssist(before, cx) {
    if (featureEnabled("autoClosingPairs") !== true) {
      return;
    }
    const result = autoCloseEdit(before, this.editor?.value() ?? before);
    if (result) {
      return this.applyEdit(this.editor.value(), result, cx, { baselineOnly: true });
    }
  },

  // Replaces only the changed span (one undo step), then sets the command's selection.
  /** @param {string} before @param {{ text: string, start: number, end: number }} result @param {any} cx */
  applyEdit(before, result, cx, { baselineOnly = false } = {}) {
    const editor = this.editor;
    if (!editor || (!baselineOnly && (this.recoveryLoading || this.conflict?.recovery)) || editor.value() !== before) {
      return;
    }
    if (result.text !== before) {
      const span = diffSpan(before, result.text);
      const replace = () => {
        editor.set_selected_range({ start: span.start, end: span.end });
        editor.replace(span.insert);
        return editor.value();
      };
      const current = this.editorChanges ? this.editorChanges.apply(replace) : replace();
      if (!baselineOnly && this.editorChanges && current !== before) {
        this.recordEditorChange(current, cx);
      }
    }
    editor.set_selected_range({ start: result.start, end: result.end });
    cx.notify();
  },

  // Format Document (⇧⌥F): runs the file's formatter and applies its output as one edit.
  /** @param {any} cx */
  formatDocument(cx) {
    const { editor, file } = this;
    const text = editor?.value();
    if (!file || text === undefined) {
      return;
    }
    cx.spawn(async (/** @type {any} */ cx) => {
      const out = await formatText(file, text);
      if (this.editor !== editor || this.file !== file || this.conflict?.recovery) {
        return;
      }
      if (out.status !== "ok") {
        formatToast(out, file.rel);
        return;
      }
      const range = this.editor?.selected_range() ?? { start: 0, end: 0 };
      const formatted = /** @type {{ status: "ok", text: string }} */ (out).text;
      const length = formatted.length;
      this.applyEdit(text, { text: formatted, start: Math.min(range.start, length), end: Math.min(range.end, length) }, cx);
    });
  },

  // files.codeActionsOnSave runs first, then files.formatOnSave: the text to write on ⌘S. Like VS Code, auto save (quiet)
  // runs neither. A missing formatter or an error keeps the text as it is.
  /** @param {any} file @param {string} text @param {boolean} quiet @param {any} cx */
  async formatForSave(file, text, quiet, cx) {
    if (quiet) {
      return text;
    }
    const actioned = await this.lspSourceActionsForSave(cx, file, text, saveActionKinds(getSetting("files", "codeActionsOnSave", {})));
    if (getSetting("files", "formatOnSave", false) !== true) {
      return actioned;
    }
    const out = await formatText(file, actioned);
    if (out.status === "ok") {
      return /** @type {{ status: "ok", text: string }} */ (out).text;
    }
    if (out.status === "error") {
      formatToast(out, file.rel);
    }
    return actioned;
  },
};
