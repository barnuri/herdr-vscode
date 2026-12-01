import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { readTextFile, writeTextFile } from "herdr";
import { bump } from "./ws.js";
import { parseConflicts, resolveAll, CURRENT, INCOMING, BOTH, ACCEPT_ALL_LABELS } from "./conflict-core.js";
import { TEXT, Icon, tint } from "./ui.js";
import { showInViewer } from "./tabs.js";
import { toast } from "./log.js";

const MOD = "herdr-vscode-changes";
const FILES_MOD = "herdr-vscode-files";
const CONFLICT_SCOPE = "conflict";
const TOAST_MS = 2500;
const ERROR_TOAST_MS = 6000;
const BAR_ALPHA = "1f";
const CHOICES = [CURRENT, INCOMING, BOTH];

/** @param {any} colors @param {string} id @param {string} label @param {string} tip @param {(cx: any) => void} onClick */
function lens(colors, id, label, tip, onClick) {
  return div().id(id).px(6).h(20).flex().flex_none().items_center().rounded(4).cursor_pointer().text_size(TEXT.caption)
    .text_color(colors.muted).hover((/** @type {any} */ style) => style.bg(colors.hover).text_color(colors.foreground)).tooltip(tip)
    .on_click((/** @type {any} */ _e, /** @type {any} */ cx) => onClick(cx)).child(label);
}

// A conflicted file's diff (Merge Changes group): Accept All Current / Incoming / Both on the file's
// markers, and Open File to resolve block by block (code lens actions in the file view).
/** @type {Object<string, any>} */
export const diffConflictMethods = {
  /** @param {any} target */
  async loadConflicts(target) {
    if (target?.scope !== CONFLICT_SCOPE || target.on) {
      this.conflictFile = null;
      return;
    }
    const text = await readTextFile(`${target.root}/${target.path}`).catch(/** @returns {null} */ () => null);
    if (target !== this.target) {
      return;
    }
    this.conflictFile = typeof text === "string" && !text.includes("\0") ? { target, text, list: parseConflicts(text) } : null;
  },

  /** @param {string} choice @param {any} cx */
  acceptAllConflicts(choice, cx) {
    const file = this.conflictFile;
    if (!file?.list.length || this.acceptingConflicts) {
      return;
    }
    const { target, text } = file;
    const result = resolveAll(text, choice);
    this.acceptingConflicts = true;
    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        // The read text is the expected content: a file changed since then is not overwritten.
        await writeTextFile(`${target.root}/${target.path}`, result.text, text);
        bump(target.root);
        toast(MOD, /** @type {any} */ ({ title: `${ACCEPT_ALL_LABELS[choice]}: ${result.count} ${result.count === 1 ? "conflict" : "conflicts"}`, body: target.path, level: "success", timeout: TOAST_MS }));
        this.lastRaw = null;
        this.loadDiff(cx);
      } catch (/** @type {any} */ error) {
        toast(MOD, /** @type {any} */ ({ title: "Not changed", body: String(error?.message ?? error), level: "error", timeout: ERROR_TOAST_MS }));
      } finally {
        this.acceptingConflicts = false;
        cx.notify();
      }
    });
  },

  // The file view at the first block, in edit mode, with the per-block actions.
  openConflictFile() {
    const file = this.conflictFile;
    if (!file) {
      return;
    }
    const { target } = file;
    const line = file.list[0]?.startLine;
    showInViewer(FILES_MOD, { root: target.root, on: null, rel: target.path, ...(line ? { line } : {}), edit: true }, target.path.split("/").pop());
  },

  /** @param {any} colors */
  diffConflictBar(colors) {
    const file = this.conflictFile;
    if (!file || file.target !== this.target || !file.list.length) {
      return null;
    }
    const count = file.list.length;
    return h_flex().id("d-conflicts").h(26).flex_none().px(10).gap(4).items_center().border_b(1).border_color(colors.border)
      .bg(/** @type {any} */ (tint(colors.ansi1, BAR_ALPHA))).text_size(TEXT.caption)
      .child(Icon("merge", 12).text_color(colors.ansi1))
      .child(div().flex_none().text_color(colors.foreground).child(`${count} ${count === 1 ? "conflict" : "conflicts"}`))
      .child(lens(colors, "d-cf-open", "Open File", "Resolve block by block: Accept Current, Incoming or Both, Next and Previous Conflict", () => this.openConflictFile()))
      .child(div().flex_1())
      .children(CHOICES.map((choice) => lens(colors, `d-cf-all-${choice}`, ACCEPT_ALL_LABELS[choice], `${ACCEPT_ALL_LABELS[choice]} (${count}) and save the file`, (cx) => this.acceptAllConflicts(choice, cx))));
  },
};
