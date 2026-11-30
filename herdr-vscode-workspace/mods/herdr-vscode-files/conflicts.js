import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import {
  parseConflicts, resolution, resolveAll, stepConflict, conflictForOffset, conflictIndexAtLine,
  CURRENT, INCOMING, BOTH, ACCEPT_LABELS, ACCEPT_ALL_LABELS,
} from "./conflict-core.js";
import { TEXT, Icon, IconButton, tint } from "./ui.js";
import { toast } from "./log.js";

const MOD = "herdr-vscode-files";
const TOAST_MS = 2500;
const BAR_ALPHA = "1f";
const CHOICES = [CURRENT, INCOMING, BOTH];

// Palette and key commands (mod.json "palette"), named after VS Code's merge-conflict.* commands.
export const CONFLICT_COMMANDS = /** @type {Record<string, { accept?: string, all?: boolean, step?: number }>} */ ({
  mergeConflictAcceptCurrent: { accept: CURRENT },
  mergeConflictAcceptIncoming: { accept: INCOMING },
  mergeConflictAcceptBoth: { accept: BOTH },
  mergeConflictAcceptAllCurrent: { accept: CURRENT, all: true },
  mergeConflictAcceptAllIncoming: { accept: INCOMING, all: true },
  mergeConflictAcceptAllBoth: { accept: BOTH, all: true },
  mergeConflictNext: { step: 1 },
  mergeConflictPrevious: { step: -1 },
});

/** @param {string} name */
const header = (name) => (name ? ` (${name})` : "");

/** @param {any} t @param {string} id @param {string} label @param {string} tip @param {(cx: any) => void} onClick */
function lens(t, id, label, tip, onClick) {
  return div().id(id).px(6).h(20).flex().flex_none().items_center().rounded(4).cursor_pointer().text_size(TEXT.caption)
    .text_color(t.muted).hover((/** @type {any} */ style) => style.bg(t.hover).text_color(t.foreground)).tooltip(tip)
    .on_click((/** @type {any} */ _e, /** @type {any} */ cx) => onClick(cx)).child(label);
}

// Merge conflict blocks in the open file (MC-02, MC-03): a bar with VS Code's code lens actions for
// the block at the cursor or the selected line, Accept All, and next / previous conflict.
/** @type {Object<string, any>} */
export const conflictMethods = {
  conflictText() {
    return this.editor ? this.editor.value() : this.text;
  },

  // Parsed once per text.
  conflictList() {
    const text = this.conflictText();
    if (typeof text !== "string") {
      return [];
    }
    if (this.conflictCache?.text !== text) {
      this.conflictCache = { text, list: parseConflicts(text) };
    }
    return this.conflictCache.list;
  },

  // The block the bar acts on: the one at the cursor (or selected line), else the next one.
  conflictIndex() {
    const list = this.conflictList();
    if (!list.length) {
      return -1;
    }
    if (this.editor) {
      return conflictForOffset(list, this.editor.selected_range().start);
    }
    const line = this.selLine ?? 0;
    const inside = conflictIndexAtLine(list, line);
    if (inside >= 0) {
      return inside;
    }
    const next = list.findIndex((/** @type {any} */ conflict) => conflict.startLine >= line);
    return next >= 0 ? next : list.length - 1;
  },

  /** @param {number} step @param {any} cx */
  conflictStep(step, cx) {
    const list = this.conflictList();
    if (!list.length) {
      toast(MOD, /** @type {any} */ ({ title: "No merge conflicts found in this file", timeout: TOAST_MS }));
      return;
    }
    const backward = step < 0;
    if (this.editor) {
      const conflict = list[stepConflict(list, this.editor.selected_range().start, { backward })];
      this.editor.set_selected_range({ start: conflict.start, end: conflict.start });
      this.editor.focus();
    } else {
      const conflict = list[stepConflict(list, this.selLine ?? 0, { backward, lines: true })];
      this.selLine = conflict.startLine;
      this.scroller?.scroll_to_item(conflict.startLine - 1, "center");
    }
    cx.notify();
  },

  // Accepting edits the file in its editor (one undo step); auto save or ⌘S writes it.
  /** @param {string} choice @param {any} cx @param {{ all?: boolean }} [options] */
  conflictAccept(choice, cx, { all = false } = {}) {
    if (!this.conflictList().length) {
      toast(MOD, /** @type {any} */ ({ title: "No merge conflicts found in this file", timeout: TOAST_MS }));
      return;
    }
    // Picked before the editor starts: the read-only view's selected line names the block.
    const index = this.conflictIndex();
    if (this.editor && !this.blameOn) {
      this.conflictApply(choice, all ? -1 : index, cx);
      return;
    }
    cx.spawn(async (/** @type {any} */ cx) => {
      if (this.blameOn) {
        this.toggleBlame(cx);
      }
      if (!this.editor && (await this.canEdit())) {
        this.startEdit(cx, { auto: true });
      }
      if (!this.editor) {
        toast(MOD, /** @type {any} */ ({ title: "Can't edit this file", body: "It is read-only, on another machine, or too large.", level: "error", timeout: TOAST_MS }));
        return;
      }
      this.conflictApply(choice, all ? -1 : index, cx);
      cx.notify();
    });
  },

  // Replaces one block (index), or every block (index -1), as one undo step.
  /** @param {string} choice @param {number} index @param {any} cx */
  conflictApply(choice, index, cx) {
    const text = this.editor.value();
    if (index < 0) {
      const result = resolveAll(text, choice);
      if (result.count) {
        this.editor.set_selected_range({ start: 0, end: text.length });
        this.editor.replace(result.text);
        this.editor.set_selected_range({ start: 0, end: 0 });
      }
      cx.notify();
      return;
    }
    const conflict = parseConflicts(text)[index];
    if (!conflict) {
      return;
    }
    this.editor.set_selected_range({ start: conflict.start, end: conflict.end });
    this.editor.replace(resolution(text, conflict, choice));
    this.editor.set_selected_range({ start: conflict.start, end: conflict.start });
    cx.notify();
  },

  /** @param {string} command @param {any} cx @returns {boolean} */
  conflictCommand(command, cx) {
    const spec = CONFLICT_COMMANDS[command];
    if (!spec) {
      return false;
    }
    if (spec.step) {
      this.conflictStep(spec.step, cx);
    } else if (spec.accept) {
      this.conflictAccept(spec.accept, cx, { all: spec.all });
    }
    return true;
  },

  /** @param {any} t */
  conflictBar(t) {
    const list = this.conflictList();
    if (!list.length || !this.file || this.file.on || this.problem) {
      return null;
    }
    const index = this.conflictIndex();
    const conflict = list[index];
    /** @type {Record<string, string>} */
    const tips = {
      [CURRENT]: `Keep${header(conflict.current.header)} and drop the incoming side`,
      [INCOMING]: `Keep the incoming side${header(conflict.incoming.header)}`,
      [BOTH]: "Keep the current side, then the incoming side",
    };
    return h_flex().id("pv-conflicts").h(26).flex_none().px(10).gap(4).items_center().border_b(1).border_color(t.border)
      .bg(/** @type {any} */ (tint(t.ansi1, BAR_ALPHA))).text_size(TEXT.caption)
      .child(Icon("merge", 12).text_color(t.ansi1))
      .child(div().flex_none().text_color(t.foreground).child(`Conflict ${index + 1} of ${list.length}`))
      .child(IconButton({ id: "pv-cf-prev", icon: "arrow-up", label: "Previous Conflict", size: 20, onClick: (cx) => this.conflictStep(-1, cx) }))
      .child(IconButton({ id: "pv-cf-next", icon: "arrow-down", label: "Next Conflict", size: 20, onClick: (cx) => this.conflictStep(1, cx) }))
      .children(CHOICES.map((choice) => lens(t, `pv-cf-${choice}`, ACCEPT_LABELS[choice], tips[choice], (cx) => this.conflictAccept(choice, cx))))
      .child(div().flex_1())
      .children(CHOICES.map((choice) => lens(t, `pv-cf-all-${choice}`, ACCEPT_ALL_LABELS[choice], `${ACCEPT_ALL_LABELS[choice]} (${list.length})`, (cx) => this.conflictAccept(choice, cx, { all: true }))));
  },
};
