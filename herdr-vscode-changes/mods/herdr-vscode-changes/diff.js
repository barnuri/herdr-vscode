import { div } from "gpui-kit";
import { v_flex, h_flex, v_virtual_list, Scrollbar, TextView, VirtualListScrollHandle, EditorState, Editor } from "gpui-base";
import { theme, readTextFile, writeTextFile, exec, window } from "herdr";
import { git, bump } from "./ws.js";
import { linesPatch, lineKey, pickLines, hunkPatch, ratioFromPointer, wheelSide } from "./scm-core.js";
import { lineStartOffset } from "./git-core.js";
import { MAX_ROWS, HUNK_ROW, ADDED, REMOVED, CONTEXT, FULL_CONTEXT, LOCAL_SCOPE, SAVE_PATCH, diffOk, applyPatchArgs, diffArgs, scopeLabel, changeRuns, lineNumber, editableTarget, targetKey, untrackedDiff, fullContextLines, trackedDiff, buildDiffView, stepHunk, hunkFirstLine, headCompareable, diffTabName, hunkStageable, textCompareable, textCompareTarget, isCompareTemp, COMPARE_TEMP_SCRIPT } from "./vm-diff.js";
import { lexCached, languageOf, syntaxColors, editorSyntax, editorLanguageOf } from "./syntax-core.js";
import { TEXT, Icon, IconButton, FileIcon, Message, Badge, codeFont, codeSize, codeLineHeight, tabSpaces, codeWrap, tint, SPIN_MS } from "./ui.js";
import { AUTOSAVE_DEFAULT, AUTOSAVE_DELAY_MS, autoSaveDue } from "./fileops-core.js";
import { linksIn, watchLinks, linkedRunChildren } from "./links.js";
import { viewerValue, viewerTab, keptTabs, showInViewer } from "./tabs.js";
import { toast } from "./log.js";
import { askConfirm } from "./actions.js";
import { getSetting, setSetting, whenSettings } from "./settings.js";
import { accessibleDiffText } from "./explorer-core.js";
import { markdownDiffFor, markdownDiffVersions } from "./markdown-diff-core.js";
import { partialEditor } from "./blocked-features.js";
import { editorOverviewMarks } from "./partial-feature-core.js";

const MOD = "herdr-vscode-changes";
const DIFF_MIN_WIDTH = 400;
const DIFF_CHAR_RATIO = 0.62;
const DIFF_GUTTER = 12;
const POLL_MS = 2000;
const FOLLOW_MS = 100;
// Before settings.json the split diff toggle lived in localStorage: still the default.
const OLD_SPLIT_KEY = "split";
const OLD_SPLIT_ON = "1";
const DIFF_SPLIT = "split";
const DIFF_INLINE = "inline";
const ERROR_TAIL = 400;
const SUCCESS_TIMEOUT_MS = 2000;
const AUTOSAVE_TICK_MS = 250;
const STALE_WRITE = /stale|changed|expected/i;
const ERROR_TIMEOUT_MS = 6000;
const NUMBER_WIDTH_FACTOR = 3;
const MARK_WIDTH_FACTOR = 1.6;
const HUNK_KEY_PREFIX = "h";
const ROW_KEY_PREFIX = "r";
// Side by side: the left side's share of the row (scm.splitRatio), kept between SPLIT_MIN and SPLIT_MAX.
const SPLIT_MIN = 0.15;
const SPLIT_MAX = 0.85;
const SPLIT_DEFAULT = 0.5;
const SPLIT_DIVIDER_WIDTH = 6;
const SPLIT_HANDLE_HOVER = "55";
const RULER_WIDTH = 8;
const RULER_RIGHT = 12;
const RULER_MIN_MARK = 3;
const RULER_ALPHA = "cc";

/** @typedef {{scope?: string, sha?: string, ref?: string, base?: string, head?: string, path: string, root: string, on?: string, untracked?: boolean, subject?: string, copy?: string}} DiffTarget */
/** @typedef {{kind?: string, text?: string, old?: number, next?: number, left?: any, right?: any, hunk?: number}} DiffRow */
/** @typedef {{hunks: any[][], head: any[]}} HunkData */
/** @typedef {{viewSpace?: any, propsTarget?: DiffTarget|null, fixed?: boolean, split?: boolean, markdownDiff?: boolean, markdownDiffEnabled?: boolean, scroller?: any, myTab?: any, diffKey?: string, linkBase?: any, target?: DiffTarget|null, rows?: DiffRow[]|null, problem?: string|null, hunk?: number, hunks?: HunkData|null, lastRaw?: string|null, fullLines?: string[]|null, truncated?: boolean, lines?: DiffRow[]|null, pairs?: DiffRow[]|null, adds?: number, dels?: number, loadingDiff?: boolean, loadSeq?: number, picked?: Set<string>, pickAnchor?: number|null, editor?: any, saved?: string, editorTarget?: DiffTarget|null, editedAt?: number, savingWorking?: boolean, applying?: boolean, dragRatio?: number|null, splitDragging?: boolean, editing?: boolean, icons?: any, lastLines?: any, hScroll?: {left: number, right: number}, sideWidths?: {left: number, right: number}, syncDiff: (cx: any, poll?: boolean) => void, openWorkingEditor: (target: DiffTarget, text: string, cx: any) => void, workingDirty: () => boolean, adoptKeptTab: () => void, releaseWorkingEditor: (cx: any) => void, loadDiff: (cx: any, force?: boolean) => void, untrackedLines: (target: DiffTarget, seq: number) => Promise<string[]|null>, trackedLines: (target: DiffTarget, seq: number) => Promise<string[]|null>, applyLines: (lines: string[]) => void, loadWorkingText: (target: DiffTarget, cx: any) => Promise<void>, lineNumbers: (colors: any, row: DiffRow, side: "inline"|"left"|"right", size: number) => any[], revealWorkingLine: (hunk: any) => void, autoSaveWorking: (cx: any, leaving?: boolean) => void, goHunk: (step: number, cx: any) => void, saveWorking: (cx: any, options?: {quiet?: boolean}) => void, loadConflicts: (target: DiffTarget) => Promise<void>, applyPatch: (patch: string, label: string, cx: any) => void}} DiffState */

// diffEditor.ignoreTrimWhitespace (ED-29): hide leading/trailing whitespace changes. Off by default
// here; hunks are not stageable while it is on, because the shown patch differs from the file.
const ignoreWhitespace = () => getSetting("diffEditor", "ignoreTrimWhitespace", false) === true;
const diffOptions = () => ({ ignoreTrimWhitespace: ignoreWhitespace() });

// The previous diff's compare temp folder goes to the Trash (never rm) once the tab shows a different one.
/** @param {DiffTarget|null|undefined} previous @param {DiffTarget} next */
function trashCompareTemp(previous, next) {
  if (previous?.temp && previous.temp !== next.temp && isCompareTemp(previous.temp)) {
    exec("trash", [previous.temp]).catch(() => null);
  }
}

/** @param {any} colors @param {string} scope @returns {`#${string}`} */
function scopeColor(colors, scope) {
  if (scope === "staged") {
    return colors.ansi2;
  }
  return scope === "commit" || scope === "compare" || scope === LOCAL_SCOPE ? colors.accent : colors.ansi3;
}

/** @param {any} colors @param {string} kind @returns {`#${string}`} */
function kindColor(colors, kind) {
  if (kind === ADDED) {
    return colors.ansi2;
  }
  return kind === REMOVED ? colors.ansi1 : colors.dim;
}

// scm.editButton (default on): the split diff header gets an Edit button that swaps the right side
// for the whole working file in an editor. That editor does not line up with the left rows (no scroll
// sync or line decorations in EditorState yet, see docs/split-diff-editing.md), so it is opt-in per
// view. Delete the button, this flag and the editor path once herdr-app#1239 ships.
const editButtonOn = () => getSetting("scm", "editButton", true) !== false;

export const diffMethods = /** @type {any} */ ({
  /** @this {DiffState} @param {{space?: any, target?: DiffTarget, fixed?: boolean}} options @param {any} cx */
  initDiff(options, cx) {
    this.viewSpace = options.space;
    // A tab opened directly (herdr-app do tab.new --mod herdr-vscode-changes --props {...}) names its diff.
    this.propsTarget = options.target?.root && options.target?.path ? options.target : null;
    this.fixed = Boolean(options.fixed && this.propsTarget);
    const splitOf = (/** @type {any} */ fallback) => getSetting("scm", "diffLayout", fallback) === DIFF_SPLIT;
    this.split = splitOf(localStorage.getItem(OLD_SPLIT_KEY) === OLD_SPLIT_ON ? DIFF_SPLIT : DIFF_INLINE);
    whenSettings(cx, () => {
      this.split = splitOf(this.split ? DIFF_SPLIT : DIFF_INLINE);
      this.markdownDiffEnabled = getSetting("features", "markdownDiff", true) !== false;
      cx.notify();
    });
    this.scroller = VirtualListScrollHandle.new();
    // Side by side: sideways offset of each panel and the width of its widest line.
    this.hScroll = { left: 0, right: 0 };
    this.sideWidths = { left: 0, right: 0 };
    // The target is cheap to check: follow a click at once, reload git every POLL_MS.
    cx.timer.every(FOLLOW_MS, (/** @type {any} */ cx) => this.syncDiff(cx));
    cx.timer.every(POLL_MS, (/** @type {any} */ cx) => {
      if (window()?.visible !== false) {
        this.syncDiff(cx, true);
      }
    });
    cx.timer.every(AUTOSAVE_TICK_MS, (/** @type {any} */ cx) => this.autoSaveWorking(cx));
    watchLinks(cx);
    this.syncDiff(cx);
  },

  // A tab kept in place (herdr-vscode-tabs) shows its own diff from then on.
  /** @this {DiffState} */
  adoptKeptTab() {
    if (this.fixed) {
      return;
    }
    this.myTab ??= viewerTab(MOD, this.viewSpace);
    const kept = this.myTab ? keptTabs()[this.myTab] : null;
    if (!kept?.value?.path) {
      return;
    }
    this.fixed = true;
    this.propsTarget = kept.value;
  },

  /** @this {DiffState} @param {any} cx @param {boolean} [poll] */
  syncDiff(cx, poll = false) {
    this.adoptKeptTab();
    const target = this.fixed ? this.propsTarget : viewerValue(MOD, this.viewSpace) ?? this.propsTarget;
    if (!target?.path) {
      return;
    }
    const key = targetKey(target);
    const changed = key !== this.diffKey;
    if (!changed && !poll) {
      return;
    }
    if (changed) {
      this.releaseWorkingEditor(cx);
      this.editing = false;
      this.diffKey = key;
      const abs = `${target.root}/${target.path}`;
      this.linkBase = target.on ? null : { fileDir: abs.slice(0, abs.lastIndexOf("/")), root: target.root };
      trashCompareTemp(this.target, target);
      this.target = target;
      this.rows = null;
      this.problem = null;
      this.hunk = 0;
      this.hunks = null;
      this.lastRaw = null;
      this.fullLines = null;
      this.picked = new Set();
      this.pickAnchor = null;
      // The scroll handle is shared by every diff: start each new file at its top and left.
      this.scroller.scroll_to_item(0, "top");
      this.hScroll = { left: 0, right: 0 };
    }
    // A new file starts its own load at once; a poll waits for the load in flight.
    this.loadDiff(cx, changed);
  },

  /** @this {DiffState} @param {DiffTarget} target @param {number} seq @returns {Promise<string[]|null>} */
  async untrackedLines(target, seq) {
    const text = await readTextFile(`${target.root}/${target.path}`, { on: target.on }).catch(/** @returns {null} */ () => null);
    if (seq !== this.loadSeq) {
      return null;
    }
    if (text === null) {
      this.problem = "This file is gone, too large, or unreadable.";
      return null;
    }
    // Unchanged since the last poll: nothing to parse.
    if (text === this.lastRaw && this.rows) {
      return null;
    }
    this.lastRaw = text;
    const { lines, problem } = untrackedDiff(text);
    if (problem) {
      this.problem = problem;
    }
    return lines;
  },

  /** @this {DiffState} @param {DiffTarget} target @param {number} seq @returns {Promise<string[]|null>} */
  async trackedLines(target, seq) {
    const result = await git(diffArgs(target, null, diffOptions()), { cwd: target.root, on: target.on });
    if (seq !== this.loadSeq) {
      return null;
    }
    if (!diffOk(target, result.code)) {
      this.problem = result.stderr.trim() || "git diff failed";
      return null;
    }
    // Every line of the file is shown (unified and side by side); hunks, staging and the hunk count keep the normal diff.
    this.fullLines = null;
    const full = await git(diffArgs(target, FULL_CONTEXT, diffOptions()), { cwd: target.root, on: target.on });
    if (seq !== this.loadSeq) {
      return null;
    }
    this.fullLines = fullContextLines(full, target);
    // Unchanged since the last poll: skip splitting and parsing.
    if (result.stdout === this.lastRaw && this.rows) {
      return null;
    }
    this.lastRaw = result.stdout;
    const parsed = trackedDiff(target, result.stdout, diffOptions());
    if (!parsed.lines) {
      this.problem = parsed.problem;
      this.rows = null;
      this.hunks = null;
      this.adds = 0;
      this.dels = 0;
      return null;
    }
    this.hunks = parsed.hunks;
    return parsed.lines;
  },

  /** @this {DiffState} @param {string[]} lines */
  applyLines(lines) {
    const view = buildDiffView(lines, this.fullLines, { hunk: this.hunk ?? 0, tab: tabSpaces() });
    this.problem = null;
    // Line numbers move when the diff changes: picked lines start over.
    this.picked = new Set();
    this.pickAnchor = null;
    this.truncated = view.truncated;
    this.rows = view.rows;
    // A truncated diff no longer matches the patch.
    if (this.truncated && this.hunks) {
      this.hunks = null;
    }
    this.hunk = view.hunk;
    this.lines = view.lines;
    this.pairs = view.pairs;
    this.adds = view.adds;
    this.dels = view.dels;
  },

  // force: start now and drop the result of any load in flight (S-F8). Without it a poll waits
  // for the load in flight. Only the latest load (loadSeq) writes rows, hunks and lastRaw.
  /** @this {DiffState} @param {any} cx @param {boolean} [force] */
  loadDiff(cx, force = false) {
    const target = this.target;
    if (!target || (this.loadingDiff && !force)) {
      return;
    }
    const seq = (this.loadSeq ?? 0) + 1;
    this.loadSeq = seq;
    this.loadingDiff = true;
    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        const lines = target.untracked ? await this.untrackedLines(target, seq) : await this.trackedLines(target, seq);
        if (lines && seq === this.loadSeq) {
          this.applyLines(lines);
        }
        if (seq === this.loadSeq) {
          await this.loadWorkingText(target, cx);
          await this.loadConflicts(target);
        }
      } finally {
        if (seq === this.loadSeq) {
          this.loadingDiff = false;
        }
        cx.notify();
      }
    });
  },

  /** @this {DiffState} @param {any} colors @param {DiffRow} row @param {"inline"|"left"|"right"} side @param {number} size */
  lineNumbers(colors, row, side, size) {
    const number = (/** @type {number|undefined} */ value) => div().w(size * NUMBER_WIDTH_FACTOR).flex_none().text_right().text_color(colors.dim).child(lineNumber(value));
    if (side === "inline") {
      return [number(row.old), number(row.next)];
    }
    return [number(side === "left" ? row.old : row.next)];
  },

  /** @this {DiffState} @param {any} colors @param {any} syntax @param {DiffRow|null} row @param {any} lang @param {"inline"|"left"|"right"} side */
  cell(colors, syntax, row, lang, side) {
    const size = /** @type {number} */ (codeSize());
    if (!row) {
      return div().flex_1().h_full().bg(/** @type {any} */ (tint((/** @type {`#${string}`} */ (colors.raised)), "80")));
    }
    const background = row.kind === ADDED ? tint((/** @type {`#${string}`} */ (colors.ansi2)), "1f") : row.kind === REMOVED ? tint((/** @type {`#${string}`} */ (colors.ansi1)), "1f") : null;
    const runs = lexCached(row.text, lang);
    const picked = Boolean(this.picked?.has(lineKey(row) ?? ""));
    return h_flex().flex_1().min_w(0).h_full().items_center().when(Boolean(background), (/** @type {any} */ el) => el.bg(background))
      .when(picked, (/** @type {any} */ el) => el.bg(tint(/** @type {`#${string}`} */ (colors.accent), "40")).border_l_2().border_color(colors.accent))
      .children(this.lineNumbers(colors, row, side, size))
      .child(div().w(size * MARK_WIDTH_FACTOR).flex_none().text_center().text_color(kindColor(colors, row.kind)).child(row.kind === CONTEXT ? "" : row.kind))
      .child(h_flex().flex_1().min_w(0).overflow_hidden().whitespace_nowrap()
        .children(linkedRunChildren(runs, this.linkBase ? linksIn(row.text, this.linkBase) : [], {
          colorOf: (/** @type {any} */ run) => (run.kind ? syntax[run.kind] : colors.foreground), linkColor: colors.accent,
        })));
  },

  /** @this {DiffState} @param {number} step @param {any} cx */
  goHunk(step, cx) {
    const count = this.hunks?.hunks.length ?? 0;
    if (!count) {
      return;
    }
    const moved = stepHunk({ hunk: this.hunk, count, items: this.split ? this.pairs : this.lines }, step);
    this.hunk = moved.hunk;
    if (moved.index >= 0) {
      this.scroller.scroll_to_item(moved.index, "top");
    }
    this.revealWorkingLine(this.hunks.hunks[this.hunk]);
    cx.notify();
  },

  // Line mapping: the editor scrolls to its cursor, so put it on the hunk's first new line.
  /** @this {DiffState} @param {any[]|undefined} hunk */
  revealWorkingLine(hunk) {
    const line = hunkFirstLine(hunk);
    if (!this.editor || !line) {
      return;
    }
    const offset = lineStartOffset(this.editor.value(), line);
    this.editor.set_selected_range({ start: offset, end: offset });
    this.editor.focus();
  },

  /** @this {DiffState} @param {DiffTarget} target @param {any} cx */
  async loadWorkingText(target, cx) {
    if (!this.split || !this.editing || !editableTarget(target) || target !== this.target) {
      return;
    }
    const text = await readTextFile(`${target.root}/${target.path}`).catch(/** @returns {null} */ () => null);
    if (text === null || text.includes("\0") || target !== this.target) {
      return;
    }
    if (!this.editor) {
      this.openWorkingEditor(target, text, cx);
      return;
    }
    // Changed on disk while the buffer is clean: follow the file.
    if (this.editor.value() === this.saved && text !== this.saved) {
      this.saved = text;
      this.editor.set_value(text);
    }
  },

  /** @this {DiffState} @param {DiffTarget} target @param {string} text @param {any} cx */
  openWorkingEditor(target, text, cx) {
    const colors = syntaxColors(/** @type {any} */ (theme()));
    this.editor = EditorState.new({
      language: editorLanguageOf(target.path) ?? undefined, value: text, font_family: codeFont(), font_size: /** @type {number} */ (codeSize()), soft_wrap: codeWrap(),
      syntax: editorSyntax(/** @type {any} */ (colors)),
    });
    this.saved = text;
    this.editorTarget = target;
    this.editor.on("change", (/** @type {any} */ _event, /** @type {any} */ cx) => {
      this.editedAt = Date.now();
      cx.notify();
    });
    this.editor.on("blur", (/** @type {any} */ _event, /** @type {any} */ cx) => this.autoSaveWorking(cx, true));
    cx.notify();
  },

  /** @this {DiffState} */
  workingDirty() {
    return Boolean(this.editor) && this.editor.value() !== this.saved;
  },

  /** @this {DiffState} @param {any} cx @param {boolean} [leaving] */
  autoSaveWorking(cx, leaving = false) {
    if (!this.editor) {
      return;
    }
    const mode = getSetting("files", "autoSave", AUTOSAVE_DEFAULT);
    const delay = getSetting("files", "autoSaveDelay", AUTOSAVE_DELAY_MS);
    if (autoSaveDue({ mode, delay, dirty: this.workingDirty(), writable: true, editedAt: this.editedAt ?? 0, now: Date.now(), trigger: leaving ? "blur" : "delay" })) {
      this.saveWorking(cx, { quiet: true });
    }
  },

  // Leaving the file (another diff, inline layout) saves a dirty buffer, then drops the editor.
  /** @this {DiffState} @param {any} cx */
  releaseWorkingEditor(cx) {
    if (!this.editor) {
      return;
    }
    if (this.workingDirty()) {
      this.saveWorking(cx, { quiet: true });
    }
    this.editor.release();
    this.editor = null;
    this.editorTarget = null;
  },

  /** @this {DiffState} @param {any} cx */
  saveWorking(cx, { quiet = false } = {}) {
    const target = this.editorTarget;
    if (!this.editor || !target || !this.workingDirty() || this.savingWorking) {
      return;
    }
    const text = this.editor.value();
    const expected = this.saved;
    const name = target.path.split("/").pop();
    this.savingWorking = true;
    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        await writeTextFile(`${target.root}/${target.path}`, text, expected);
        if (this.editorTarget === target) {
          this.saved = text;
        }
        bump(target.root);
        if (!quiet) {
          toast(MOD, /** @type {any} */ ({ title: `Saved ${name}`, level: "success", timeout: SUCCESS_TIMEOUT_MS }));
        }
        // Realign: the left side and the hunks come from a fresh git diff.
        this.lastRaw = null;
        this.loadDiff(cx, true);
      } catch (/** @type {any} */ error) {
        const body = STALE_WRITE.test(String(error)) ? "The file changed on disk since it was loaded. Undo your edit to follow the file." : String(error?.message ?? error);
        toast(MOD, /** @type {any} */ ({ title: `Not saved: ${name}`, body, level: "error", timeout: ERROR_TIMEOUT_MS }));
      } finally {
        this.savingWorking = false;
        cx.notify();
      }
    });
  },

  /** @this {DiffState} @param {any} cx */
  applyHunk(cx) {
    const hunk = this.hunks?.hunks[this.hunk];
    if (hunk && hunkStageable(this.target)) {
      this.applyPatch(hunkPatch(this.hunks.head, hunk), "Hunk", cx);
    }
  },

  // Stage (unstaged diff) or unstage (staged diff) the picked lines: VS Code's Stage / Unstage Selected Ranges.
  /** @this {any} @param {any} cx */
  applyPicked(cx) {
    const patch = this.pickedPatch();
    if (patch) {
      this.applyPatch(patch, "Selected lines", cx);
    }
  },

  // The picked lines as a patch (reverse for a staged diff), or null after a toast saying why not.
  /** @this {any} @param {boolean} [reverse] */
  pickedPatch(reverse = this.target?.scope === "staged") {
    if (!this.hunks || !this.picked?.size) {
      return null;
    }
    try {
      return linesPatch(this.hunks.head, this.hunks.hunks, this.picked, reverse);
    } catch (/** @type {any} */ error) {
      toast(MOD, /** @type {any} */ ({ title: "Can't cut these lines", body: String(error?.message ?? error), level: "error", timeout: ERROR_TIMEOUT_MS }));
      return null;
    }
  },

  // A click on a changed row picks its lines; shift-click picks the rows from the last click to it.
  /** @this {any} @param {number} index @param {any} cx */
  pickRow(index, cx) {
    const items = (this.split ? this.pairs : this.lines) ?? [];
    if (!this.hunks || !items[index]) {
      return;
    }
    const shift = Boolean(this.pickModifiers?.shift);
    this.picked = pickLines(this.picked ?? new Set(), items, index, this.pickAnchor ?? null, shift);
    this.pickAnchor = index;
    cx.notify();
  },

  /** @this {any} @param {any} event */
  notePickModifiers(event) {
    this.pickModifiers = event?.modifiers ?? null;
  },

  /** @this {any} @param {any} cx */
  clearPicked(cx) {
    this.picked = new Set();
    this.pickAnchor = null;
    cx.notify();
  },

  // Revert Selected Ranges: the picked lines go back to the index's copy, after a confirm.
  /** @this {any} @param {any} cx */
  discardPicked(cx) {
    const target = this.target;
    const patch = target?.scope === "unstaged" ? this.pickedPatch(true) : null;
    if (!patch) {
      return;
    }
    const name = target.path.split("/").pop();
    const count = this.picked.size;
    cx.spawn(async () => {
      const saved = await exec("sh", ["-c", SAVE_PATCH, "herdr-vscode-patch", patch], { cwd: target.root, on: target.on ?? null })
        .catch((/** @type {any} */ error) => ({ code: -1, stdout: "", stderr: String(error?.message ?? error) }));
      if (saved.code !== 0 || !saved.stdout) {
        toast(MOD, /** @type {any} */ ({ title: "Discard failed", body: (saved.stderr || "mktemp failed").trim(), level: "error", timeout: ERROR_TIMEOUT_MS }));
        return;
      }
      askConfirm(MOD, /** @type {any} */ ({
        title: `Discard ${count} selected ${count === 1 ? "line" : "lines"} in ${name}?`,
        detail: "The selected lines go back to the staged (or committed) version. Other changes in the file stay. This can't be undone.",
        label: "Discard",
        danger: true,
        action: { cmd: "git", args: ["apply", "--reverse", "--whitespace=nowarn", saved.stdout], cwd: target.root, on: target.on ?? null, doing: "Discarding lines", done: `Discarded lines in ${name}`, root: target.root },
      }));
    });
  },

  // Applies a patch to the index (reversed for a staged diff), then reloads the diff at once.
  /** @this {any} @param {string} patch @param {string} what @param {any} cx */
  applyPatch(patch, what, cx) {
    const target = this.target;
    if (!target || this.applying || !hunkStageable(target)) {
      return;
    }
    const unstage = target.scope === "staged";
    this.applying = true;
    cx.notify();
    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        const result = await exec("sh", applyPatchArgs(patch, unstage), { cwd: target.root, on: target.on ?? null });
        if (result.code !== 0) {
          throw new Error((result.stderr || result.stdout).trim());
        }
        toast("herdr-vscode-changes", /** @type {any} */ ({ title: `${what} ${unstage ? "unstaged" : "staged"}`, body: target.path, level: "success", timeout: SUCCESS_TIMEOUT_MS }));
        bump(target.root);
        this.lastRaw = null;
        this.loadDiff(cx, true);
      } catch (/** @type {any} */ error) {
        toast("herdr-vscode-changes", /** @type {any} */ ({ title: `${unstage ? "Unstage" : "Stage"} ${what.toLowerCase()} failed`, body: String(error?.message ?? error).slice(-ERROR_TAIL), level: "error", timeout: ERROR_TIMEOUT_MS }));
      } finally {
        this.applying = false;
        cx.notify();
      }
    });
  },

  /** @param {any} colors */
  hunkBar(colors) {
    const count = this.hunks.hunks.length;
    const unstage = this.target.scope === "staged";
    const color = unstage ? colors.ansi3 : colors.ansi2;
    return h_flex().flex_none().gap(2).items_center()
      .child(IconButton({ id: "h-prev", icon: "up", label: "Previous hunk", size: 20, onClick: (cx) => this.goHunk(-1, cx) }))
      .child(div().text_size(TEXT.caption).text_color(colors.muted).child(`${this.hunk + 1}/${count}`))
      .child(IconButton({ id: "h-next", icon: "chevron-down", label: "Next hunk", size: 20, onClick: (cx) => this.goHunk(1, cx) }))
      .child(h_flex().id("h-apply").h(22).ml(2).px(8).gap(5).items_center().rounded(6).cursor_pointer()
        .bg(/** @type {any} */ (tint(/** @type {any} */ (color), "26"))).text_color(color).text_size(TEXT.caption).font_medium().hover((style) => style.bg(/** @type {any} */ (tint(/** @type {any} */ (color), "40"))))
        .tooltip(unstage ? "Move this hunk back to the working changes (git apply --cached --reverse)" : "Stage only this hunk (git apply --cached)")
        .on_click((_e, cx) => this.applyHunk(cx))
        .child(this.applying ? Icon("spinner", 11).spin(SPIN_MS) : Icon(unstage ? "minus" : "plus", 11))
        .child(unstage ? "Unstage Hunk" : "Stage Hunk"));
  },

  // Shown while lines are picked: their count, Stage or Unstage Selected Ranges, Revert (discard) and clear.
  /** @param {any} colors */
  pickBar(colors) {
    const count = this.picked.size;
    const unstage = this.target.scope === "staged";
    const color = unstage ? colors.ansi3 : colors.ansi2;
    const pill = (/** @type {string} */ id, /** @type {any} */ tone) => h_flex().id(id).h(22).px(8).gap(5).items_center().rounded(6).cursor_pointer()
      .bg(/** @type {any} */ (tint(tone, "26"))).text_color(tone).text_size(TEXT.caption).font_medium().hover((style) => style.bg(/** @type {any} */ (tint(tone, "40"))));
    return h_flex().flex_none().gap(4).items_center()
      .child(div().text_size(TEXT.caption).text_color(colors.muted).child(`${count} ${count === 1 ? "line" : "lines"}`))
      .child(pill("p-apply", color)
        .tooltip(unstage ? "Unstage only the picked lines (git apply --cached --reverse)" : "Stage only the picked lines (git apply --cached)")
        .on_click((_e, cx) => this.applyPicked(cx))
        .child(this.applying ? Icon("spinner", 11).spin(SPIN_MS) : Icon(unstage ? "minus" : "plus", 11))
        .child(unstage ? "Unstage Selected Ranges" : "Stage Selected Ranges"))
      .when(!unstage, (el) => el.child(pill("p-discard", colors.ansi1)
        .tooltip("Put the picked lines back to the staged version (asks first)")
        .on_click((_e, cx) => this.discardPicked(cx))
        .child(Icon("discard", 11))
        .child("Revert Selected Ranges")))
      .child(IconButton({ id: "p-clear", icon: "x", label: "Clear the picked lines", size: 20, onClick: (cx) => this.clearPicked(cx) }));
  },

  splitRatio() {
    const ratio = this.dragRatio ?? getSetting("scm", "splitRatio", SPLIT_DEFAULT);
    return Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, Number(ratio) || SPLIT_DEFAULT));
  },

  splitWidth() {
    return `${Math.round(this.splitRatio() * 1000) / 10}%`;
  },

  /** @param {any} colors */
  splitDivider(colors) {
    return div().w(SPLIT_DIVIDER_WIDTH).h_full().flex_none().flex().justify_center()
      .child(div().w(1).h_full().bg(colors.border));
  },

  // Drag it left or right (the whole diff view follows the pointer). Never inside a virtual list's rows: they are rebuilt every frame.
  /** @param {any} element */
  draggableDivider(element) {
    return element.id("d-divider").cursor_col_resize().on_mouse_down("left", (/** @type {any} */ _event, /** @type {any} */ cx) => {
      this.splitDragging = true;
      cx.stop_propagation();
    });
  },

  /** @param {any} event @param {any} cx */
  moveSplitDrag(event, cx) {
    if (!this.splitDragging) {
      return;
    }
    if (event.pressed_button && event.pressed_button !== "left") {
      this.endSplitDrag(cx);
      return;
    }
    const ratio = ratioFromPointer(event.local_position?.x, event.bounds?.width);
    if (ratio === null) {
      return;
    }
    this.dragRatio = ratio;
    cx.notify();
  },

  /** @param {any} cx */
  endSplitDrag(cx) {
    if (!this.splitDragging) {
      return;
    }
    this.splitDragging = false;
    setSetting("scm", "splitRatio", this.splitRatio());
    this.dragRatio = null;
    cx.notify();
  },

  /** @param {any} split @param {any} cx */
  setSplit(split, cx) {
    this.split = split;
    if (!split) {
      this.releaseWorkingEditor(cx);
    } else {
      this.loadWorkingText(this.target, cx).then(() => cx.notify());
    }
    // The whole-file rows are read on the next load, so reload now.
    this.lastRaw = null;
    this.loadDiff(cx, true);
    // Inline and side by side are separate lists with different heights: start at the top of each.
    this.scroller.scroll_to_item(0, "top");
    setSetting("scm", "diffLayout", split ? DIFF_SPLIT : DIFF_INLINE);
    cx.notify();
  },

  /** @param {boolean} on @param {any} cx */
  setIgnoreWhitespace(on, cx) {
    setSetting("diffEditor", "ignoreTrimWhitespace", on);
    this.lastRaw = null;
    this.loadDiff(cx);
    cx.notify();
  },

  // The Edit button: the right side becomes the working file's editor (saved on ⌘S / auto save), or back to the aligned rows.
  /** @param {any} editing @param {any} cx */
  setEditing(editing, cx) {
    this.editing = editing;
    if (editing) {
      this.loadWorkingText(this.target, cx).then(() => cx.notify());
    } else {
      this.releaseWorkingEditor(cx);
    }
    cx.notify();
  },

  /** @param {any} target */
  canEdit(target) {
    return editButtonOn() && this.split && editableTarget(target);
  },

  toggleMarkdownDiff(/** @type {any} */ cx) {
    this.markdownDiff = !this.markdownDiff;
    cx.notify();
  },

  // Compare with HEAD opens this file's diff against its last commit in its own tab.
  /** @param {any} target */
  compareWithHead(target) {
    showInViewer(MOD, { root: target.root, on: target.on ?? null, path: target.path, scope: "head" }, diffTabName(target.path, { scope: "head" }));
  },

  // Compare with Saved / Clipboard: the text goes to a temp folder, then the diff tab shows the file against it.
  // The folder goes to the Trash when the tab shows another diff.
  /** @this {any} @param {"saved"|"clipboard"} kind @param {string|null|undefined} text @param {any} cx */
  compareText(kind, text, cx) {
    const target = this.target;
    if (!target || typeof text !== "string" || !text) {
      toast(MOD, /** @type {any} */ ({ title: kind === "clipboard" ? "Clipboard has no text to compare" : "Nothing to compare", level: "warning", timeout: ERROR_TIMEOUT_MS }));
      return;
    }
    cx.spawn(async () => {
      let dir = "";
      try {
        const made = await exec("sh", ["-c", COMPARE_TEMP_SCRIPT]);
        dir = made.stdout.trim();
        if (made.code !== 0 || !isCompareTemp(dir)) {
          throw new Error((made.stderr || "mktemp failed").trim());
        }
        const spec = textCompareTarget({ kind, root: target.root, path: target.path, dir });
        await writeTextFile(`${dir}/${spec.path}`, text, null);
        showInViewer(MOD, spec, diffTabName(spec.path, spec));
      } catch (/** @type {any} */ error) {
        if (isCompareTemp(dir)) {
          exec("trash", [dir]).catch(() => null);
        }
        toast(MOD, /** @type {any} */ ({ title: "Compare failed", body: String(error?.message ?? error), level: "error", timeout: ERROR_TIMEOUT_MS }));
      }
    });
  },

  /** @param {any} colors @param {any} target */
  diffHeader(colors, target) {
    const name = target.path.split("/").pop();
    const dir = target.path.includes("/") ? target.path.slice(0, target.path.lastIndexOf("/")) : "";
    return h_flex().h(30).flex_none().px(10).gap(8).items_center().border_b(1).border_color(colors.border).text_size(TEXT.small)
      .child(FileIcon(this.icons, target.path, { size: 14 }))
      .child(div().flex_none().max_w(300).truncate().font_medium().child(name))
      .child(div().flex_1().min_w(0).truncate().text_color(colors.dim).child(dir))
      .child(Badge(scopeLabel(target), scopeColor(colors, target.scope)))
      .when(Boolean(this.editor), (el) => el.child(div().text_size(TEXT.caption).text_color(this.workingDirty() ? colors.ansi3 : colors.dim)
        .child(this.workingDirty() ? "● edited (⌘S)" : "editable")))
      .when(Boolean(target.subject), (el) => el.child(div().max_w(260).truncate().text_color(colors.muted).child(target.subject)))
      .when(Boolean(this.rows), (el) => el.child(div().text_color(colors.ansi2).child(`+${this.adds}`)).child(div().text_color(colors.ansi1).child(`−${this.dels}`)))
      .when(Boolean(this.rows && this.hunks?.hunks.length && hunkStageable(target) && this.picked?.size), (el) => el.child(this.pickBar(colors)))
      .when(Boolean(this.rows && this.hunks?.hunks.length && hunkStageable(target) && !this.picked?.size), (el) => el.child(this.hunkBar(colors)))
      .when(Boolean(this.markdownDiffEnabled && markdownDiffFor(target.path) && !this.truncated), (el) => el.child(IconButton({ id: "d-markdown", icon: "eye", label: this.markdownDiff ? "Show source diff" : "Show rendered Markdown", active: this.markdownDiff, size: 22, onClick: (cx) => this.toggleMarkdownDiff(cx) })))
      .when(this.canEdit(target), (el) => el.child(IconButton({ id: "d-edit", icon: "pencil", label: this.editing ? "Back to the aligned diff (read-only)" : "Edit the working file (not aligned with the left side)", active: this.editing, size: 22, onClick: (cx) => this.setEditing(!this.editing, cx) })))
      .when(headCompareable(target), (el) => el.child(IconButton({ id: "d-head", icon: "compare", label: "Compare with HEAD", size: 22, onClick: () => this.compareWithHead(target) })))
      .when(textCompareable(target) && Boolean(this.editor) && this.workingDirty(), (el) => el.child(IconButton({ id: "d-saved", icon: "compare", label: "Compare with Saved", size: 22, onClick: (cx) => this.compareText("saved", this.editor.value(), cx) })))
      .when(textCompareable(target), (el) => el.child(IconButton({ id: "d-clip", icon: "copy", label: "Compare with Clipboard", size: 22, onClick: (cx) => this.compareText("clipboard", cx.read_from_clipboard(), cx) })))
      .child(div().id("d-ws").h(22).min_w(22).px(4).flex().items_center().justify_center().rounded(4).cursor_pointer().text_size(TEXT.caption).font_medium()
        .tooltip(ignoreWhitespace() ? "Show Leading/Trailing Whitespace Differences" : "Hide Leading/Trailing Whitespace Differences")
        .when(ignoreWhitespace(), (el) => el.bg(/** @type {any} */ (tint(/** @type {any} */ (colors.accent), "33"))).text_color(colors.foreground))
        .when(!ignoreWhitespace(), (el) => el.text_color(colors.muted).hover((style) => style.bg(colors.hover)))
        .on_click((/** @type {any} */ _e, /** @type {any} */ cx) => this.setIgnoreWhitespace(!ignoreWhitespace(), cx)).child("¶"))
      .child(IconButton({ id: "d-inline", icon: "inline", label: "Inline", active: !this.split, size: 22, onClick: (cx) => this.setSplit(false, cx) }))
      .child(IconButton({ id: "d-split", icon: "split", label: "Side by side", active: this.split, size: 22, onClick: (cx) => this.setSplit(true, cx) }))
      .child(IconButton({ id: "d-copy-text", icon: "copy", label: "Copy text-oriented diff", size: 22, disabled: !this.lines, onClick: (cx) => cx.write_to_clipboard(accessibleDiffText(this.lines)) }));
  },

  /** @param {any} colors @param {any} row @param {any} height */
  hunkHeaderRow(colors, row, height) {
    const selected = this.hunks && row.hunk === this.hunk;
    return h_flex().h(height).w_full().px(10).gap(8).items_center().bg(selected ? tint(colors.accent, "2a") : colors.raised).text_color(colors.accent)
      .when(Boolean(selected), (el) => el.border_l_2().border_color(colors.accent))
      .child(div().flex_1().min_w(0).truncate().child(row.text))
      .when(Boolean(this.hunks), (el) => el.child(div().flex_none().text_size(TEXT.caption).text_color(selected ? colors.accent : colors.dim)
        .child(selected ? "● selected hunk · click lines to pick them" : "click to select")));
  },

  /** @param {any} colors @param {any} syntax @param {any} lang @param {any} height @param {any} row */
  diffRow(colors, syntax, lang, height, row) {
    if (row.kind === HUNK_ROW) {
      return this.hunkHeaderRow(colors, row, height);
    }
    if (row.kind === "") {
      return h_flex().h(height).w_full().px(10).items_center().text_color(colors.dim).child(row.text);
    }
    if (this.split) {
      // Each side is clipped to its half and moves sideways by its own offset (see scrollSide).
      return h_flex().h(height).w_full()
        .child(this.sidePane(colors, syntax, lang, row, "left"))
        .child(this.splitDivider(colors))
        .child(this.sidePane(colors, syntax, lang, row, "right"));
    }
    return h_flex().h(height).w_full().child(this.cell(colors, syntax, row, lang, "inline"));
  },

  /** @param {any} colors @param {any} syntax @param {any} lang @param {any} row @param {"left"|"right"} side */
  sidePane(colors, syntax, lang, row, side) {
    const pane = side === "left" ? div().w(this.splitWidth()) : div().flex_1();
    return pane.min_w(0).h_full().overflow_hidden()
      .child(h_flex().relative().left(-this.hScroll[side]).h_full().w_full().min_w(this.sideWidths[side] + DIFF_GUTTER * /** @type {number} */ (codeSize())).child(this.cell(colors, syntax, row[side], lang, side)));
  },

  // Sideways scroll of one side: horizontal trackpad or Shift+wheel. Plain vertical wheel is left to the list.
  /** @this {DiffState} @param {"left"|"right"} side @param {any} event @param {any} cx */
  scrollSide(side, event, cx) {
    const delta = event.delta ?? { x: 0, y: 0 };
    const shift = event.modifiers?.shift === true;
    if (!shift && Math.abs(delta.x) <= Math.abs(delta.y)) {
      return;
    }
    const dx = shift && !delta.x ? delta.y : delta.x;
    const width = event.bounds?.size?.width ?? event.bounds?.width ?? 0;
    const viewport = side === "left" ? width * this.splitRatio() : width * (1 - this.splitRatio());
    const max = Math.max(0, (this.sideWidths?.[side] ?? 0) - viewport);
    const next = Math.min(max, Math.max(0, this.hScroll[side] - dx));
    cx.stop_propagation();
    if (next !== this.hScroll[side]) {
      this.hScroll[side] = next;
      cx.notify();
    }
  },

  /** @param {any} colors @param {any} kind */
  rulerColor(colors, kind) {
    if (kind === "added") {
      return colors.ansi2;
    }
    return kind === "removed" ? colors.ansi1 : colors.accent;
  },

  // Where the changes are, over the whole file (like VS Code's overview ruler); a click jumps there.
  /** @param {any} colors @param {any} items */
  changeRuler(colors, items) {
    const count = items.length;
    if (!count) {
      return div();
    }
    const runs = changeRuns(items);
    return div().id("d-ruler").absolute().top_0().right(RULER_RIGHT).w(RULER_WIDTH).h_full()
      .on_mouse_down("left", (event, cx) => {
        const height = event.bounds?.height;
        if (!height || !event.local_position) {
          return;
        }
        this.scroller.scroll_to_item(Math.min(count - 1, Math.floor((event.local_position.y / height) * count)), "center");
        cx.stop_propagation();
        cx.notify();
      })
      .children(runs.map((run) => div().absolute().left_0().w_full().top(`${(run.start / count) * 100}%`).h(`${((run.end - run.start) / count) * 100}%`)
        .min_h(RULER_MIN_MARK).bg(/** @type {any} */ (tint(/** @type {any} */ (this.rulerColor(colors, run.kind)), RULER_ALPHA)))));
  },

  /** @param {any} key @param {any} cx */
  selectHunkByKey(key, cx) {
    if (key.startsWith(ROW_KEY_PREFIX)) {
      this.pickRow(Number(key.slice(ROW_KEY_PREFIX.length)), cx);
      return;
    }
    if (!key.startsWith(HUNK_KEY_PREFIX) || !this.hunks) {
      return;
    }
    this.hunk = Number(key.slice(HUNK_KEY_PREFIX.length));
    cx.notify();
  },

  // Split layout with an editable working tree: the HEAD/index side of each row on the left
  // (blank where the right only adds), the whole working file in the editor on the right.
  /** @param {any} colors @param {any} syntax @param {any} lang @param {any} size @param {any} height */
  editableBody(colors, syntax, lang, size, height) {
    const items = this.pairs;
    const listId = `diff-${this.diffKey}-e`;
    const itemKey = (/** @type {number} */ index) => (items[index]?.kind === HUNK_ROW ? `${HUNK_KEY_PREFIX}${items[index].hunk}` : `r${index}`);
    const leftRow = (/** @type {any} */ row) => {
      if (row.kind === HUNK_ROW) {
        return this.hunkHeaderRow(colors, row, height);
      }
      if (row.kind === "") {
        return h_flex().h(height).w_full().px(10).items_center().text_color(colors.dim).child(row.text);
      }
      return h_flex().h(height).w_full().child(this.cell(colors, syntax, row.left, lang, "left"));
    };
    const drawRange = (/** @type {any} */ range) => items.slice(range.start, range.end).map(leftRow);
    return h_flex().id("d-body").flex_1().min_h(0).font_family(codeFont()).text_size(size)
      .on_mouse_down("left", (event) => this.notePickModifiers(event))
      .on_window_mouse_move((event, cx) => this.moveSplitDrag(event, cx))
      .on_window_mouse_up("left", (_event, cx) => this.endSplitDrag(cx))
      .child(div().w(this.splitWidth()).min_w(0).h_full().relative()
        .child(v_virtual_list(listId, items.length, height, itemKey, drawRange)
          .track_scroll(this.scroller)
          .on_item_click((key, cx) => this.selectHunkByKey(key, cx))
          .size_full())
        .child(Scrollbar.vertical(listId).viewport_from_layout().absolute().inset_0()))
      .child(this.draggableDivider(this.splitDivider(colors)))
      .child(div().id("d-editor").flex_1().min_w(0).h_full()
        .on_key_down((event, cx) => {
          if (event.key === "s" && event.modifiers?.platform) {
            cx.stop_propagation();
            this.saveWorking(cx);
          }
        })
        .child(Editor.new(this.editor).size_full()));
  },

  /** @param {any} colors */
  markdownDiffBody(colors) {
    const versions = markdownDiffVersions(this.lines);
    return h_flex().flex_1().min_h(0).p(12).gap(12).bg(colors.background)
      .child(v_flex().flex_1().min_w(0).gap(6)
        .child(div().text_size(TEXT.caption).text_color(colors.muted).child("Before"))
        .child(div().id("d-markdown-old").flex_1().overflow_y_scrollbar().p(12).rounded(6).bg(colors.raised)
          .child(TextView.markdown("d-markdown-old", versions.old).w_full().selectable(true).scrollable(false))))
      .child(v_flex().flex_1().min_w(0).gap(6)
        .child(div().text_size(TEXT.caption).text_color(colors.muted).child("After"))
        .child(div().id("d-markdown-new").flex_1().overflow_y_scrollbar().p(12).rounded(6).bg(colors.raised)
          .child(TextView.markdown("d-markdown-new", versions.next).w_full().selectable(true).scrollable(false))));
  },

  /** @param {any} colors @param {any} target */
  diffBody(colors, target) {
    if (this.markdownDiffEnabled && this.markdownDiff && !this.truncated) {
      return this.markdownDiffBody(colors);
    }
    const syntax = syntaxColors(colors);
    const lang = languageOf(target.path);
    const size = /** @type {number} */ (codeSize());
    const height = Math.round(size * codeLineHeight());
    if (this.split && this.editor) {
      return this.editableBody(colors, syntax, lang, size, height);
    }
    const items = (this.split ? this.pairs : this.lines) ?? this.rows ?? [];
    const listId = `diff-${this.diffKey}-${this.split ? "s" : "i"}`;
    const itemKey = (/** @type {number} */ index) => (items[index]?.kind === HUNK_ROW ? `${HUNK_KEY_PREFIX}${items[index].hunk}` : `r${index}`);
    const drawRange = (/** @type {any} */ range) => items.slice(range.start, range.end).map((/** @type {any} */ row) => this.diffRow(colors, syntax, lang, height, row));
    // Widest line sets the content width, so long lines scroll sideways instead of clipping.
    // Side by side, each side is scrolled sideways on its own: its content is its own widest line.
    let widest = 0;
    const sideWidest = { left: 0, right: 0 };
    for (const row of items) {
      widest = Math.max(widest, row.text?.length ?? 0);
      sideWidest.left = Math.max(sideWidest.left, row.left?.text?.length ?? 0);
      sideWidest.right = Math.max(sideWidest.right, row.right?.text?.length ?? 0);
    }
    this.sideWidths = { left: sideWidest.left * DIFF_CHAR_RATIO * size, right: sideWidest.right * DIFF_CHAR_RATIO * size };
    const minWidth = Math.max(DIFF_MIN_WIDTH, (widest * DIFF_CHAR_RATIO + DIFF_GUTTER) * size);
    return div().id("d-body").flex_1().min_h(0).relative().font_family(codeFont()).text_size(size)
      .on_mouse_down("left", (event) => this.notePickModifiers(event))
      // One handler on the body, never one per row: an on_scroll_wheel inside a virtual list's rows leaves the whole list blank.
      .when(this.split, (el) => el.on_scroll_wheel((/** @type {any} */ event, /** @type {any} */ cx) => this.scrollSide(wheelSide(event.local_position?.x, event.bounds?.width, this.splitRatio()), event, cx)))
      .on_window_mouse_move((event, cx) => this.moveSplitDrag(event, cx))
      .on_window_mouse_up("left", (_event, cx) => this.endSplitDrag(cx))
      .child(div().id("d-x").size_full().when(!this.split, (el) => el.overflow_x_scrollbar())
        .child(div().h_full().when(this.split, (el) => el.w_full()).when(!this.split, (el) => el.min_w(minWidth))
          .child(v_virtual_list(listId, items.length, height, itemKey, drawRange)
            .track_scroll(this.scroller)
            .on_item_click((key, cx) => this.selectHunkByKey(key, cx))
            .size_full())))
      .child(Scrollbar.vertical(listId).viewport_from_layout().absolute().inset_0())
      .child(this.changeRuler(colors, items))
      .when(this.split, (el) => el.child(this.draggableDivider(div().absolute().top_0().left(this.splitWidth()).w(SPLIT_DIVIDER_WIDTH).h_full())
        .hover((/** @type {any} */ handle) => handle.bg(tint(/** @type {any} */ (colors.accent), SPLIT_HANDLE_HOVER)))));
  },

  renderDiff() {
    const colors = theme();
    const target = this.target;
    const root = v_flex().id("herdr-vscode-diff").size_full().min_w(0).min_h(0).overflow_hidden().bg(/** @type {`#${string}`} */ (colors.background)).text_color(/** @type {`#${string}`} */ (colors.foreground)).text_size(TEXT.body);
    if (!target) {
      return root.child(Message("Pick a file in Changes to see its diff here."));
    }
    root.child(this.diffHeader(colors, target));
    const conflicts = this.diffConflictBar(colors);
    if (conflicts) {
      root.child(conflicts);
    }
    if (this.problem) {
      return root.child(Message(this.problem));
    }
    if (!this.rows) {
      return root.child(Message("Loading…"));
    }
    editorOverviewMarks(partialEditor(), (this.lines ?? []).map((row) => row.text ?? "").join("\n"));
    root.child(this.diffBody(colors, target));
    if (this.truncated) {
      root.child(Message(`Showing the first ${MAX_ROWS} lines of the diff.`));
    }
    return root;
  },
});
