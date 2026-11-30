// The CI job log in a centre viewer tab: one tab per space, reused for the next job you open
// (shared("herdr-vscode-ci.view")[spaceId] = { root, on, job: { id, name, url } }).
// Mixed into the CI view: a copy opened with props { mode: "view" } is the log tab.
import { div } from "gpui-kit";
import { v_flex, h_flex, v_virtual_list, Scrollbar, VirtualListScrollHandle } from "gpui-base";
import { theme, exec } from "herdr";
import { showInViewer, viewerValue } from "./tabs.js";
import { parseJobLog, nextError, widestRow } from "./ci-log-core.js";
import { TEXT, IconButton, Message, codeFont, codeSize, codeLineHeight } from "./ui.js";
import { loadIcons } from "./icons.js";
import { logError } from "./log.js";

const MOD = "herdr-vscode-ci";
const FOLLOW_MS = 400;
const MIN_WIDTH = 400;
const CHAR_RATIO = 0.62;
const GUTTER = 24;

/** @typedef {{ id: string|number, name: string, url?: string }} LogJob */
/** @typedef {{ root: string, on: string|null, job: LogJob, at?: number }} LogTarget */

// Opens (or reuses) the log tab of the active space on this job.
/** @param {string} root @param {string|null} on @param {LogJob} job */
export function showJobLog(root, on, job) {
  showInViewer(MOD, { root, on: on ?? null, job: { id: job.id, name: job.name, url: job.url } }, `Log · ${job.name}`);
}

export const logViewMethods = /** @type {any} */ ({
  /** @param {any} initProps @param {any} cx @param {boolean} checking */
  initLog(initProps, cx, checking) {
    this.logView = true;
    this.space = initProps.space ?? null;
    this.projects = new Map();
    this.logScroller = VirtualListScrollHandle.new();
    this.log = null;
    this.logError = null;
    this.errorAt = -1;
    this.scrollTo = -1;
    loadIcons(/** @type {any} */ (this), cx);
    if (checking) {
      return;
    }
    cx.timer.every(FOLLOW_MS, (/** @type {any} */ timerCx) => this.followLog(timerCx));
  },

  /** @returns {LogTarget|null} */
  logTarget() {
    return /** @type {LogTarget|null} */ (viewerValue(MOD, this.space));
  },

  // Loads again when the space's log value changes: another job, or the same job asked for again.
  /** @param {any} cx */
  followLog(cx) {
    const target = this.logTarget();
    const key = target?.job ? `${target.on ?? ""}\0${target.root}\0${target.job.id}\0${target.at ?? 0}` : null;
    if (key === this.logKey) {
      return;
    }
    this.logKey = key;
    this.log = null;
    this.logError = null;
    this.errorAt = -1;
    if (target?.job) {
      this.loadLog(target, cx);
    }
    cx.notify();
  },

  /** @param {LogTarget} target @param {any} cx */
  loadLog(target, cx) {
    const key = this.logKey;
    this.loadingLog = true;
    cx.spawn(async (/** @type {any} */ spawnCx) => {
      try {
        const project = await this.projectFor(target.root, target.on);
        if (project.error) {
          throw new Error(project.error);
        }
        const text = await project.log(target.job);
        if (this.logKey !== key) {
          return;
        }
        this.log = parseJobLog(text, project.provider);
        this.logError = null;
        // Open on the failed step, as the GitHub Actions extension does.
        this.scrollTo = this.log.failedStep;
        this.errorAt = this.log.errors[0] ?? -1;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logError(MOD, "job log failed", message);
        if (this.logKey === key) {
          this.logError = message;
        }
      } finally {
        this.loadingLog = false;
        spawnCx.notify();
      }
    });
  },

  /** @param {any} cx */
  refreshLog(cx) {
    const target = this.logTarget();
    if (target?.job && !this.loadingLog) {
      this.loadLog(target, cx);
      cx.notify();
    }
  },

  /** @param {1|-1} direction @param {any} cx */
  jumpToError(direction, cx) {
    const at = nextError(this.log?.errors ?? [], this.errorAt, direction);
    if (at < 0) {
      return;
    }
    this.errorAt = at;
    this.logScroller.scroll_to_item(at, "center");
    cx.notify();
  },

  /** @param {any} cx */
  jumpToFailedStep(cx) {
    const at = this.log?.failedStep ?? -1;
    if (at >= 0) {
      this.logScroller.scroll_to_item(at, "top");
      cx.notify();
    }
  },

  /** @param {any} t @param {LogTarget|null} target */
  logHeader(t, target) {
    const log = this.log;
    const errors = log?.errors.length ?? 0;
    const position = errors && this.errorAt >= 0 ? `${log.errors.indexOf(this.errorAt) + 1}/${errors}` : String(errors);
    const url = target?.job?.url;
    return h_flex().h(36).flex_none().px(10).gap(6).items_center().border_b(1).border_color(t.border)
      .child(div().flex_1().min_w(0).truncate().font_medium().child(target?.job?.name ?? "Job log"))
      .when(errors > 0, (el) => el
        .child(div().text_size(TEXT.caption).text_color(t.ansi1).child(`${position} ${errors === 1 ? "error" : "errors"}`))
        .child(IconButton({ id: "log-prev", icon: "arrow-up", label: "Previous error", size: 22, onClick: (cx) => this.jumpToError(-1, cx) }))
        .child(IconButton({ id: "log-next", icon: "arrow-down", label: "Next error", size: 22, onClick: (cx) => this.jumpToError(1, cx) }))
        .child(IconButton({ id: "log-step", icon: "alert", label: "Go to failed step", size: 22, onClick: (cx) => this.jumpToFailedStep(cx) })))
      .when(Boolean(url), (el) => el.child(IconButton({ id: "log-web", icon: "external", label: "Open log in browser", size: 22, onClick: () => {
        exec("open", [url]).catch(() => {});
      } })))
      .child(IconButton({ id: "log-refresh", icon: "refresh", label: "Refresh", spinning: Boolean(this.loadingLog), size: 22, onClick: (cx) => this.refreshLog(cx) }));
  },

  /** @param {any} t @param {string} kind */
  logColor(t, kind) {
    if (kind === "error") {
      return t.ansi1;
    }
    if (kind === "warning") {
      return t.ansi3;
    }
    if (kind === "command") {
      return t.ansi4;
    }
    return t.foreground;
  },

  /** @param {any} t */
  logBody(t) {
    const rows = this.log.rows;
    const size = /** @type {number} */ (codeSize());
    const height = Math.round(size * codeLineHeight());
    const listId = `ci-log-${this.logKey}`;
    if (this.scrollTo >= 0) {
      this.logScroller.scroll_to_item(this.scrollTo, "top");
      this.scrollTo = -1;
    }
    const drawRange = (/** @type {any} */ range) => rows.slice(range.start, range.end).map((/** @type {any} */ row, /** @type {number} */ offset) => {
      const index = range.start + offset;
      const line = h_flex().h(height).w_full().px(10).items_center().whitespace_nowrap().text_color(this.logColor(t, row.kind))
        .when(index === this.errorAt, (el) => el.bg(t.selected))
        .child(row.kind === "group" ? `▸ ${row.text}` : row.text || " ");
      return row.kind === "group" ? line.font_semibold() : line;
    });
    // The widest line sets the content width, so long lines scroll sideways instead of clipping.
    const minWidth = Math.max(MIN_WIDTH, widestRow(rows) * CHAR_RATIO * size + GUTTER);
    return div().id("log-body").flex_1().min_h(0).relative().font_family(codeFont()).text_size(size)
      .child(div().id("log-x").size_full().overflow_x_scrollbar()
        .child(div().h_full().min_w(minWidth)
          .child(v_virtual_list(listId, rows.length, height, (/** @type {number} */ index) => `l${index}`, drawRange)
            .track_scroll(this.logScroller)
            .size_full())))
      .child(Scrollbar.vertical(listId).viewport_from_layout().absolute().inset_0());
  },

  renderLog() {
    const t = theme();
    const target = this.logTarget();
    const root = v_flex().id("ci-log").size_full().min_w(0).min_h(0).overflow_hidden().bg(/** @type {`#${string}`} */ (t.background)).text_color(/** @type {`#${string}`} */ (t.foreground)).text_size(TEXT.body)
      .child(this.logHeader(t, target));
    if (!target?.job) {
      return root.child(Message("Pick a job in CI / CD and choose Show Log."));
    }
    if (this.logError) {
      return root.child(Message(this.logError, true));
    }
    if (!this.log) {
      return root.child(Message("Loading log…"));
    }
    if (!this.log.rows.length) {
      return root.child(Message("The log is empty."));
    }
    return root.child(this.logBody(t));
  },
});
