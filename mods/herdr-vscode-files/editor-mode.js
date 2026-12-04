// The file view's language mode and indentation (VS Code's "Change Language Mode" and
// "Select Indentation"): published for the status bar in shared EDITOR_STATUS_KEY, changed
// through the status bar's commands in shared EDITOR_COMMAND_KEY.
import { shared, setShared } from "herdr";
import { languageOf, editorLanguageOf } from "./syntax-core.js";
import {
  EDITOR_STATUS_KEY, EDITOR_COMMAND_KEY, DEFAULT_TAB_SIZE, languageModeOf, languageModeById, resolveIndent,
  applyIndentAction, convertIndentation, editorPosition, withStatusEntry,
} from "./editor-status-core.js";
import { featureEnabled, getSetting } from "./settings.js";
import { fileSettingsContext } from "./settings-core.js";
import { toast } from "./log.js";

const MOD = "herdr-vscode-files";
const NEED_EDIT_TOAST_MS = 3000;

export const editorModeMethods = /** @type {any} */ ({
  // Hand-picked language and indentation per file, for as long as this view lives (like VS Code's
  // per-editor choice).
  modePick() {
    this.modePicks ??= new Map();
    return this.modePicks.get(this.fileKey) ?? {};
  },

  setModePick(/** @type {any} */ change) {
    this.modePicks ??= new Map();
    this.modePicks.set(this.fileKey, { ...this.modePick(), ...change });
  },

  languageMode() {
    return languageModeById(this.modePick().language) ?? languageModeOf(this.file?.rel);
  },

  settingsContext() {
    return fileSettingsContext(this.file, this.languageMode().id);
  },

  // Our preview lexer; a picked mode overrides the file name's.
  lexLanguage() {
    const picked = languageModeById(this.modePick().language);
    return picked ? picked.lex : languageOf(this.file?.rel);
  },

  editorLanguage() {
    const picked = languageModeById(this.modePick().language);
    return (picked ? picked.editor : editorLanguageOf(this.file?.rel)) ?? undefined;
  },

  // Detected once per file and text, like VS Code on load; a pick overrides it.
  fileIndent(/** @type {string} */ text) {
    const context = this.settingsContext();
    const settings = {
      tabSize: Number(getSetting("editor", "tabSize", DEFAULT_TAB_SIZE, context)) || DEFAULT_TAB_SIZE,
      insertSpaces: getSetting("editor", "insertSpaces", true, context) !== false,
      detect: getSetting("editor", "detectIndentation", true, context) !== false,
    };
    if (this.indentSeen?.key !== this.fileKey || this.indentSeen.pick !== this.modePick().indent || this.indentSeen.settings !== JSON.stringify(settings)) {
      this.indentSeen = { key: this.fileKey, pick: this.modePick().indent, settings: JSON.stringify(settings), indent: resolveIndent(text ?? "", settings, this.modePick().indent) };
    }
    return this.indentSeen.indent;
  },

  // The preview's rows: tabs drawn at the file's tab size.
  layoutText(/** @type {any} */ file, /** @type {string} */ text, /** @type {number} */ maxLines) {
    this.layoutMax = maxLines;
    const spaces = " ".repeat(this.fileIndent(text).tabSize);
    const all = text.replace(/\r/g, "").replace(/\t/g, spaces).split("\n");
    return { lines: all.slice(0, maxLines), truncated: all.length > maxLines };
  },

  editorIndentOptions() {
    const indent = this.fileIndent(this.text ?? "");
    return { tab_size: indent.tabSize, hard_tabs: !indent.insertSpaces };
  },

  publishEditorStatus() {
    if (!this.file || this.text === undefined || this.text === null) {
      return;
    }
    const mode = this.languageMode();
    const indent = this.fileIndent(this.text);
    const position = featureEnabled("cursorPosition") && this.editor
      ? editorPosition(this.editor.value(), this.editor.selected_range())
      : null;
    const entry = { language: mode.id, name: mode.name, picked: Boolean(this.modePick().language), insertSpaces: indent.insertSpaces, tabSize: indent.tabSize, editable: Boolean(this.editor), position };
    const signature = JSON.stringify(entry);
    const all = /** @type {Record<string, any>} */ (shared(EDITOR_STATUS_KEY) ?? {});
    const seen = all[this.fileKey];
    if (seen && seen.signature === signature) {
      return;
    }
    setShared(EDITOR_STATUS_KEY, withStatusEntry(all, this.fileKey, { ...entry, signature, at: Date.now() }));
  },

  takeEditorCommand(/** @type {any} */ cx) {
    const posted = /** @type {any} */ (shared(EDITOR_COMMAND_KEY));
    if (!posted || posted.key !== this.fileKey || posted.id === this.editorCommandDone || this.recoveryLoading || this.discarding || this.conflict?.recovery || this.saving) {
      return;
    }
    this.editorCommandDone = posted.id;
    if (posted.cmd === "language") {
      this.setModePick({ language: posted.language === "auto" ? null : posted.language });
      this.relayout(cx, true);
    }
    if (posted.cmd === "indent") {
      this.runIndentAction(posted.action, posted.size, cx);
    }
    this.publishEditorStatus();
    cx.notify();
  },

  runIndentAction(/** @type {string} */ action, /** @type {number | undefined} */ size, /** @type {any} */ cx) {
    const current = this.fileIndent(this.text ?? "");
    const { picked, convert } = applyIndentAction(action, current, size);
    if (convert && !this.editor) {
      toast(MOD, /** @type {any} */ ({ title: "Not editable", body: "Open the file for editing to convert its indentation.", timeout: NEED_EDIT_TOAST_MS }));
      return;
    }
    this.setModePick({ indent: picked ?? undefined });
    if (!picked && this.editor) {
      this.indentSeen = null;
      this.fileIndent(this.editor.value());
    }
    if (convert) {
      const value = this.editor.value();
      const next = convertIndentation(value, convert);
      if (next !== value) {
        this.applyEdit(value, { text: next, start: Math.min(this.editor.selected_range().start, next.length), end: Math.min(this.editor.selected_range().end, next.length) }, cx);
      }
    }
    this.relayout(cx, false);
  },

  // Re-draws the preview rows, re-colors them, and updates the editor's indent; a new language
  // needs a new editor (EditorState has no set_language), keeping its text and selection.
  relayout(/** @type {any} */ cx, /** @type {boolean} */ languageChanged) {
    if (typeof this.text === "string" && this.lines && this.layoutMax) {
      this.lines = this.layoutText(this.file, this.text, this.layoutMax).lines;
      this.lexed = null;
    }
    if (!this.editor) {
      return;
    }
    if (!languageChanged) {
      const options = this.editorIndentOptions();
      this.editor.set_tab_size(options.tab_size, options.hard_tabs);
      return;
    }
    const value = this.editor.value();
    const saved = this.saved;
    const range = this.editor.selected_range();
    this.editor.release();
    this.editor = null;
    this.startEdit(cx, { auto: true, checkRecovery: false });
    if (!this.editor) {
      return;
    }
    this.saved = saved;
    if (value !== this.editor.value()) {
      this.applyEdit(this.editor.value(), { text: value, start: range.start, end: range.end }, cx);
    } else {
      this.editor.set_selected_range(range);
    }
  },
});
