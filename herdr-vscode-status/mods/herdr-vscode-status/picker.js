// The status bar's quick picks, like VS Code's: "Select Language Mode", "Select Action" for the
// indentation, then "Select Tab Size". A popup copy of this mod opened with props { pick }.
// Picking posts a command (shared EDITOR_COMMAND_KEY) that the file view showing that file runs.
import { div } from "gpui-kit";
import { v_flex, h_flex, Input, InputState } from "gpui-base";
import { theme, openOverlay, closeOverlay, props, shared, setShared, focused, panes } from "herdr";
import {
  EDITOR_STATUS_KEY, EDITOR_COMMAND_KEY, INDENT_ACTIONS, languagePickRows, tabSizeRows, activeEditorKey,
} from "./editor-status-core.js";
import { keptTabs } from "./tabs.js";
import { TEXT } from "./ui.js";
import { toast } from "./log.js";

const MOD = "herdr-vscode-status";
const FILES_MOD = "herdr-vscode-files";
const FILES_VIEW_KEY = `${FILES_MOD}.view`;
const PICK_WIDTH = 520;
const PICK_TOP = 6;
const PICK_ROW = 26;
const PICK_ROWS = 12;
const PICK_HEAD = 40;
const PICK_PADDING = 8;
const TOAST_MS = 2500;
const PLACEHOLDERS = {
  language: "Select Language Mode",
  indent: "Select Action",
  size: "Select Tab Size for the current file",
};

// The focused file tab's key and its published status, or null.
export function activeEditor() {
  const key = activeEditorKey({
    focus: focused(), kept: keptTabs(), panes: /** @type {any[]} */ (panes()), views: /** @type {Record<string, any>} */ (shared(FILES_VIEW_KEY) ?? {}), mod: FILES_MOD,
  });
  const entry = key ? /** @type {Record<string, any>} */ (shared(EDITOR_STATUS_KEY) ?? {})[key] : null;
  return key && entry ? { key, entry } : null;
}

/** @param {any} command */
export function postEditorCommand(command) {
  setShared(EDITOR_COMMAND_KEY, { ...command, id: `${Date.now()}-${Math.random().toString(36).slice(2)}` });
}

/** @param {{ kind: "language" | "indent" | "size", key: string, entry: any, action?: string }} pick @param {number} width */
export function openPick(pick, width) {
  const shownWidth = Math.min(PICK_WIDTH, Math.max(240, width - 2 * PICK_PADDING));
  const rows = pick.kind === "language" ? PICK_ROWS : Math.min(PICK_ROWS, pick.kind === "indent" ? INDENT_ACTIONS.length : tabSizeRows(0).length);
  openOverlay({
    mod: MOD, kind: "popup", width: shownWidth, height: PICK_HEAD + rows * PICK_ROW + PICK_PADDING,
    at: { x: Math.max(0, Math.round((width - shownWidth) / 2)), y: PICK_TOP }, props: { pick: { ...pick, width } },
  });
}

// From the status bar or the palette: no file tab focused shows why nothing opens.
/** @param {"language" | "indent" | "size"} kind @param {number} width @param {string} [action] */
export function openEditorPick(kind, width, action) {
  const active = activeEditor();
  if (!active) {
    toast(MOD, /** @type {any} */ ({ title: "No file is open", body: "Focus a file tab first.", timeout: TOAST_MS }));
    return;
  }
  openPick({ kind, key: active.key, entry: active.entry, action }, width);
}

// Palette commands that need no pick run at once on the focused file.
/** @param {string} action @param {number} width */
export function runIndentCommand(action, width) {
  const spec = INDENT_ACTIONS.find((candidate) => candidate.id === action);
  if (!spec) {
    return;
  }
  if (spec.askSize) {
    openEditorPick("size", width, action);
    return;
  }
  const active = activeEditor();
  if (!active) {
    toast(MOD, /** @type {any} */ ({ title: "No file is open", body: "Focus a file tab first.", timeout: TOAST_MS }));
    return;
  }
  postEditorCommand({ key: active.key, cmd: "indent", action });
}

export const pickerMethods = /** @type {any} */ ({
  /** @param {any} pick @param {any} cx */
  initPick(pick, cx) {
    this.pick = pick;
    this.pickOverlay = props()?.overlay;
    this.pickCursor = 0;
    this.pickFocus = cx.focus_handle();
    this.pickQuery = InputState.new({ placeholder: PLACEHOLDERS[/** @type {keyof typeof PLACEHOLDERS} */ (pick.kind)] });
    this.pickQuery.on("change", (/** @type {any} */ _e, /** @type {any} */ cx) => {
      this.pickCursor = 0;
      cx.notify();
    });
    this.pickQuery.on("submit", () => this.choosePick(this.pickCursor));
    this.pickQuery.focus();
  },

  pickRows() {
    const filter = this.pickQuery?.value() ?? "";
    const { kind, entry } = this.pick;
    if (kind === "language") {
      return languagePickRows({ current: entry.language, filter });
    }
    const needle = filter.trim().toLowerCase();
    const rows = kind === "indent"
      ? INDENT_ACTIONS.map((action) => ({ id: action.id, label: action.label, detail: action.editOnly && !entry.editable ? "edit the file first" : "", current: false, disabled: Boolean(action.editOnly && !entry.editable) }))
      : tabSizeRows(entry.tabSize);
    return needle ? rows.filter((row) => row.label.toLowerCase().includes(needle)) : rows;
  },

  /** @param {number} index */
  choosePick(index) {
    const row = /** @type {any} */ (this.pickRows()[index]);
    if (!row || row.disabled) {
      return;
    }
    const { kind, key, entry, action, width } = this.pick;
    closeOverlay(this.pickOverlay);
    if (kind === "language") {
      postEditorCommand({ key, cmd: "language", language: row.id });
      return;
    }
    if (kind === "size") {
      postEditorCommand({ key, cmd: "indent", action, size: Number(row.id) });
      return;
    }
    const spec = INDENT_ACTIONS.find((candidate) => candidate.id === row.id);
    if (spec?.askSize) {
      openPick({ kind: "size", key, entry, action: row.id }, width);
      return;
    }
    postEditorCommand({ key, cmd: "indent", action: row.id });
  },

  /** @param {any} event @param {number} count @param {any} cx */
  onPickKey(event, count, cx) {
    const moves = /** @type {Record<string, number>} */ ({ down: 1, up: -1 });
    if (moves[event.key] !== undefined) {
      cx.stop_propagation();
      this.pickCursor = Math.max(0, Math.min(count - 1, this.pickCursor + moves[event.key]));
      cx.notify();
      return;
    }
    if (event.key === "escape") {
      cx.stop_propagation();
      closeOverlay(this.pickOverlay);
    }
  },

  renderPick() {
    const t = /** @type {any} */ (theme());
    const rows = /** @type {any[]} */ (this.pickRows());
    const cursor = Math.min(this.pickCursor, Math.max(0, rows.length - 1));
    const top = Math.max(0, Math.min(cursor - PICK_ROWS + 1, rows.length - PICK_ROWS));
    const shown = rows.slice(Math.max(0, top), Math.max(0, top) + PICK_ROWS);
    return v_flex().id("st-pick").size_full().bg(t.popover ?? t.surface).text_color(t.foreground)
      .track_focus(this.pickFocus)
      .on_key_down((event, cx) => this.onPickKey(event, rows.length, cx))
      .child(div().flex_none().p(6)
        .child(h_flex().h(26).px(6).items_center().rounded(4).border_1().border_color(t.accent).bg(t.canvas ?? t.background)
          .child(Input.new(this.pickQuery).flex_1().h(24).text_size(13))))
      .child(v_flex().id("st-pick-rows").flex_1().min_h(0).px(4).pb(4).overflow_hidden()
        .children(shown.map((row, offset) => {
          const index = Math.max(0, top) + offset;
          const on = index === cursor;
          return h_flex().id(`st-pick-${row.id}`).h(PICK_ROW).flex_none().px(8).gap(8).items_center().rounded(4)
            .when(on, (el) => el.bg(t.selected ?? t.hover))
            .when(!row.disabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click(() => this.choosePick(index)))
            .text_size(TEXT.body).text_color(row.disabled ? t.dim : t.foreground)
            .child(div().truncate().child(row.label))
            .when(Boolean(row.detail), (el) => el.child(div().text_size(TEXT.small).text_color(t.dim).child(row.detail)))
            .child(div().flex_1())
            .when(Boolean(row.current), (el) => el.child(div().text_size(TEXT.small).text_color(t.muted).child("current")));
        })));
  },
});
