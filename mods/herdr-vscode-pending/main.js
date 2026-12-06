import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, exec, run, spaces, layout, props, setShared, shared, checking, nextCommand, home, appHome, readTextFile } from "herdr";
import { setActive, baseName } from "./ws.js";
import { TEXT, IconButton, FileIcon, Message, viewRoot } from "./ui.js";
import { loadIcons } from "./icons.js";
import { timeAgo } from "./git-core.js";
import { findNode } from "./layout-core.js";
import { repoWebPage } from "./remote-url.js";
import ContextMenu from "./context-menu.js";
import { parseAudit, headerText, scanIsStale, resolvePendingRoot, nextPendingBadge, PENDING_PROBE_TIMEOUT_MS } from "./pending-web-core.js";
import { toast, logError } from "./log.js";
import { runAction } from "./actions.js";
import { featureEnabled, loadSettings, getSetting, pollInterval } from "./settings.js";
import { PollPacer } from "./poll-core.js";

class HerdrVscodePending extends View {
  static MOD = "herdr-vscode-pending";
  static VIEW_ID = "ext-pending";
  static STACK = "sidebar-views";
  static SIDEBAR = "sidebar";
  static BADGE_KEY = "herdr-vscode.pending.badge";
  // The audit script (read-only, never fetches): settings.json pending.auditScript, else mod.json settings.auditScript, else the bundled copy.
  static BUNDLED_SCRIPT = "repo_pending_audit.py";
  static COPIED_TOAST_MS = 1500;
  static SCAN_TIMEOUT_MS = 60000;
  static REFRESH_MS = 300000;
  static REFRESH_MAX_MS = 1800000;
  static FIRST_SCAN_MS = 200;
  static SHOWN_POLL_MS = 1500;
  static AGO_TICK_MS = 30000;
  static ROW_PX = 24;
  static ICON_PX = 14;
  static URL_ITEM_AT = 3;

  /** @param {string} kind @param {Record<string, string>} t @returns {string} */
  static markerColor(kind, t) {
    const colors = /** @type {Record<string, string>} */ ({ ahead: t.accent, added: t.ansi2, untracked: t.dim, modified: t.ansi3, deleted: t.ansi1, conflict: t.ansi1, noUpstream: t.ansi1 });
    return colors[kind] ?? t.dim;
  }

  /** @param {string} path @returns {string} */
  static expandHome(path) {
    return path.replace(/^~(?=\/|$)/, home());
  }

  // settings.json "pending" wins; the installed mod.json "settings" (kept by sync.sh) is the fallback.
  // The two roots stay apart: selectPendingRoot picks between them and the default folders.
  /** @returns {Promise<{script: string, userRoot: string, modRoot: string}>} */
  static async scanSettings() {
    await loadSettings();
    const dir = `${appHome()}/mods/${HerdrVscodePending.MOD}`;
    const text = await readTextFile(`${dir}/mod.json`).catch(/** @returns {null} */ () => null);
    /** @type {{auditScript?: string, root?: string}} */
    let settings = {};
    try {
      settings = /** @type {{settings?: {auditScript?: string, root?: string}}} */ (JSON.parse(text ?? "{}")).settings ?? {};
    } catch (error) {
      logError(HerdrVscodePending.MOD, "mod.json is not valid JSON", String(error));
    }
    const auditScript = getSetting("pending", "auditScript", "") || settings.auditScript;
    const script = auditScript ? HerdrVscodePending.expandHome(auditScript) : `${dir}/${HerdrVscodePending.BUNDLED_SCRIPT}`;
    return { script, userRoot: String(getSetting("pending", "root", "") ?? ""), modRoot: String(settings.root ?? "") };
  }

  // One bounded host probe: `test -d <path>` as argv (a path with spaces needs no quoting), never throws.
  /** @param {string} path @returns {Promise<{code: number|null, stderr: string}>} */
  static probeDir(path) {
    return exec("test", ["-d", path], { timeout: PENDING_PROBE_TIMEOUT_MS })
      .then((result) => ({ code: result.code, stderr: result.stderr }))
      .catch((error) => ({ code: null, stderr: String(error?.message ?? error) }));
  }

  /** @param {string} path @returns {any|null} */
  static spaceAt(path) {
    return spaces().find((space) => !space.machine && space.folder.replace(/\/+$/, "") === path) ?? null;
  }

  /** @param {any} repo @returns {any[]} */
  static menuItems(repo) {
    return [
      { label: "Open as space", icon: "folder", act: { type: "space", repo } },
      { label: "Open in new tab", icon: "plus", act: { type: "tab", repo } },
      { label: "Show changes", icon: "branch", act: { type: "changes", repo } },
      { label: "Copy path", icon: "copy", act: { type: "copy", repo } },
    ];
  }

  /** @param {{path: string}} menu @returns {Promise<any|null>} */
  static async urlItem(menu) {
    const url = await repoWebPage(menu.path);
    return url ? { label: "Open repository", icon: "external", act: { type: "url", url } } : null;
  }

  /** @param {{path: string}} repo @returns {void} */
  static showChanges(repo) {
    setActive({ path: repo.path, name: baseName(repo.path) });
    run("layout.select", { stack: HerdrVscodePending.STACK, child: "scm" });
    run("layout.show", { id: HerdrVscodePending.SIDEBAR });
  }

  /** @param {{type: string, repo?: any, url?: string}} act @param {any} cx @returns {void} */
  static fire(act, cx) {
    const actions = /** @type {Record<string, () => unknown>} */ ({
      space: () => {
        const space = HerdrVscodePending.spaceAt(act.repo.path);
        run(space ? "space.select" : "space.new", space ? { id: space.id } : { folder: act.repo.path, name: baseName(act.repo.path) });
      },
      tab: () => run("tab.new", { folder: act.repo.path }),
      changes: () => HerdrVscodePending.showChanges(act.repo),
      copy: () => {
        cx.write_to_clipboard(act.repo.path);
        toast("herdr-vscode-pending", /** @type {any} */ ({ title: "Path copied", body: act.repo.path, timeout: HerdrVscodePending.COPIED_TOAST_MS }));
      },
      url: () => exec("open", [/** @type {string} */ (act.url)]).catch((error) => toast("herdr-vscode-pending", /** @type {any} */ ({ title: "Couldn't open the repository", body: String(error), level: "error" }))),
    });
    actions[act.type]?.();
  }

  /** @param {any} given @param {any} cx @returns {void} */
  init(given, cx) {
    const options = props() ?? given ?? {};
    if (options.menu) {
      this.menu = new ContextMenu(options.menu, HerdrVscodePending.fire, cx, { later: HerdrVscodePending.urlItem, laterAt: HerdrVscodePending.URL_ITEM_AT });
      return;
    }
    loadIcons(/** @type {any} */ (this), cx);
    this.result = null;
    this.error = null;
    this.scanning = false;
    this.scanStartedAt = null;
    this.scanDone = () => {};
    this.scanRun = 0;
    this.scannedAt = null;
    this.last = null;
    this.stale = false;
    this.root = null;
    this.wasShown = false;
    if (checking()) {
      return;
    }
    this.scanPacer = new PollPacer({ baseMs: HerdrVscodePending.REFRESH_MS, maxMs: HerdrVscodePending.REFRESH_MAX_MS });
    this.scanPacer.baseMs = pollInterval("pendingMs", HerdrVscodePending.REFRESH_MS, 10000);
    // The first scan starts from a timer, not from init: a task spawned inside init stalls at its first await
    // (the view then reads "Scanning…" until the watchdog restarts the scan about 75 s later).
    cx.timer.after(HerdrVscodePending.FIRST_SCAN_MS, (/** @type {any} */ cx) => {
      if (featureEnabled("pendingRepos")) {
        this.scan(cx, () => this.scheduleScan(cx));
      }
    });
    cx.timer.every(HerdrVscodePending.SHOWN_POLL_MS, (/** @type {any} */ cx) => {
      if (featureEnabled("pendingRepos")) {
        this.dropStaleScan(cx);
        this.rescanWhenShown(cx);
      }
    });
    cx.timer.every(HerdrVscodePending.AGO_TICK_MS, (/** @type {any} */ cx) => {
      if (featureEnabled("pendingRepos")) {
        cx.notify();
      }
    });
    cx.spawn(async (/** @type {any} */ cx) => {
      for (;;) {
        if ((await nextCommand()) === "refresh") {
          this.scan(cx);
        }
      }
    });
  }

  // One timer chain, not a fixed interval: the background scan waits for the last one and backs
  // off while no repo changes or the audit is slow.
  /** @param {any} cx @returns {void} */
  scheduleScan(cx) {
    cx.timer.after(this.scanPacer.nextMs(), (/** @type {any} */ cx) => {
      if (featureEnabled("pendingRepos")) {
        this.scan(cx, () => this.scheduleScan(cx));
      } else {
        this.scheduleScan(cx);
      }
    });
  }

  // Each time the view comes into sight it scans again.
  /** @param {any} cx @returns {void} */
  rescanWhenShown(cx) {
    const shown = /** @type {any} */ (findNode(/** @type {any} */ (layout()), HerdrVscodePending.STACK))?.active === HerdrVscodePending.VIEW_ID;
    if (shown && !this.wasShown) {
      this.scanPacer?.reset();
      this.scan(cx);
    }
    this.wasShown = shown;
  }

  // A scan whose task never ended (stranded by a mod reload, a hung read) must not block every later scan.
  /** @param {any} cx @returns {void} */
  dropStaleScan(cx) {
    if (!scanIsStale({ scanning: this.scanning, startedAt: this.scanStartedAt, now: Date.now(), timeoutMs: HerdrVscodePending.SCAN_TIMEOUT_MS })) {
      return;
    }
    logError(HerdrVscodePending.MOD, "a scan did not finish, starting over", `started ${Math.round((Date.now() - this.scanStartedAt) / 1000)} s ago`);
    this.scanRun += 1;
    this.scanning = false;
    this.error = "The last scan did not finish.";
    cx.notify();
    this.scan(cx, this.scanDone);
  }

  // `selectedRoot` is the folder the audit ran on (null when none was chosen); `transient` marks a failure that
  // may pass on the next scan, so the last good same-root result stays.
  /** @returns {Promise<{error: string|null, transient: boolean, selectedRoot: string|null, repos?: any[], scanned?: number, root?: string|null}>} */
  async runAudit() {
    const { script, userRoot, modRoot } = await HerdrVscodePending.scanSettings();
    const picked = await resolvePendingRoot({ userRoot, modRoot, home: home(), probe: HerdrVscodePending.probeDir });
    this.root = picked.root;
    if (!picked.ok) {
      return { error: picked.error, transient: picked.transient, selectedRoot: picked.root };
    }
    const result = await exec("python3", ["-I", script, "--json", "--root", picked.root], { timeout: HerdrVscodePending.SCAN_TIMEOUT_MS })
      .catch((error) => ({ code: -1, stdout: "", stderr: String(error?.message ?? error) }));
    const parsed = result.code === 0 ? parseAudit(result.stdout) : { error: result.stderr.trim() || `repo-pending-audit exited ${result.code}` };
    return { ...parsed, error: parsed.error ?? null, transient: true, selectedRoot: picked.root };
  }

  /** @param {any} cx @param {() => void} done @returns {void} */
  scan(cx, done = () => {}) {
    if (!featureEnabled("pendingRepos")) {
      done();
      return;
    }
    if (this.scanning) {
      done();
      return;
    }
    this.scanning = true;
    this.scanDone = done;
    this.scanStartedAt = Date.now();
    const run = ++this.scanRun;
    const startedAt = this.scanStartedAt;
    const before = JSON.stringify(this.result);
    cx.notify();
    cx.spawn(async (/** @type {any} */ cx) => {
      /** @type {{error: string|null, transient?: boolean, selectedRoot?: string|null, repos?: any[], scanned?: number, root?: string|null}} */
      let parsed;
      try {
        parsed = await this.runAudit();
      } catch (error) {
        logError(HerdrVscodePending.MOD, "scan failed", String(/** @type {Error} */ (error)?.message ?? error));
        parsed = { error: `Scan failed: ${String(/** @type {Error} */ (error)?.message ?? error)}`, transient: true, selectedRoot: this.root ?? null };
      }
      if (run !== this.scanRun) {
        return;
      }
      this.error = parsed.error;
      const next = nextPendingBadge({ last: this.last, root: parsed.selectedRoot ?? null, ok: !parsed.error, transient: parsed.transient, repoCount: parsed.repos?.length ?? 0 });
      if (!parsed.error) {
        this.result = parsed;
        this.scannedAt = Date.now();
      } else if (!next.keepResult) {
        this.result = null;
        this.scannedAt = null;
      }
      this.last = { root: next.root, count: next.count };
      this.stale = next.stale;
      if (shared(HerdrVscodePending.BADGE_KEY) !== next.count) {
        setShared(HerdrVscodePending.BADGE_KEY, next.count);
      }
      this.scanning = false;
      this.scanPacer?.note({ changed: JSON.stringify(this.result) !== before, tookMs: Date.now() - startedAt });
      done();
      cx.notify();
    });
  }

  /** @param {Record<string, any>} t @param {any} repo @returns {any} */
  row(t, repo) {
    return h_flex().id(`repo-${repo.path}`).h(HerdrVscodePending.ROW_PX).flex_none().px(10).gap(6).items_center().cursor_pointer()
      .tooltip(repo.path)
      .hover((style) => style.bg(t.hover))
      .on_click(() => HerdrVscodePending.showChanges(repo))
      .on_mouse_down("right", (_event, cx) => {
        cx.stop_propagation();
        ContextMenu.open(HerdrVscodePending.MOD, /** @type {any} */ ({ title: repo.rel, subtitle: repo.path, path: repo.path, items: HerdrVscodePending.menuItems(repo) }), 1);
      })
      .child(FileIcon(/** @type {any} */ (this).icons, repo.path, { dir: true, size: HerdrVscodePending.ICON_PX }))
      .child(div().flex_none().max_w(160).truncate().child(repo.rel))
      .child(div().flex_none().text_size(TEXT.caption).text_color(t.ansi6 ?? t.muted).child(repo.branch))
      .child(h_flex().flex_1().min_w(0).gap(5).overflow_hidden().text_size(TEXT.caption)
        .children(repo.markers.map((/** @type {{kind: string, text: string}} */ marker) => div().flex_none().text_color(/** @type {`#${string}`} */ (HerdrVscodePending.markerColor(marker.kind, t))).child(marker.text))))
      .children(repo.sync ? [this.syncButton(repo)] : []);
  }

  // Pull then push, or push alone, with no confirm; the view scans again when it ends.
  /** @param {any} repo @returns {any} */
  syncButton(repo) {
    const pull = repo.sync === "pull";
    return IconButton({
      id: `sync-${repo.path}`,
      icon: pull ? "arrow-down" : "arrow-up",
      label: pull ? "Pull, then push" : "Push",
      onClick: () => {
        const steps = [...(pull ? [{ cmd: "git", args: ["pull"] }] : []), { cmd: "git", args: ["push"] }];
        runAction({ cmd: "git", args: steps[0].args, steps, cwd: repo.path, doing: pull ? "Pulling and pushing" : "Pushing", done: `${pull ? "Synced" : "Pushed"} ${repo.rel}`, root: repo.path })
          .finally(() => run(`${HerdrVscodePending.MOD}.refresh`));
      },
    });
  }

  /** @param {Record<string, any>} t @returns {any} */
  header(t) {
    const summary = headerText({ result: this.result, error: this.error, root: this.root });
    const ago = this.scannedAt ? `scanned ${timeAgo(this.scannedAt)} ago${this.stale ? " (stale: the last scan failed)" : ""}` : "";
    return h_flex().h(30).flex_none().px(10).gap(6).items_center().border_b(1).border_color(t.border)
      .child(div().flex_none().font_medium().child(summary))
      .child(div().flex_1().min_w(0).truncate().text_size(TEXT.caption).text_color(t.dim).child(ago))
      .child(IconButton({ id: "pending-refresh", icon: "refresh", label: "Scan again", spinning: this.scanning, onClick: (cx) => this.scan(cx) }));
  }

  /** @returns {any} */
  render() {
    if (this.menu) {
      return this.menu.render();
    }
    const t = theme();
    const repos = this.result && "repos" in this.result ? this.result.repos : [];
    return viewRoot(HerdrVscodePending.MOD, "Pending Repos").size_full().bg(/** @type {`#${string}`} */ (t.chrome)).text_size(TEXT.small).text_color(/** @type {`#${string}`} */ (t.foreground))
      .child(this.header(t))
      .when(Boolean(this.error), (el) => el.child(Message(this.error, true)))
      .child(v_flex().id("pending-body").flex_1().min_h(0).overflow_y_scrollbar()
        .when(Boolean(this.result) && repos.length === 0, (el) => el.child(Message("Every repo is committed and pushed.")))
        .children(repos.map((/** @type {any} */ repo) => this.row(t, repo))));
  }
}

export default HerdrVscodePending;
