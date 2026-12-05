import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, spaces } from "herdr";
import { loadHistory, restoreEntry } from "./local-history.js";
import { mergeTimeline, entryFile, sourceLabel, filterTimeline } from "./history-core.js";
import { toast } from "./log.js";
import { git, baseName, bump, changedAt } from "./ws.js";
import { parseLog, LOG_FORMAT, timeAgo } from "./git-core.js";
import { describeTab } from "./kinds.js";
import { showInViewer } from "./tabs.js";
import { SectionHead, sectionOpen } from "./side-sections.js";
import { TEXT, Icon, IconButton } from "./ui.js";

const FOLLOW_MS = 500;
const RELOAD_MS = 30000;
const MAX_COMMITS = 60;
const ROW_HEIGHT = 22;
const MS_PER_SECOND = 1000;
const FOLLOWED_KINDS = new Set(["preview", "diff"]);
const SOURCE_FILTERS = [["all", "All"], ["commit", "Commits"], ["local", "Local saves"]];

const RESTORE_TOAST_MS = 3000;
const RESTORE_ERROR_TOAST_MS = 8000;

/** @typedef {{ section?: string, tlFile: any, tlItems: any[] | null, tlRows: any[] | null, tlDir?: string | null, tlBusy?: boolean, tlHot?: string | null, tlChanged?: number, tlSource?: string, followTimeline: (cx: any) => void, loadTimeline: (cx: any) => void, timelineRow: (t: any, file: TimelineFile, commit: TimelineCommit) => any, localRow: (t: any, file: TimelineFile, entry: TimelineEntry) => any, restoreLocal: (file: TimelineFile, entry: TimelineEntry, cx: any) => void }} TimelineThis */
/** @typedef {{ root: string, on: string | null, rel: string }} TimelineFile */
/** @typedef {{ hash: string, short: string, author: string, subject: string, at: number }} TimelineCommit */
/** @typedef {{ id: string, at: number, source: string }} TimelineEntry */

/** @returns {TimelineFile | null} */
function activeTabFile() {
  const space = spaces().find((candidate) => candidate.active);
  const tab = space?.tabs?.find((candidate) => candidate.active);
  if (!tab) {
    return null;
  }
  const described = describeTab(tab, space.id);
  const value = described.value;
  const rel = value?.rel ?? value?.path ?? null;
  if (!FOLLOWED_KINDS.has(described.kind) || !value?.root || !rel) {
    return null;
  }
  return { root: value.root, on: value.on ?? null, rel };
}

/** @param {any} t @param {string} text */
function hint(t, text) {
  return div().px(20).py(6).text_size(TEXT.small).text_color(t.dim).child(text);
}

/** @type {Object<string, any>} */
export const timelineMethods = {
  /** @param {any} initProps @param {any} cx @this {TimelineThis} */
  initTimeline(initProps, cx) {
    this.section = initProps.block ?? "timeline";
    this.tlFile = null;
    this.tlItems = null;
    this.tlRows = null;
    this.tlSource = "all";
    cx.timer.every(FOLLOW_MS, (/** @type {any} */ cx) => this.followTimeline(cx));
    cx.timer.every(RELOAD_MS, (/** @type {any} */ cx) => {
      if (this.tlFile) {
        this.loadTimeline(cx);
      }
    });
  },

  /** @param {any} cx @this {TimelineThis} */
  followTimeline(cx) {
    const file = activeTabFile();
    if (!file) {
      return;
    }
    // A save (or any repo change) bumps changedAt: reload so the new local history entry shows.
    if (JSON.stringify(file) === JSON.stringify(this.tlFile)) {
      if (changedAt() !== this.tlChanged) {
        this.tlChanged = changedAt();
        this.loadTimeline(cx);
      }
      return;
    }
    this.tlChanged = changedAt();
    this.tlFile = file;
    this.tlItems = null;
    this.tlRows = null;
    this.loadTimeline(cx);
    cx.notify();
  },

  /** @param {any} cx @this {TimelineThis} */
  loadTimeline(cx) {
    const file = this.tlFile;
    if (!file || this.tlBusy) {
      return;
    }
    this.tlBusy = true;
    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        const [result, local] = await Promise.all([
          git(["log", "-n", String(MAX_COMMITS), "--follow", LOG_FORMAT, "--", file.rel], { cwd: file.root, on: file.on }).catch(/** @returns {null} */ () => null),
          // GH-04: local saves of this file (local files only).
          file.on ? Promise.resolve(null) : loadHistory(`${file.root}/${file.rel}`).catch(/** @returns {null} */ () => null),
        ]);
        if (this.tlFile !== file) {
          return;
        }
        this.tlItems = result?.code === 0 ? parseLog(result.stdout) : [];
        this.tlDir = local?.dir ?? null;
        this.tlRows = mergeTimeline(this.tlItems, local?.entries ?? []);
      } finally {
        this.tlBusy = false;
        cx.notify();
      }
    });
  },

  /** @param {any} t @param {TimelineFile} file @param {TimelineCommit} commit @returns {any} */
  timelineRow(t, file, commit) {
    return h_flex().id(`tl-${commit.hash}`).h(ROW_HEIGHT).flex_none().pl(20).pr(8).gap(6).items_center().cursor_pointer()
      .hover((style) => style.bg(t.hover)).tooltip(`${commit.short} · ${commit.author}\n${commit.subject}`)
      .on_click(() => showInViewer("herdr-vscode-changes", { root: file.root, on: file.on, path: file.rel, scope: "commit", sha: commit.hash, subject: commit.subject }, `${baseName(file.rel)} @ ${commit.short}`))
      .child(Icon("git-commit", 12).text_color(t.dim))
      .child(div().flex_1().min_w(0).truncate().text_size(TEXT.small).child(commit.subject))
      .child(div().flex_none().text_size(TEXT.caption).text_color(t.dim).child(`${commit.author.split(" ")[0]} · ${timeAgo(commit.at * MS_PER_SECOND)}`))
      .child(IconButton({ id: `tl-copy-${commit.hash}`, icon: "copy", label: "Copy Commit Id", size: 18, onClick: (/** @type {any} */ cx) => cx.write_to_clipboard(commit.hash) }));
  },

  // The source filter row: All, Commits (git) or Local saves. The choice lives in tlSource (view state).
  /** @this {TimelineThis} @param {any} t @returns {any} */
  sourceFilter(t) {
    return h_flex().id("tl-source").h(ROW_HEIGHT).flex_none().px(20).gap(10).items_center().text_size(TEXT.caption)
      .children(SOURCE_FILTERS.map(([source, label]) => div().id(`tl-src-${source}`).cursor_pointer()
        .text_color(this.tlSource === source ? t.foreground : t.dim)
        .on_click((/** @type {any} */ _e, /** @type {any} */ cx) => {
          this.tlSource = source;
          cx.notify();
        })
        .child(label)));
  },

  // GH-04: a local save. Click compares that copy with the file now; the button restores it (GH-05).
  /** @this {TimelineThis} @param {any} t @param {TimelineFile} file @param {TimelineEntry} entry @returns {any} */
  localRow(t, file, entry) {
    const key = `tll-${entry.id}`;
    const label = sourceLabel(entry.source);
    const copy = entryFile(/** @type {string} */ (this.tlDir), entry.id);
    return h_flex().id(key).h(ROW_HEIGHT).flex_none().pl(20).pr(8).gap(6).items_center().cursor_pointer()
      .hover((style) => style.bg(t.hover)).tooltip(`${label} · ${new Date(entry.at).toLocaleString()}\nLocal history: click to compare with the file now`)
      .on_hover((/** @type {boolean} */ hovered, /** @type {any} */ cx) => {
        this.tlHot = hovered ? key : this.tlHot === key ? null : this.tlHot;
        cx.notify();
      })
      .on_click(() => showInViewer("herdr-vscode-changes", { root: file.root, on: null, path: file.rel, scope: "local", copy, subject: label }, `${baseName(file.rel)} (${label} ${timeAgo(entry.at)})`))
      .child(Icon("history", 12).text_color(t.dim))
      .child(div().flex_1().min_w(0).truncate().text_size(TEXT.small).child(label))
      .when(this.tlHot === key, (/** @type {any} */ el) => el.child(IconButton({ id: `${key}-restore`, icon: "discard", label: "Restore Contents", size: 18, onClick: (/** @type {any} */ cx) => this.restoreLocal(file, entry, cx) })))
      .child(div().flex_none().text_size(TEXT.caption).text_color(t.dim).child(timeAgo(entry.at)));
  },

  /** @this {TimelineThis} @param {TimelineFile} file @param {TimelineEntry} entry @param {any} cx */
  restoreLocal(file, entry, cx) {
    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        const changed = await restoreEntry(`${file.root}/${file.rel}`, entry.id);
        bump(file.root);
        toast("herdr-vscode-files", /** @type {any} */ ({ title: changed ? `Restored ${baseName(file.rel)}` : "Already the same", body: changed ? "The text before the restore is in the Timeline." : undefined, level: "success", timeout: RESTORE_TOAST_MS }));
      } catch (error) {
        toast("herdr-vscode-files", /** @type {any} */ ({ title: "Not restored", body: String(/** @type {any} */ (error)?.message ?? error), level: "error", timeout: RESTORE_ERROR_TOAST_MS }));
      }
      this.loadTimeline(cx);
    });
  },

  /** @this {TimelineThis} @returns {any} */
  renderTimeline() {
    const t = /** @type {any} */ (theme());
    const open = sectionOpen(this.section);
    const file = this.tlFile;
    const refresh = file
      ? IconButton({ id: "tl-refresh", icon: "refresh", label: "Refresh", size: 18, spinning: this.tlBusy, onClick: (/** @type {any} */ cx) => this.loadTimeline(cx) })
      : null;
    const root = v_flex().id("herdr-vscode-timeline").size_full().bg(t.chrome).text_color(t.foreground).overflow_hidden()
      .child(SectionHead(t, { block: this.section, title: file ? `Timeline · ${baseName(file.rel)}` : "Timeline", open, right: [refresh] }));
    if (!open) {
      return root;
    }
    if (!file) {
      return root.child(hint(t, "Open a file to see its history."));
    }
    if (!this.tlRows) {
      return root.child(hint(t, "Loading…"));
    }
    if (!this.tlRows.length) {
      return root.child(hint(t, "No commits or local saves for this file yet."));
    }
    const rows = filterTimeline(this.tlRows, this.tlSource);
    return root.child(this.sourceFilter(t)).child(v_flex().id("tl-rows").flex_1().min_h(0).overflow_y_scrollbar()
      .children(rows.map((row) => (row.type === "local" ? this.localRow(t, file, row.entry) : this.timelineRow(t, file, row.commit)))));
  },
};
