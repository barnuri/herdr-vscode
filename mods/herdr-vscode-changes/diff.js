import { div } from "gpui-kit";
import { v_flex, h_flex, v_virtual_list, Scrollbar, VirtualListScrollHandle, EditorState, Editor } from "gpui-base";
import { theme, readTextFile, writeTextFile, exec, window } from "herdr";
import { git, bump } from "./ws.js";
import { splitHunks, hunkPatch, linesPatch, lineKey, pickLines } from "./scm-core.js";
import { READ, diffRows, splitRows, lineStartOffset } from "./git-core.js";
import { lexCached, languageOf, syntaxColors, editorSyntax, editorLanguageOf } from "./syntax-core.js";
import { TEXT, Icon, IconButton, FileIcon, Message, Badge, codeFont, codeSize, codeLineHeight, tabSpaces, codeWrap, tint, SPIN_MS } from "./ui.js";
import { AUTOSAVE_DEFAULT, autoSaveDue } from "./fileops-core.js";
import { linksIn, watchLinks, linkedRunChildren } from "./links.js";
import { viewerValue, viewerTab, keptTabs } from "./tabs.js";
import { toast } from "./log.js";
import { askConfirm } from "./actions.js";
import { getSetting, setSetting, whenSettings } from "./settings.js";
import { diffOptionArgs } from "./text-core.js";

const MOD = "herdr-vscode-changes";
const CONFLICT = "conflict";
const MAX_ROWS = 6000;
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
const SHORT_SHA = 8;
const ERROR_TAIL = 400;
const SUCCESS_TIMEOUT_MS = 2000;
const AUTOSAVE_TICK_MS = 250;
const STALE_WRITE = /stale|changed|expected/i;
const ERROR_TIMEOUT_MS = 6000;
const NUMBER_WIDTH_FACTOR = 3;
const MARK_WIDTH_FACTOR = 1.6;
const HUNK_ROW = "@";
const ADDED = "+";
const REMOVED = "-";
const CONTEXT = " ";
const HUNK_KEY_PREFIX = "h";
const ROW_KEY_PREFIX = "r";
const PLAIN_DIFF = ["--no-ext-diff", "--no-textconv", "--no-color"];
const LOCAL_SCOPE = "local";
// `git diff --no-index` exits 1 when the files differ.
/** @param {{ scope?: string }} target @param {number} code */
// git diff --no-index exits 1 when the files differ.
const diffOk = (target, code) => code === 0 || ((target.scope === LOCAL_SCOPE || target.scope === CONFLICT || target.scope === "files") && code === 1);
// Side by side shows the whole file: the diff is read again with every line as context (display only;
// hunks, staging and the hunk count keep the normal diff).
const FULL_CONTEXT = 1000000;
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
/** @typedef {{viewSpace?: any, propsTarget?: DiffTarget|null, fixed?: boolean, split?: boolean, scroller?: any, myTab?: any, diffKey?: string, linkBase?: any, target?: DiffTarget|null, rows?: DiffRow[]|null, problem?: string|null, hunk?: number, hunks?: HunkData|null, lastRaw?: string|null, fullLines?: string[]|null, truncated?: boolean, lines?: DiffRow[]|null, pairs?: DiffRow[]|null, adds?: number, dels?: number, loadingDiff?: boolean, loadSeq?: number, editor?: any, saved?: string, editorTarget?: DiffTarget|null, editedAt?: number, savingWorking?: boolean, applying?: boolean, dragRatio?: number|null, splitDragging?: boolean, editing?: boolean, icons?: any, lastLines?: any, syncDiff: (cx: any, poll?: boolean) => void, openWorkingEditor: (target: DiffTarget, text: string, cx: any) => void, workingDirty: () => boolean, adoptKeptTab: () => void, releaseWorkingEditor: (cx: any) => void, loadDiff: (cx: any, force?: boolean) => void, untrackedLines: (target: DiffTarget, seq: number) => Promise<string[]|null>, trackedLines: (target: DiffTarget, seq: number) => Promise<string[]|null>, applyLines: (lines: string[]) => void, loadWorkingText: (target: DiffTarget, cx: any) => Promise<void>, lineNumbers: (colors: any, row: DiffRow, side: "inline"|"left"|"right", size: number) => any[], revealWorkingLine: (hunk: any) => void, autoSaveWorking: (cx: any, leaving?: boolean) => void, goHunk: (step: number, cx: any) => void, saveWorking: (cx: any, options?: {quiet?: boolean}) => void, loadConflicts: (target: DiffTarget) => Promise<void>}} DiffState */

/** @param {DiffTarget} target @param {number|null} [context] @returns {string[]} */
function diffArgs(target, context = null) {
  const args = baseDiffArgs(target);
  const extra = [...diffOptionArgs({ ignoreTrimWhitespace: ignoreWhitespace() }), ...(context ? [`-U${context}`] : [])];
  if (!extra.length) {
    return args;
  }
  const at = args.indexOf("--");
  return [...args.slice(0, at), ...extra, ...args.slice(at)];
}

// diffEditor.ignoreTrimWhitespace (ED-29): hide leading/trailing whitespace changes. Off by default
// here; hunks are not stageable while it is on, because the shown patch differs from the file.
const ignoreWhitespace = () => getSetting("diffEditor", "ignoreTrimWhitespace", false) === true;

// Applies a patch to the index from a temp file; the patch travels as an argument, never as script.
const APPLY = 'f=$(mktemp) || exit 1; printf "%s" "$1" > "$f"; shift; git "$@" "$f"; c=$?; rm -f "$f"; exit $c';
// Writes a patch to a temp file and prints its path, so a confirm dialog can show a short git command.
const SAVE_PATCH = 'f=$(mktemp) || exit 1; printf "%s" "$1" > "$f" && printf "%s" "$f"';

/** @param {DiffTarget} target @returns {string[]} */
function baseDiffArgs(target) {
  if (target.scope === "commit") {
    return ["--literal-pathspecs", "show", "--format=", "-m", "--first-parent", ...PLAIN_DIFF, target.sha, "--", target.path];
  }
  if (target.scope === "stash") {
    return ["--literal-pathspecs", "diff", ...PLAIN_DIFF, `${target.ref}^1`, target.ref, "--", target.path];
  }
  // hv --diff a b: two files anywhere (code --diff); exit code 1 means "they differ".
  if (target.scope === "files") {
    return ["diff", "--no-index", ...PLAIN_DIFF, "--", String(target.left), `${target.root}/${target.path}`];
  }
  if (target.scope === "compare") {
    return ["--literal-pathspecs", "diff", ...PLAIN_DIFF, `${target.base}...${target.head ?? "HEAD"}`, "--", target.path];
  }
  // EX-12 save conflict: the file on disk against the unsaved text in a temp file (target.base).
  if (target.scope === CONFLICT) {
    return ["diff", "--no-index", ...PLAIN_DIFF, "--", target.path, String(target.base)];
  }
  // GH-04: a local history copy (outside the repo) against the file now.
  if (target.scope === LOCAL_SCOPE) {
    return ["diff", "--no-index", ...PLAIN_DIFF, "--", target.copy ?? "", target.path];
  }
  return ["--literal-pathspecs", "diff", ...(target.scope === "staged" ? ["--cached"] : []), ...PLAIN_DIFF, "--", target.path];
}

/** @param {DiffTarget} target @returns {string} */
function scopeLabel(target) {
  if (target.untracked) {
    return "new";
  }
  if (target.scope === "commit") {
    return `commit ${String(target.sha).slice(0, SHORT_SHA)}`;
  }
  if (target.scope === "stash") {
    return target.ref;
  }
  if (target.scope === "compare") {
    return `${target.base}…${target.head ?? "HEAD"}`;
  }
  if (target.scope === CONFLICT) {
    return "disk ↔ unsaved";
  }
  if (target.scope === LOCAL_SCOPE) {
    return target.subject ? `local · ${target.subject}` : "local history";
  }
  return target.scope;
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

/** @param {DiffRow} row @returns {string|null} */
function changeKind(row) {
  if (row.kind === ADDED) {
    return "added";
  }
  if (row.kind === REMOVED) {
    return "removed";
  }
  if (row.kind !== "pair") {
    return null;
  }
  const removed = row.left?.kind === REMOVED;
  const added = row.right?.kind === ADDED;
  if (removed && added) {
    return "modified";
  }
  return added ? "added" : removed ? "removed" : null;
}

// Runs of changed rows as { kind, start, end } over the row indexes.
/** @param {DiffRow[]} items @returns {{kind: string, start: number, end: number}[]} */
function changeRuns(items) {
  /** @type {{kind: string, start: number, end: number}[]} */
  const runs = [];
  items.forEach((row, index) => {
    const kind = changeKind(row);
    const last = runs[runs.length - 1];
    if (kind && last?.kind === kind && last.end === index) {
      last.end = index + 1;
    } else if (kind) {
      runs.push({ kind, start: index, end: index + 1 });
    }
  });
  return runs;
}

/** @param {any} value */
const lineNumber = (value) => (value !== undefined ? String(value) : "");

/** @param {any} target */
const stageableScope = (target) => target.scope === "unstaged" || target.scope === "staged";

// The working tree side is editable in the split layout (a local repo; writeTextFile has no `on`).
/** @param {any} target */
const editableTarget = (target) => Boolean(target && !target.on && (target.untracked || target.scope === "unstaged"));
// scm.editButton (default on): the split diff header gets an Edit button that swaps the right side
// for the whole working file in an editor. That editor does not line up with the left rows (no scroll
// sync or line decorations in EditorState yet, see docs/split-diff-editing.md), so it is opt-in per
// view. Delete the button, this flag and the editor path once herdr-app#1239 ships.
const editButtonOn = () => getSetting("scm", "editButton", true) !== false;

/** @param {any} head */
const isMergeDiff = (head) => /^diff --(cc|combined)/.test(head[0] ?? "");

// Puts each hunk's header row before the first side-by-side row at or after the hunk's new start, so
// hunk navigation and staging keep working on the whole-file rows.
/** @param {any} pairs @param {any} headers */
function spliceHunks(pairs, headers) {
  const out = [];
  let next = 0;
  let lastNew = 0;
  const anchorOf = (/** @type {any} */ header) => {
    const match = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(header.text);
    const start = Number(match?.[1] ?? 0);
    return start + (match?.[2] === "0" ? 1 : 0);
  };
  for (const row of pairs) {
    // A side-by-side pair counts by its right side; a unified row by itself.
    const side = row.kind === "pair" ? row.right : row;
    const line = side?.next ?? lastNew + 1;
    while (next < headers.length && anchorOf(headers[next]) <= line) {
      out.push(headers[next++]);
    }
    out.push(row);
    lastNew = side?.next ?? lastNew;
  }
  return [...out, ...headers.slice(next)];
}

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
    });
    this.scroller = VirtualListScrollHandle.new();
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
    const key = `${target.on ?? ""}|${target.root}|${target.scope}|${target.sha ?? target.ref ?? target.base ?? target.copy ?? ""}|${target.path}`;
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
      this.target = target;
      this.rows = null;
      this.problem = null;
      this.hunk = 0;
      this.hunks = null;
      this.lastRaw = null;
      this.fullLines = null;
      this.picked = new Set();
      this.pickAnchor = null;
      // The scroll handle is shared by every diff: start each new file at its top.
      this.scroller.scroll_to_item(0, "top");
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
    if (text.includes("\0")) {
      this.problem = "Binary file.";
      return null;
    }
    const all = text.replace(/\r/g, "").replace(/\n$/, "").split("\n");
    return [`@@ -0,0 +1,${all.length} @@ new file`, ...all.map((/** @type {string} */ line) => `+${line}`)];
  },

  /** @this {DiffState} @param {DiffTarget} target @param {number} seq @returns {Promise<string[]|null>} */
  async trackedLines(target, seq) {
    const result = await git(diffArgs(target), { cwd: target.root, on: target.on });
    if (seq !== this.loadSeq) {
      return null;
    }
    if (!diffOk(target, result.code)) {
      this.problem = result.stderr.trim() || "git diff failed";
      return null;
    }
    // Every line of the file is shown (unified and side by side); hunks, staging and the hunk count keep the normal diff.
    this.fullLines = null;
    const full = await git(diffArgs(target, FULL_CONTEXT), { cwd: target.root, on: target.on });
    if (seq !== this.loadSeq) {
      return null;
    }
    const fullLines = diffOk(target, full.code) ? full.stdout.replace(/\n$/, "").split("\n") : [];
    const firstFull = fullLines.findIndex((line) => line.startsWith("@@"));
    this.fullLines = diffOk(target, full.code) && firstFull >= 0 ? fullLines.slice(firstFull) : null;
    // Unchanged since the last poll: skip splitting and parsing.
    if (result.stdout === this.lastRaw && this.rows) {
      return null;
    }
    this.lastRaw = result.stdout;
    const lines = result.stdout.replace(/\n$/, "").split("\n");
    const first = lines.findIndex((line) => line.startsWith("@@"));
    if (first < 0) {
      this.problem = /^Binary files/m.test(result.stdout) ? "Binary file changed." : "No changes to show here any more.";
      this.rows = null;
      this.hunks = null;
      this.adds = 0;
      this.dels = 0;
      return null;
    }
    const parts = splitHunks(lines);
    this.hunks = stageableScope(target) && !target.untracked && !isMergeDiff(parts.head) && !ignoreWhitespace() ? parts : null;
    return lines.slice(first);
  },

  /** @this {DiffState} @param {string[]} lines */
  applyLines(lines) {
    this.problem = null;
    // Line numbers move when the diff changes: picked lines start over.
    this.picked = new Set();
    this.pickAnchor = null;
    this.truncated = lines.length > MAX_ROWS;
    this.rows = diffRows(lines.slice(0, MAX_ROWS).map((line) => line.replace(/\t/g, tabSpaces())));
    let hunkCount = 0;
    for (const row of this.rows) {
      if (row.kind === HUNK_ROW) {
        row.hunk = hunkCount++;
      }
    }
    // A truncated diff no longer matches the patch.
    if (this.truncated && this.hunks) {
      this.hunks = null;
    }
    this.hunk = Math.min(this.hunk ?? 0, Math.max(0, hunkCount - 1));
    // Whole-file rows with the normal hunk headers spliced in; without them, the normal rows.
    const headers = this.rows.filter((row) => row.kind === HUNK_ROW);
    const whole = this.fullLines?.length
      ? diffRows(this.fullLines.slice(0, MAX_ROWS).map((line) => line.replace(/\t/g, tabSpaces()))).filter((row) => row.kind !== HUNK_ROW)
      : null;
    this.lines = whole ? spliceHunks(whole, headers) : this.rows;
    this.pairs = whole ? spliceHunks(splitRows(whole), headers) : splitRows(this.rows);
    this.adds = this.rows.filter((row) => row.kind === ADDED).length;
    this.dels = this.rows.filter((row) => row.kind === REMOVED).length;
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
    this.hunk = (this.hunk + step + count) % count;
    const items = this.split ? this.pairs : this.lines;
    const index = items.findIndex((/** @type {DiffRow} */ row) => row.kind === HUNK_ROW && row.hunk === this.hunk);
    if (index >= 0) {
      this.scroller.scroll_to_item(index, "top");
    }
    this.revealWorkingLine(this.hunks.hunks[this.hunk]);
    cx.notify();
  },

  // Line mapping: the editor scrolls to its cursor, so put it on the hunk's first new line.
  /** @this {DiffState} @param {any[]|undefined} hunk */
  revealWorkingLine(hunk) {
    const line = Number(/^@@ -\d+(?:,\d+)? \+(\d+)/.exec(hunk?.[0] ?? "")?.[1]);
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
    if (autoSaveDue({ mode, dirty: this.workingDirty(), writable: true, editedAt: this.editedAt ?? 0, now: Date.now(), blurred: leaving })) {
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
    if (hunk) {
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
    if (!target || this.applying) {
      return;
    }
    const unstage = target.scope === "staged";
    this.applying = true;
    cx.notify();
    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        const args = [...READ, "apply", "--cached", "--whitespace=nowarn", ...(unstage ? ["--reverse"] : [])];
        const result = await exec("sh", ["-c", APPLY, "herdr-vscode-apply", patch, ...args], { cwd: target.root, on: target.on ?? null });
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
    const width = event.bounds?.width;
    if (!this.splitDragging || !width || !event.local_position) {
      return;
    }
    this.dragRatio = event.local_position.x / width;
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
      .when(Boolean(this.rows && this.hunks?.hunks.length && this.picked?.size), (el) => el.child(this.pickBar(colors)))
      .when(Boolean(this.rows && this.hunks?.hunks.length && !this.picked?.size), (el) => el.child(this.hunkBar(colors)))
      .when(this.canEdit(target), (el) => el.child(IconButton({ id: "d-edit", icon: "pencil", label: this.editing ? "Back to the aligned diff (read-only)" : "Edit the working file (not aligned with the left side)", active: this.editing, size: 22, onClick: (cx) => this.setEditing(!this.editing, cx) })))
      .child(div().id("d-ws").h(22).min_w(22).px(4).flex().items_center().justify_center().rounded(4).cursor_pointer().text_size(TEXT.caption).font_medium()
        .tooltip(ignoreWhitespace() ? "Show Leading/Trailing Whitespace Differences" : "Hide Leading/Trailing Whitespace Differences")
        .when(ignoreWhitespace(), (el) => el.bg(/** @type {any} */ (tint(/** @type {any} */ (colors.accent), "33"))).text_color(colors.foreground))
        .when(!ignoreWhitespace(), (el) => el.text_color(colors.muted).hover((style) => style.bg(colors.hover)))
        .on_click((/** @type {any} */ _e, /** @type {any} */ cx) => this.setIgnoreWhitespace(!ignoreWhitespace(), cx)).child("¶"))
      .child(IconButton({ id: "d-inline", icon: "inline", label: "Inline", active: !this.split, size: 22, onClick: (cx) => this.setSplit(false, cx) }))
      .child(IconButton({ id: "d-split", icon: "split", label: "Side by side", active: this.split, size: 22, onClick: (cx) => this.setSplit(true, cx) }));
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
      // Each side takes half the row, so a long line on one side never pushes the other off screen.
      return h_flex().h(height).w_full()
        .child(div().w(this.splitWidth()).min_w(0).h_full().overflow_hidden().child(this.cell(colors, syntax, row.left, lang, "left")))
        .child(this.splitDivider(colors))
        .child(div().flex_1().min_w(0).h_full().overflow_hidden().child(this.cell(colors, syntax, row.right, lang, "right")));
    }
    return h_flex().h(height).w_full().child(this.cell(colors, syntax, row, lang, "inline"));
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
      .on_mouse_move((event, cx) => this.moveSplitDrag(event, cx))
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

  /** @param {any} colors @param {any} target */
  diffBody(colors, target) {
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
    // Side by side, each side gets half the width, so the content is twice the widest side.
    let widest = 0;
    for (const row of items) {
      const width = this.split ? 2 * Math.max(row.left?.text?.length ?? 0, row.right?.text?.length ?? 0) : (row.text?.length ?? 0);
      widest = Math.max(widest, width);
    }
    const minWidth = Math.max(DIFF_MIN_WIDTH, (widest * DIFF_CHAR_RATIO + DIFF_GUTTER) * size);
    return div().id("d-body").flex_1().min_h(0).relative().font_family(codeFont()).text_size(size)
      .on_mouse_down("left", (event) => this.notePickModifiers(event))
      .on_mouse_move((event, cx) => this.moveSplitDrag(event, cx))
      .child(div().id("d-x").size_full().overflow_x_scrollbar()
        .child(div().h_full().min_w(minWidth)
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
    root.on_mouse_up("left", (_event, cx) => this.endSplitDrag(cx));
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
    root.child(this.diffBody(colors, target));
    if (this.truncated) {
      root.child(Message(`Showing the first ${MAX_ROWS} lines of the diff.`));
    }
    return root;
  },
});
