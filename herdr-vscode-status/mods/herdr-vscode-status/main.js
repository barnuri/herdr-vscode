import * as herdr from "herdr";
import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, home, openOverlay, closeOverlay, props, run, layout, checking, shared, setShared, window, nextCommand, spaces } from "herdr";
import { ctx, contextKey, git, gitStatus, repoTop, changedAt, baseName, workspace, watchGitDir, isGitWatched } from "./ws.js";
import { parseStatus } from "./git-core.js";
import { PollPacer } from "./poll-core.js";
import { workspaceProblems, countProblems } from "./panel-core.js";
import { mergeLspChecks } from "./lsp-core.js";
import { confirmMethods, runAction } from "./actions.js";
import { TEXT, Icon, ConfirmView, stateLook, viewRoot } from "./ui.js";
import { findNode } from "./layout-core.js";
import { AUTOSAVE_DEFAULT, AUTOSAVE_OFF, AUTOSAVE_AFTER_DELAY, autoSaveMode } from "./fileops-core.js";
import { featureEnabled, getSetting, pollInterval, setSetting, whenSettings } from "./settings.js";
import { toast } from "./log.js";
import { pickerMethods, activeEditor, openEditorPick, runIndentCommand } from "./picker.js";
import { indentLabel } from "./editor-status-core.js";
import { NOTIFY_KEY, noteState, clearNotes, markRead, toggleDnd, PROGRESS_KEY, runningTasks, progressText } from "./notify-core.js";
import { describeTab } from "./kinds.js";
import { blockedOwnerRegistration } from "./blocked-features.js";
import { webServerItem } from "./web-link-core.js";

/** @typedef {any} HostContext */
/** @typedef {any} HostElement */
/** @typedef {{ top?: string | null, cwd?: string, on?: string | null, branch?: string, detached?: boolean, upstream?: string, ahead?: number, behind?: number, noCommits?: boolean, files?: any[], staged?: number, unstaged?: number, untracked?: number, conflicts?: number, stash?: number, changed?: number, [key: string]: unknown }} Repo */
/** @typedef {{ [key: string]: any, errors?: number, warnings?: number }} Theme */

class HerdrVscodeStatus extends View {
  static MOD = "herdr-vscode-status";
  // Written by herdr-vscode-files (preview.js EOL_KEY, EOL_TARGET_KEY).
  static EOL_KEY = "herdr-vscode-files.eol";
  static EOL_TARGET_KEY = "herdr-vscode-files.eolTarget";
  static FOLLOW_MS = 400;
  static GIT_MS = 8000;
  // An unchanged repo backs off to this; a slow git call stretches it further.
  static GIT_MAX_MS = 60000;
  // A repo whose <gitdir> is watched reads on bump(); the poll is only a safety net.
  static WATCHED_GIT_MS = 60000;
  static DEFAULT_WIDTH = 1200;
  static WIDE_WIDTH = 900;
  static MID_WIDTH = 620;
  static RESIZE_THRESHOLD = 8;
  static MENU_WIDTH = 270;
  static MENU_ROW_HEIGHT = 44;
  static MENU_PADDING = 12;
  static NOTES_WIDTH = 420;
  static NOTES_HEIGHT = 360;
  static NOTE_BODY_MAX = 300;
  static COPY_TOAST_MS = 1500;
  static NO_UPSTREAM = "its upstream";
  static SHORT_SHA = 7;
  static CI_WORDS = {
    success: "passed", failure: "failed", running: "running", queued: "queued",
    manual: "manual", canceled: "canceled", skipped: "skipped", warning: "warning",
  };
  static STATUS_ARGS = ["status", "--porcelain=v1", "-z", "-b", "--no-renames", "--untracked-files=normal"];
  static STASH_ARGS = ["rev-list", "--walk-reflogs", "--count", "refs/stash"];
  static WEB_ROOT = ".local/share/herdr-vscode-web";
  static WEB_STATUS_URL = "http://127.0.0.1:3333/";

  /** @param {number} count @param {string} word @param {string} [suffix] */
  static plural(count, word, suffix = "s") {
    return `${count} ${word}${count === 1 ? "" : suffix}`;
  }

  /** @param {any} given @param {HostContext} cx */
  init(given, cx) {
    const options = props() ?? given ?? {};
    whenSettings(cx);
    if (options.confirm) {
      this.confirmSpec = options.confirm;
      this.confirmOverlay = options.overlay;
      this.confirmFocus = cx.focus_handle();
      this.confirmFocus.focus();
      return;
    }
    if (options.menu) {
      this.menu = options.menu;
      return;
    }
    if (options.pick) {
      /** @type {any} */ (this).initPick(options.pick, cx);
    }
    if (options.notes) {
      this.notes = true;
      setShared(NOTIFY_KEY, markRead(shared(NOTIFY_KEY)));
      return;
    }
    this.style = options.style === "vscode" ? "vscode" : "pill";
    this.width = HerdrVscodeStatus.DEFAULT_WIDTH;
    this.tops = new Map();
    this.repo = null;
    this.webItem = webServerItem({ up: false });
    if (checking()) {
      return;
    }
    this.pacer = new PollPacer({ baseMs: pollInterval("statusMs", HerdrVscodeStatus.GIT_MS, 1000), maxMs: HerdrVscodeStatus.GIT_MAX_MS });
    cx.timer.every(HerdrVscodeStatus.FOLLOW_MS, (/** @type {HostContext} */ cx) => {
      if (featureEnabled("statusBar")) {
        this.follow(cx);
      }
    });
    this.scheduleGit(cx);
    cx.spawn(async (/** @type {HostContext} */ cx) => {
      for (;;) {
        this.handleCommand(await nextCommand());
        cx.notify();
      }
    });
  }

  // Palette commands (mod.json "palette"): VS Code's Change Language Mode and indentation actions.
  /** @param {string} command */
  handleCommand(command) {
    if (command === "changeLanguageMode") {
      openEditorPick("language", this.width);
      return;
    }
    if (command === "selectIndentation") {
      openEditorPick("indent", this.width);
      return;
    }
    runIndentCommand(command, this.width);
  }

  // VS Code's "Spaces: 4" and "JavaScript" items for the focused file tab.
  /** @param {Theme} t */
  editorChips(t) {
    const active = activeEditor();
    if (!active) {
      return [];
    }
    const { entry } = active;
    return [
      ...(featureEnabled("cursorPosition") && entry.position ? [this.chip(t, "st-position", { color: t.muted, tip: entry.position.selected ? `${entry.position.selected} selected UTF-16 characters` : "Cursor position · click to go to line" }, `Ln ${entry.position.line}, Col ${entry.position.column}`)] : []),
      this.chip(t, "st-indent", { color: t.muted, tip: "Select Indentation", onClick: () => openEditorPick("indent", this.width) }, indentLabel(entry)),
      this.chip(t, "st-language", { color: t.muted, tip: "Select Language Mode", onClick: () => openEditorPick("language", this.width) }, entry.name),
    ];
  }

  // One timer chain: the next read backs off while the repo is unchanged or git is slow, and a
  // hidden window reads nothing.
  /** @param {HostContext} cx */
  scheduleGit(cx) {
    const configured = pollInterval("statusMs", HerdrVscodeStatus.GIT_MS, 1000);
    this.pacer.baseMs = isGitWatched(this.repo?.top) ? HerdrVscodeStatus.WATCHED_GIT_MS : configured;
    this.pacer.maxMs = Math.max(this.pacer.baseMs, HerdrVscodeStatus.GIT_MAX_MS);
    cx.timer.after(this.pacer.nextMs(), (/** @type {HostContext} */ cx) => {
      if (featureEnabled("statusBar") && window()?.visible !== false) {
        this.refresh(cx);
      }
      this.scheduleGit(cx);
    });
  }

  /** @param {HostContext} cx */
  follow(cx) {
    const key = /** @type {string} */ (contextKey(ctx()));
    if (key === /** @type {any} */ (this).key && changedAt() === this.seenChange) {
      return;
    }
    this.key = key;
    this.seenChange = changedAt();
    this.pacer?.reset();
    this.refresh(cx);
  }

  // What the status bar shows of a repo: when it is the same twice, the poll can back off.
  /** @param {Repo | null} repo */
  static signatureOf(repo) {
    return repo ? JSON.stringify([repo.top, repo.branch, repo.upstream, repo.ahead, repo.behind, repo.staged, repo.unstaged, repo.untracked, repo.conflicts, repo.stash]) : "";
  }

  /** @param {HostContext} cx */
  refresh(cx) {
    void this.refreshWeb();
    const context = ctx();
    if (!context.cwd) {
      this.repo = null;
      return;
    }
    if (this.busy) {
      this.again = true;
      return;
    }
    this.busy = true;
    const startedAt = Date.now();
    const before = HerdrVscodeStatus.signatureOf(this.repo);
    cx.spawn(async (/** @type {HostContext} */ cx) => {
      try {
        await this.loadRepo(context);
        this.watchRepo(this.repo, cx);
      } catch {
        this.repo = null;
      } finally {
        this.busy = false;
        this.pacer?.note({ changed: HerdrVscodeStatus.signatureOf(this.repo) !== before, tookMs: Date.now() - startedAt });
        if (this.again) {
          this.again = false;
          this.refresh(cx);
        }
        cx.notify();
      }
    });
  }

  async refreshWeb() {
    const webRoot = `${home()}/${HerdrVscodeStatus.WEB_ROOT}`;
    const [http, deployed, master] = await Promise.all([
      herdr.exec("curl", ["-s", "-o", "/dev/null", "-w", "%{http_code}", HerdrVscodeStatus.WEB_STATUS_URL]).catch((/** @type {unknown} */ _error) => /** @type {null} */ (null)),
      herdr.exec("git", ["-C", webRoot, "rev-parse", "HEAD"]).catch((/** @type {unknown} */ _error) => /** @type {null} */ (null)),
      herdr.exec("git", ["-C", webRoot, "rev-parse", "master"]).catch((/** @type {unknown} */ _error) => /** @type {null} */ (null)),
    ]);
    this.webItem = webServerItem({ up: http?.code === 0 && /^[23]\d\d$/u.test(http.stdout.trim()), deployedSha: deployed?.stdout.trim(), masterSha: master?.stdout.trim() });
  }

  // The status bar is always shown, so it owns the one <gitdir> watch, for the repo it shows.
  /** @param {Repo | null} repo @param {HostContext} cx */
  watchRepo(repo, cx) {
    /** @type {string | null} */
    const target = repo?.top ? `${repo.on ?? ""}|${repo.top}` : null;
    if (target === this.watchedTarget) {
      return;
    }
    this.stopWatch?.();
    /** @type {string | null} */
    this.watchedTarget = target;
    this.stopWatch = repo?.top ? watchGitDir(repo.top, cx, { on: repo.on ?? null }) : null;
  }

  /** @param {{ cwd?: string, on?: string | null, [key: string]: unknown }} context */
  async loadRepo(context) {
    const key = contextKey(context);
    const top = await repoTop(this.tops, context.cwd, context.on);
    if (!top) {
      if (contextKey(ctx()) === key) {
        this.repo = /** @type {Repo} */ ({ top: null, cwd: context.cwd, on: context.on });
      }
      return;
    }
    const [status, stash] = await Promise.all([
      gitStatus(top, HerdrVscodeStatus.STATUS_ARGS, { on: context.on }),
      git(HerdrVscodeStatus.STASH_ARGS, { cwd: top, on: context.on }).catch((/** @type {unknown} */ _error) => /** @type {null} */ (null)),
    ]);
    if (contextKey(ctx()) !== key || status.code !== 0) {
      return;
    }
    const stashCount = stash?.code === 0 ? Number(stash.stdout.trim()) || 0 : 0;
    this.repo = /** @type {Repo} */ ({ .../** @type {any} */ (parseStatus(status.stdout)), stash: stashCount, top, cwd: context.cwd, on: context.on });
  }

  openGitMenu() {
    const repo = this.repo;
    const rows = 1 + (repo.ahead ? 1 : 0) + (repo.behind ? 1 : 0);
    openOverlay({
      mod: HerdrVscodeStatus.MOD, kind: "popup", width: HerdrVscodeStatus.MENU_WIDTH,
      height: rows * HerdrVscodeStatus.MENU_ROW_HEIGHT + HerdrVscodeStatus.MENU_PADDING, props: { menu: { g: repo } },
    });
  }

  /** @param {Repo} repo @param {"fetch" | "pull" | "push"} verb */
  ask(repo, verb) {
    const upstream = repo.upstream ?? HerdrVscodeStatus.NO_UPSTREAM;
    const name = baseName(repo.top);
    const specs = {
      fetch: { title: `Fetch ${name}?`, detail: "Downloads new commits from the remote. Nothing local changes.", label: "Fetch", args: ["fetch", "--prune"], doing: "Fetching", done: `Fetched ${name}` },
      pull: { title: `Pull ${HerdrVscodeStatus.plural(repo.behind, "commit")} into ${repo.branch}?`, detail: `From ${upstream}.`, label: "Pull", args: ["pull"], doing: "Pulling", done: `Pulled ${name}` },
      push: { title: `Push ${HerdrVscodeStatus.plural(repo.ahead, "commit")} from ${repo.branch}?`, detail: `To ${upstream}. Other people will see these commits.`, label: "Push", args: ["push"], doing: "Pushing", done: `Pushed ${name}`, danger: true },
    };
    const spec = specs[verb];
    runAction({ cmd: "git", args: spec.args, cwd: repo.top, on: repo.on, doing: spec.doing, done: spec.done, root: repo.top });
  }

  // Prefers the sidebar view; falls back to the right panel stack.
  /** @param {string} sidebarChild @param {string} panelChild @param {string} missingTitle */
  revealPanel(sidebarChild, panelChild, missingTitle) {
    const root = /** @type {any} */ (layout());
    if (findNode(root, "sidebar-views") && findNode(root, sidebarChild)) {
      run("layout.select", { stack: "sidebar-views", child: sidebarChild });
      return run("layout.show", { id: "sidebar" });
    }
    if (!findNode(root, panelChild)) {
      return toast("herdr-vscode-status", { title: missingTitle });
    }
    run("layout.select", { stack: "panel-body", child: panelChild });
    run("layout.show", { id: "panel" });
  }

  showChanges() {
    this.revealPanel("scm", "changes", "No Changes panel in this layout");
  }

  showCi() {
    this.revealPanel("ci", "ci", "No CI panel in this layout");
  }

  /** @param {Theme} t @param {string} id @param {{ icon?: string, color?: string, tip?: string, onClick?: (cx: HostContext) => void }} options @param {...unknown} kids */
  chip(t, id, options, ...kids) {
    const { icon, color, tip, onClick } = options;
    const vs = this.style === "vscode";
    return h_flex().id(id).h(20).px(6).gap(5).flex_none().items_center().rounded(5).text_size(vs ? 12 : 11.5).text_color(color ?? t.muted)
      .when(Boolean(tip), (el) => el.tooltip(tip))
      .when(Boolean(onClick), (el) => el.cursor_pointer().hover((s) => s.bg(t.hover))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => { onClick(cx); cx.notify(); }))
      .when(Boolean(icon), (el) => el.child(Icon(icon, vs ? 14 : 11).text_color(color ?? t.dim)))
      .children(/** @type {any} */ (kids.filter((kid) => kid !== null && kid !== undefined && kid !== "")));
  }

  renderMenu() {
    const t = /** @type {Theme} */ (theme());
    const { g: repo } = this.menu;
    /** @param {string} id @param {string} label @param {string} sub @param {"fetch" | "pull" | "push"} verb */
    const item = (id, label, sub, verb) =>
      v_flex().id(id).px(10).py(6).gap(1).rounded(6).cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click(() => { closeOverlay(props()?.overlay); this.ask(repo, verb); })
        .child(div().text_size(12.5).text_color(t.foreground).child(label))
        .child(div().text_size(11).text_color(t.dim).child(sub));
    const upstream = repo.upstream ?? HerdrVscodeStatus.NO_UPSTREAM;
    return v_flex().id("herdr-vscode-status-menu").size_full().p(6).bg(t.popover ?? t.surface)
      .when(Boolean(repo.ahead), (el) => el.child(item("push", `Push ${HerdrVscodeStatus.plural(repo.ahead, "commit")}`, `to ${upstream}`, "push")))
      .when(Boolean(repo.behind), (el) => el.child(item("pull", `Pull ${HerdrVscodeStatus.plural(repo.behind, "commit")}`, `from ${upstream}`, "pull")))
      .child(item("fetch", "Fetch…", "update ↑ ↓ from the remote", "fetch"));
  }

  // Notification center (NT-02): the toasts herdr-vscode posted, Clear All, Do Not Disturb (NT-03).
  renderNotes() {
    const t = /** @type {Theme} */ (theme());
    const state = noteState(shared(NOTIFY_KEY));
    const color = (/** @type {string|undefined} */ level) => (level === "error" ? t.ansi1 : level === "warning" ? t.ansi3 : level === "success" ? t.ansi2 : t.accent);
    const head = (/** @type {string} */ id, /** @type {string} */ label, /** @type {() => void} */ onClick) => div().id(id).px(6).py(2).rounded(4).cursor_pointer().text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => { onClick(); cx.notify(); }).child(label);
    return v_flex().id("herdr-vscode-status-notes").size_full().bg(t.popover ?? t.surface).text_size(12)
      .child(h_flex().px(10).py(6).gap(4).items_center().border_b(1).border_color(t.border)
        .child(div().flex_1().text_color(t.foreground).font_semibold().child(state.dnd ? "NOTIFICATIONS · DO NOT DISTURB" : "NOTIFICATIONS"))
        .child(head("notes-dnd", state.dnd ? "Turn Off Do Not Disturb" : "Do Not Disturb", () => setShared(NOTIFY_KEY, toggleDnd(shared(NOTIFY_KEY)))))
        .child(head("notes-clear", "Clear All", () => setShared(NOTIFY_KEY, clearNotes(shared(NOTIFY_KEY))))))
      .child(v_flex().id("notes-list").flex_1().min_h(0).overflow_y_scroll().p(6).gap(2)
        .when(!state.list.length, (el) => el.child(div().p(10).text_color(t.dim).child("No new notifications")))
        .children(state.list.map((note, index) => v_flex().id(`note-${index}`).px(8).py(5).gap(1).rounded(5).hover((s) => s.bg(t.hover))
          .child(h_flex().gap(6).items_center()
            .child(div().size(7).flex_none().rounded(4).bg(color(note.level)))
            .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(note.title))
            .child(div().flex_none().text_size(10.5).text_color(t.dim).child(new Date(note.at).toLocaleTimeString())))
          .when(Boolean(note.body), (el) => el.child(div().pl(13).text_size(11).text_color(t.dim).child(String(note.body).slice(0, HerdrVscodeStatus.NOTE_BODY_MAX)))))));
  }

  /** @param {any} context */
  folderName(context) {
    if (this.repo?.top) {
      return baseName(this.repo.top);
    }
    if (!context.cwd) {
      return null;
    }
    return context.cwd === home() ? "~" : baseName(context.cwd);
  }

  /** @param {Theme} t @param {{ source?: string, root?: { name?: string } | null, on?: string | null, cwd?: string | null }} context @param {string | null} folder */
  locationChip(t, context, folder) {
    const viaWorkspace = context.source === "active" || context.source === "picked";
    if (viaWorkspace) {
      const tip = `Showing the repo picked in Workspace (${context.root?.name ?? folder}). Focus a terminal inside a repo to follow it instead.`;
      return this.chip(t, "st-ws", { icon: "layers", color: t.accent, tip }, div().max_w(200).truncate().child(folder ?? ""));
    }
    if (!folder) {
      return null;
    }
    return this.chip(t, "st-folder", { icon: "folder", color: t.muted, tip: this.repo?.top ?? context.cwd ?? "" }, div().max_w(200).truncate().child(folder));
  }

  /** @param {Theme} t @param {boolean} wide */
  branchChip(t, wide) {
    const repo = this.repo;
    if (!repo?.branch && !repo?.detached) {
      return null;
    }
    const copyBranch = (/** @type {any} */ cx) => {
      cx.write_to_clipboard(repo.branch ?? "HEAD");
      toast("herdr-vscode-status", /** @type {any} */ ({ title: "Copied", body: repo.branch ?? "HEAD", timeout: HerdrVscodeStatus.COPY_TOAST_MS }));
    };
    return this.chip(t, "st-branch", { icon: "branch", color: t.foreground, tip: `${repo.upstream ? `Tracks ${repo.upstream} · ` : ""}Click to copy`, onClick: copyBranch },
      div().max_w(wide ? 260 : 150).truncate().child(repo.detached ? "detached" : repo.branch));
  }

  /** @param {Theme} t */
  syncChip(t) {
    const repo = this.repo;
    if (!repo?.top) {
      return null;
    }
    const { ahead, behind } = repo;
    let icon = "refresh";
    let color = t.dim;
    if (ahead) {
      icon = "arrow-up";
      color = t.ansi6;
    } else if (behind) {
      icon = "arrow-down";
      color = t.ansi4;
    }
    const tip = repo.upstream ? `↑${ahead} to push · ↓${behind} to pull · click for fetch / pull / push` : "No upstream · click to fetch";
    const label = ahead || behind ? `${ahead ? `↑${ahead}` : ""}${ahead && behind ? " " : ""}${behind ? `↓${behind}` : ""}` : "";
    return this.chip(t, "st-sync", { icon, color, tip, onClick: () => this.openGitMenu() }, label);
  }

  /** @param {Theme} t @param {{ source?: string, root?: { name?: string } | null, on?: string | null, cwd?: string | null }} context @param {boolean} vs @param {boolean} wide @param {boolean} mid */
  leftChips(t, context, vs, wide, mid) {
    const repo = this.repo;
    return [
      vs ? this.chip(t, "st-remote", { icon: "remote", color: t.muted, tip: context.on ? `On ${context.on}` : "This machine" }, context.on ?? null) : null,
      this.locationChip(t, context, this.folderName(context)),
      this.branchChip(t, wide),
      this.syncChip(t),
      repo?.changed ? this.chip(t, "st-changed", { icon: "pencil", color: t.ansi3, tip: `${repo.changed} changed (${repo.untracked} new) · open Changes`, onClick: () => this.showChanges() }, String(repo.changed)) : null,
      repo?.staged && mid ? this.chip(t, "st-staged", { icon: "plus", color: t.ansi2, tip: `${repo.staged} staged` }, String(repo.staged)) : null,
      repo?.conflicts ? this.chip(t, "st-conflicts", { icon: "alert", color: t.ansi1, tip: `${repo.conflicts} with conflicts · open Changes`, onClick: () => this.showChanges() }, String(repo.conflicts)) : null,
      repo?.stash && mid ? this.chip(t, "st-stash", { icon: "archive", color: t.dim, tip: HerdrVscodeStatus.plural(repo.stash, "stash", "es") }, String(repo.stash)) : null,
      repo && repo.top && !repo.changed && mid ? div().text_size(11).text_color(t.dim).child("clean") : null,
    ].filter(Boolean);
  }

  // The VS Code style adds problems and ports on the left, the repo's pipeline and the workspace on the right.
  /** @param {Theme} t @param {boolean} mid @param {unknown[]} left @param {unknown[]} right */
  addVscodeChips(t, mid, left, right) {
    const problems = countProblems(workspaceProblems(workspace()?.roots ?? [], shared("herdr-vscode.git") ?? {}, shared("herdr-vscode.ci.summary") ?? {}), mergeLspChecks(/** @type {any} */ (shared("herdr-vscode.checks") ?? {}), /** @type {any} */ (shared("herdr-vscode.lsp.diagnostics") ?? {})));
    /** @param {string} view */
    const openPanel = (view) => {
      const [panelView, outputChannel] = String(view).split(":", 2);
      setShared("herdr-vscode.panel", { .../** @type {any} */ (shared("herdr-vscode.panel")), view: panelView, ...(outputChannel ? { outputChannel } : {}) });
      run("layout.show", { id: "bottom" });
    };
    left.push(this.chip(t, "st-problems", { color: problems.errors ? t.ansi1 : t.muted, tip: `${problems.errors} errors, ${problems.warnings} warnings · open Problems`, onClick: () => openPanel("problems") },
      div().child(`✕ ${problems.errors}`), div().text_color(problems.warnings ? t.ansi3 : t.muted).child(`⚠ ${problems.warnings}`)));
    const web = this.webItem ?? webServerItem({ up: false });
    left.push(this.chip(t, "st-web", {
      color: web.tone === "success" ? t.ansi2 : web.tone === "warning" ? t.ansi3 : t.muted,
      tip: web.tip,
      onClick: () => openPanel("output:web"),
    }, web.label));
    const ports = /** @type {any} */ (shared("herdr-vscode.ports"));
    if (ports && mid) {
      left.push(this.chip(t, "st-ports", { icon: "plug", color: t.muted, tip: `${HerdrVscodeStatus.plural(ports, "listening port")} · open Ports`, onClick: () => openPanel("ports") }, String(ports)));
    }
    right.push(...this.editorChips(t));
    const prepared = [blockedOwnerRegistration("debug", herdr, featureEnabled), blockedOwnerRegistration("editorIntegrations", herdr, featureEnabled), blockedOwnerRegistration("notebooks", herdr, featureEnabled)]
      .flatMap((registration) => registration?.statusItems ?? []);
    right.push(...prepared.map((item) => this.chip(t, `st-${item.id}`, { color: t.muted, tip: item.title }, item.title)));
    const ci = this.repo?.top ? /** @type {any} */ (shared("herdr-vscode.ci.summary"))?.[this.repo.top] : null;
    if (ci) {
      // S-G13: the runs of HEAD win over the branch's newest run when CI built this commit.
      const head = ci.head ?? null;
      const kind = head?.kind ?? ci.kind;
      const look = stateLook(kind, t);
      const word = HerdrVscodeStatus.CI_WORDS[/** @type {keyof typeof HerdrVscodeStatus.CI_WORDS} */ (kind)] ?? kind;
      const tip = head
        ? `CI for HEAD ${String(head.sha).slice(0, HerdrVscodeStatus.SHORT_SHA)}: ${head.label} (${HerdrVscodeStatus.plural(head.count, "run")}) · open CI / CD`
        : `CI: ${ci.label ?? word}${ci.number ? ` #${ci.number}` : ""} · open CI / CD`;
      right.push(this.chip(t, "st-ci", { icon: "ci", color: look.color, tip, onClick: () => this.showCi() },
        div().child(`${look.glyph} ${word}`)));
    }
    const ws = workspace();
    if (ws?.name && mid) {
      right.push(this.chip(t, "st-wsname", { icon: "layers", color: t.muted, tip: ws.file ?? ws.name }, ws.name));
    }
    const tasks = runningTasks(shared(PROGRESS_KEY), Date.now());
    if (tasks.length) {
      right.push(this.chip(t, "st-progress", { icon: "spinner", color: t.muted, tip: tasks.map((task) => task.label).join("\n") }, div().child(progressText(tasks))));
    }
    const notes = noteState(shared(NOTIFY_KEY));
    right.push(this.chip(t, "st-notes", {
      icon: "bell", color: notes.unread ? t.foreground : t.muted,
      tip: `${notes.dnd ? "Do Not Disturb is on · " : ""}${notes.unread ? HerdrVscodeStatus.plural(notes.unread, "new notification") : "No new notifications"} · click to show`,
      onClick: () => openOverlay({ mod: HerdrVscodeStatus.MOD, kind: "popup", width: HerdrVscodeStatus.NOTES_WIDTH, height: HerdrVscodeStatus.NOTES_HEIGHT, props: { notes: true } }),
    }, div().child(notes.dnd ? "DND" : notes.unread ? String(notes.unread) : "")));
    const eolFile = HerdrVscodeStatus.activeFile();
    const eol = eolFile ? /** @type {Record<string, string>} */ (shared(HerdrVscodeStatus.EOL_KEY) ?? {})[eolFile] : null;
    if (eol) {
      right.push(this.chip(t, "st-eol", {
        color: t.muted, tip: `End of Line Sequence: ${eol} · click to change to ${eol === "LF" ? "CRLF" : "LF"}`,
        onClick: () => {
          setShared(HerdrVscodeStatus.EOL_TARGET_KEY, eolFile);
          run("herdr-vscode-files.eol");
        },
      }, eol));
    }
    const autoSaveOn = autoSaveMode(getSetting("files", "autoSave", AUTOSAVE_DEFAULT)) !== AUTOSAVE_OFF;
    right.push(this.chip(t, "st-autosave", {
      icon: "check", color: autoSaveOn ? t.muted : t.dim, tip: autoSaveOn ? "Auto Save after a 1 s pause · click to turn off" : "Auto Save is off (⌘S saves) · click to turn on",
      onClick: () => setSetting("files", "autoSave", autoSaveOn ? AUTOSAVE_OFF : AUTOSAVE_AFTER_DELAY),
    }, div().child(autoSaveOn ? "Auto Save" : "Auto Save: off")));
  }

  // The file shown in the active editor tab (a herdr-vscode-files preview), as an absolute path.
  /** @returns {string|null} */
  static activeFile() {
    const space = (spaces() ?? []).find((s) => s.active);
    const tab = space?.tabs?.find((/** @type {any} */ t) => t.active);
    const value = tab ? describeTab(tab, space.id)?.value : null;
    const rel = value?.rel ?? value?.path;
    return value?.root && rel && !value.on ? `${value.root}/${rel}` : null;
  }

  render() {
    if (this.confirmSpec) {
      return ConfirmView(this);
    }
    if (this.menu) {
      return this.renderMenu();
    }
    if (/** @type {any} */ (this).pick) {
      return /** @type {any} */ (this).renderPick();
    }
    if (this.notes) {
      return this.renderNotes();
    }
    const vs = this.style === "vscode";
    const t = /** @type {Theme} */ (theme());
    const context = ctx();
    const wide = this.width >= HerdrVscodeStatus.WIDE_WIDTH;
    const mid = this.width >= HerdrVscodeStatus.MID_WIDTH;
    const left = this.leftChips(t, context, vs, wide, mid);
    const right = /** @type {any[]} */ ([]);
    if (vs) {
      this.addVscodeChips(t, mid, left, right);
    }
    return viewRoot(HerdrVscodeStatus.MOD, "Status bar", "region", h_flex).size_full().px(vs ? 6 : 10).gap(vs ? 2 : 4).items_center().overflow_hidden().bg(vs ? t.canvas ?? t.chrome : t.chrome).when(!vs, (el) => el.border_t(1).border_color(t.border))
      .text_size(TEXT.small).text_color(t.muted)
      .on_size_change((size, cx) => {
        if (Math.abs(size.width - this.width) > HerdrVscodeStatus.RESIZE_THRESHOLD) {
          this.width = size.width;
          cx.notify();
        }
      })
      .children(left)
      .child(div().flex_1().min_w(8))
      .children(right);
  }
}

Object.assign(HerdrVscodeStatus.prototype, confirmMethods, pickerMethods);
export default HerdrVscodeStatus;
