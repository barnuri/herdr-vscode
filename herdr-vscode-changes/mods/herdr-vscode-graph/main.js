import { View, div } from "gpui-kit";
import { v_flex, h_flex, v_virtual_list, Scrollbar, Input, InputState } from "gpui-base";
import { theme, props, checking, openOverlay, closeOverlay, hc, run } from "herdr";
import { git, changedAt, baseName, ctx, contextKey, repoTop } from "./ws.js";
import { RepoButton, RepoMenu } from "./repo-picker.js";
import { parseGraphLog, refLabels, GRAPH_FORMAT } from "./graph-core.js";
import { timeAgo } from "./git-core.js";
import { graphSelection, graphSnapshot } from "./vm-graph.js";
import { TEXT, Icon, IconButton, FileIcon, Message, markColor, codeFont, Button, ConfirmView, viewRoot } from "./ui.js";
import { askConfirm, confirmMethods } from "./actions.js";
import { badBranchName } from "./scm-core.js";
import { viewerValue, showInViewer } from "./tabs.js";
import { loadIcons } from "./icons.js";
import { logError } from "./log.js";
import { featureEnabled, getSetting, setSetting, whenSettings } from "./settings.js";
import { filterGraphCommits } from "./gitops-c3-core.js";
import { rebaseControlArgs, rebaseTodoArgs, shellWord, worktreePathFor } from "./gitops-graph-core.js";
import { partialRebase } from "./blocked-features.js";
import { partialFeatureWiring } from "./partial-feature-core.js";

/** @typedef {{foreground?: string, accent?: string, ansi1?: string, ansi2?: string, ansi3?: string, ansi4?: string, ansi5?: string, ansi6?: string, selected?: string, muted?: string, dim?: string, background?: string, input?: string, border?: string, chrome?: string, hover?: string, raised?: string}} Theme */
/** @typedef {{root: string, on?: string|null}} GraphRepo */
/** @typedef {{hash: string, subject: string, author: string, at: number, parents: string[], refs: string[]}} GraphCommit */

/** @typedef {{hash: string, subject: string, author: string, at: number, parents: string[], refs: string[]}} GraphCommitFull */
/** @typedef {{commit: GraphCommitFull, files?: {status: string, path: string}[]|null, body?: {msg: string, author: string, date: string}|null}} GraphSelection */

class HerdrVscodeGraph extends View {
  static { Object.assign(this.prototype, confirmMethods); }
  /** @type {Record<string, unknown>|undefined} */
  icons;
  /** @type {GraphSelection|null} */
  selected;
  /** @type {GraphCommitFull[]|undefined} */
  commits;
  /** @type {{col: number, top: number[], bottom: number[], span: number[], joined: number[], forks: number[]}[]|undefined} */
  rows;
  /** @type {number|undefined} */
  width;
  /** @type {string|null|undefined} */
  ctxKey;
  /** @type {string|null|undefined} */
  key;


  static MOD = "herdr-vscode-graph";
  static ROW = 26;
  static LANE = 14;
  static COUNT = 600;
  static MAX_LANES = 16;
  static FOLLOW_MS = 500;
  static MAX_ROW_LABELS = 4;
  static DOT_SIZE = 10;
  static LINE_WIDTH = 2;
  static SHORT_SHA = 8;
  static DETAIL_SHA = 10;
  static MS_PER_SECOND = 1000;
  static TRANSPARENT = "#00000000";
  // Before settings.json "all branches" lived in localStorage: still the default.
  static OLD_KEY_ALL = "all";

  /** @param {Theme} t @param {number} lane @returns {string|undefined} */
  static laneColor(t, lane) {
    const palette = [/** @type {any} */ (t.accent), /** @type {any} */ (t.ansi2), /** @type {any} */ (t.ansi5), /** @type {any} */ (t.ansi3), /** @type {any} */ (t.ansi6), /** @type {any} */ (t.ansi4), /** @type {any} */ (t.ansi1)];
    return palette[lane % palette.length];
  }

  /** @param {Theme} t @param {string} kind @returns {string|undefined} */
  static labelColor(t, kind) {
    return { head: /** @type {any} */ (t.accent), branch: /** @type {any} */ (t.ansi2), remote: /** @type {any} */ (t.ansi4), tag: /** @type {any} */ (t.ansi5) }[kind];
  }

  /** @param {string} kind @returns {string} */
  static labelIcon(kind) {
    if (kind === "tag") {
      return "check";
    }
    return kind === "remote" ? "external" : "branch";
  }

  /** @param {string} status @returns {string} */
  static fileMark(status) {
    return status === "A" || status === "D" ? status : "M";
  }

  /** @param {number} lane @returns {number} */
  static laneX(lane) {
    return lane * HerdrVscodeGraph.LANE + HerdrVscodeGraph.LANE / 2;
  }

  /** @param {Record<string, unknown>|null|undefined} given @param {any} cx */
  init(given, cx) {
    const initProps = props() ?? given ?? {};
    if (initProps.confirm) {
      this.confirmSpec = initProps.confirm;
      this.confirmOverlay = initProps.overlay ?? null;
      return;
    }
    if (initProps.graphAsk) {
      this.graphAsk = initProps.graphAsk;
      this.askInput = InputState.new({ placeholder: initProps.graphAsk.kind === "branch" ? "Branch name, e.g. feat/new-thing" : "Tag name, e.g. v1.2.3" });
      this.askInput.on("change", (_e, cx) => cx.notify());
      this.askInput.on("submit", (_e, cx) => this.askSubmit(cx));
      this.askInput.focus();
      return;
    }
    if (initProps.repoMenu) {
      this.repoMenu = initProps.repoMenu;
      loadIcons(this, cx);
      return;
    }
    this.space = initProps.space ?? null;
    this.tops = new Map();
    this.fixed = initProps.root ? { root: initProps.root, on: initProps.on ?? null } : null;
    this.all = getSetting("graph", "allBranches", localStorage.getItem(HerdrVscodeGraph.OLD_KEY_ALL) !== "0") !== false;
    this.queryInput = InputState.new({ placeholder: "Search commits" });
    this.queryInput.on("change", (_e, cx) => cx.notify());
    whenSettings(cx, () => {
      this.all = getSetting("graph", "allBranches", this.all) !== false;
    });
    loadIcons(this, cx);
    if (checking()) {
      return;
    }
    cx.timer.every(HerdrVscodeGraph.FOLLOW_MS, (/** @type {any} */ cx) => {
      if (featureEnabled("gitHistory")) {
        this.follow(cx);
      }
    });
  }

  // A tab opened for one repo (props.root) stays on it; otherwise the graph follows the repo
  // every herdr-vscode panel shows (switch it from the header), falling back to what it was opened with.
  /** @returns {GraphRepo|null|undefined} */
  target() {
    return this.fixed ?? this.auto ?? viewerValue(HerdrVscodeGraph.MOD, this.space);
  }

  /** @param {any} cx */
  followContext(/** @type {any} */ cx) {
    const context = ctx();
    const key = contextKey(context);
    if (key === this.ctxKey) {
      return;
    }
    this.ctxKey = key;
    cx.spawn(async (/** @type {any} */ cx) => {
      const top = context.cwd ? await repoTop(this.tops, context.cwd, context.on) : null;
      if (this.ctxKey !== key || !top) {
        return;
      }
      this.auto = { root: top, on: context.on ?? null };
      this.selected = null;
      this.follow(cx);
    });
  }

  /** @param {any} cx */
  follow(cx) {
    if (!this.fixed) {
      this.followContext(cx);
    }
    const repo = this.target();
    const key = repo ? `${repo.on ?? ""}|${repo.root}|${this.all}` : null;
    if (key && (key !== this.key || changedAt() !== this.seenChange)) {
      this.key = key;
      this.seenChange = changedAt();
      this.load(repo, cx);
    }
  }

  /** @param {GraphRepo} repo @param {any} cx */
  load(/** @type {GraphRepo} */ repo, /** @type {any} */ cx) {
    if (this.loading) {
      return;
    }
    this.loading = true;
    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        const scope = this.all ? ["--all"] : [];
        const result = await git(["log", ...scope, "--date-order", "-n", String(HerdrVscodeGraph.COUNT), GRAPH_FORMAT], { cwd: repo.root, on: repo.on });
        if (result.code !== 0) {
          throw new Error(result.stderr.trim() || "git log failed");
        }
        const snapshot = graphSnapshot(parseGraphLog(result.stdout));
        this.repo = repo;
        this.commits = snapshot.commits;
        this.rows = snapshot.rows;
        this.width = Math.min(snapshot.width, HerdrVscodeGraph.MAX_LANES);
        this.error = null;
      } catch (/** @type {unknown} */ error) {
        logError("herdr-vscode-graph", "graph load failed", String((/** @type {{message?: string}} */ (error))?.message ?? error));
        this.error = String((/** @type {{message?: string}} */ (error))?.message ?? error);
      } finally {
        this.loading = false;
        cx.notify();
      }
    });
  }

  /** @param {string} hash @param {any} cx */
  select(/** @type {string} */ hash, /** @type {any} */ cx) {
    const commit = this.commits.find((candidate) => candidate.hash === hash);
    if (!commit) {
      return;
    }
    this.selected = { commit, files: null, body: null };
    cx.notify();
    const repo = this.repo;
    cx.spawn(async (/** @type {any} */ cx) => {
      const [files, body] = await Promise.all([
        git(["show", "--format=", "--name-status", "-z", "--no-renames", "-m", "--first-parent", hash], { cwd: repo.root, on: repo.on }),
        git(["show", "-s", "--format=%B%x00%an <%ae>%x00%ci", hash], { cwd: repo.root, on: repo.on }),
      ]);
      if (this.selected?.commit.hash !== hash) {
        return;
      }
      const selection = graphSelection(commit, files.stdout, body.stdout);
      this.selected.files = selection.files;
      this.selected.body = { msg: selection.body.message, author: selection.body.author, date: selection.body.date };
      cx.notify();
    });
  }

  // One row's lanes: vertical halves above/below the middle, the joint, and the dot.
  /** @param {Theme} t @param {{top: number[], bottom: number[], span: number[], col: number, forks: unknown[]}} row @returns {any} */
  lanes(t, row) {
    const mid = HerdrVscodeGraph.ROW / 2;
    const half = HerdrVscodeGraph.LINE_WIDTH / 2;
    const el = div().relative().w(this.width * HerdrVscodeGraph.LANE).h(HerdrVscodeGraph.ROW).flex_none();
  const segment = (/** @type {number} */ lane, /** @type {number} */ top) => div().absolute().left(HerdrVscodeGraph.laneX(lane) - half).top(top).w(HerdrVscodeGraph.LINE_WIDTH).h(mid).bg(/** @type {any} */ (HerdrVscodeGraph.laneColor(t, lane)));
    for (const lane of row.top.filter((index) => index < this.width)) {
      el.child(segment(lane, 0));
    }
    for (const lane of row.bottom.filter((index) => index < this.width)) {
      el.child(segment(lane, mid));
    }
    const [from, to] = row.span;
    if (to > from) {
      el.child(div().absolute().left(HerdrVscodeGraph.laneX(from)).top(mid - half).w((Math.min(to, this.width - 1) - from) * HerdrVscodeGraph.LANE).h(HerdrVscodeGraph.LINE_WIDTH).bg(/** @type {any} */ (HerdrVscodeGraph.laneColor(t, to))));
    }
    if (row.col < this.width) {
      el.child(this.commitDot(t, row, mid));
    }
    return el;
  }

  /** @param {Theme} t @param {{col: number, forks: unknown[]}} row @param {number} mid @returns {any} */
  commitDot(t, row, mid) {
    const radius = HerdrVscodeGraph.DOT_SIZE / 2;
    const merge = row.forks.length > 0;
    const color = HerdrVscodeGraph.laneColor(t, row.col);
    return div().absolute().left(HerdrVscodeGraph.laneX(row.col) - radius).top(mid - radius).size(HerdrVscodeGraph.DOT_SIZE).rounded(radius)
      .bg(merge ? /** @type {any} */ (t.background) : /** @type {any} */ (color)).border_2().border_color(/** @type {any} */ (color));
  }

  /** @param {Theme} t @param {{kind: string, name: string}} ref @returns {any} */
  label(t, ref) {
    const color = HerdrVscodeGraph.labelColor(t, ref.kind);
    return h_flex().flex_none().h(17).px(5).gap(3).items_center().rounded(4).border_1().border_color(/** @type {any} */ (color)).text_size(TEXT.tiny).text_color(/** @type {any} */ (color))
      .child(Icon(HerdrVscodeGraph.labelIcon(ref.kind), 9)).child(div().max_w(150).truncate().child(ref.name));
  }

  /** @param {Theme} t @param {number} i @returns {any} */
  row(t, i) {
    const commit = this.commits[i];
    const selected = this.selected?.commit.hash === commit.hash;
    return h_flex().id(commit.hash).h(HerdrVscodeGraph.ROW).w_full().pr(10).gap(8).items_center().bg(selected ? /** @type {any} */ (t.selected) : HerdrVscodeGraph.TRANSPARENT).text_size(TEXT.small)
      .child(div().pl(6).child(this.lanes(t, this.rows[i])))
      .children(refLabels(commit.refs).slice(0, HerdrVscodeGraph.MAX_ROW_LABELS).map((ref) => this.label(t, ref)))
      .child(div().flex_1().min_w(0).truncate().text_color(commit.parents.length > 1 ? /** @type {any} */ (t.muted) : /** @type {any} */ (t.foreground)).child(commit.subject))
      .child(div().flex_none().w(120).truncate().text_size(TEXT.caption).text_color(/** @type {any} */ (t.dim)).child(commit.author))
      .child(div().flex_none().w(40).text_right().text_size(TEXT.caption).text_color(/** @type {any} */ (t.dim)).child(timeAgo(commit.at * HerdrVscodeGraph.MS_PER_SECOND)))
      .child(div().flex_none().w(64).font_family(codeFont()).text_size(TEXT.caption).text_color(/** @type {any} */ (t.dim)).child(commit.hash.slice(0, HerdrVscodeGraph.SHORT_SHA)));
  }

  /** @param {Theme} t @param {GraphCommit} commit @param {{status: string, path: string}} file @returns {any} */
  fileRow(t, commit, file) {
    const color = markColor(HerdrVscodeGraph.fileMark(file.status), t);
    const slash = file.path.lastIndexOf("/");
    const name = file.path.slice(slash + 1);
    const value = { root: this.repo.root, on: this.repo.on ?? null, path: file.path, scope: "commit", sha: commit.hash, subject: commit.subject };
    return h_flex().id(`gf-${file.path}`).h(24).flex_none().px(4).gap(6).items_center().rounded(5).cursor_pointer().hover((style) => style.bg(/** @type {any} */ (t.hover))).text_size(TEXT.small)
      .on_click(() => showInViewer("herdr-vscode-changes", value, name))
      .child(FileIcon(this.icons, file.path, { size: 13 }))
      .child(div().flex_none().max_w(170).truncate().text_color(color).child(name))
      .child(div().flex_1().min_w(0).truncate().text_size(TEXT.caption).text_color(/** @type {any} */ (t.dim)).child(slash > 0 ? file.path.slice(0, slash) : ""))
      .child(div().w(10).text_size(TEXT.caption).text_color(color).child(file.status));
  }

  compareCommit(commit) {
    if (!featureEnabled("graphTools")) {
      return;
    }
    showInViewer("herdr-vscode-changes", { root: this.repo.root, on: this.repo.on ?? null, scope: "compare", left: commit.hash, right: "HEAD", subject: commit.subject }, `Compare ${commit.hash.slice(0, HerdrVscodeGraph.SHORT_SHA)}`);
  }

  async interactiveRebase(commit) {
    if (!featureEnabled("graphTools")) {
      return;
    }
    const prepared = partialFeatureWiring("GH-10", partialRebase());
    if (prepared.render && prepared.apply) {
      return prepared.apply({ repo: this.repo, commit });
    }
    if (!commit.parents.length) {
      this.error = "Interactive rebase needs a commit with a parent";
      return;
    }
    const result = await hc(["run", "--bg", "--json", "--keep", "--no-parent", "--outlive-parent", "--cwd", this.repo.root, ...(this.repo.on ? ["--on", this.repo.on] : [])]);
    if (result.code !== 0) {
      this.error = (result.stderr || result.stdout).trim() || "Could not start interactive rebase terminal";
      return;
    }
    let address = "";
    try {
      address = JSON.parse(result.stdout).address ?? "";
    } catch {
      this.error = "Could not read interactive rebase terminal";
      return;
    }
    const command = ["git", ...rebaseTodoArgs(commit.hash)].map(shellWord).join(" ");
    await hc(["send", address, command]);
    run("pane.focus", { terminal: address });
  }

  async launchRebaseControl(action) {
    if (!featureEnabled("graphTools") || !this.repo) {
      return;
    }
    const args = rebaseControlArgs(action);
    if (!args) {
      return;
    }
    const result = await hc(["run", "--bg", "--json", "--keep", "--no-parent", "--outlive-parent", "--cwd", this.repo.root, ...(this.repo.on ? ["--on", this.repo.on] : [])]);
    if (result.code !== 0) {
      this.error = (result.stderr || result.stdout).trim() || `Could not start rebase ${action} terminal`;
      return;
    }
    let address = "";
    try {
      address = JSON.parse(result.stdout).address ?? "";
    } catch {
      this.error = "Could not read rebase terminal";
      return;
    }
    const command = ["git", ...args].map(shellWord).join(" ");
    await hc(["send", address, command]);
    run("pane.focus", { terminal: address });
  }

  commitWorktree(commit) {
    if (!featureEnabled("graphTools")) {
      return;
    }
    const path = worktreePathFor(this.repo.root, commit.hash);
    askConfirm(HerdrVscodeGraph.MOD, /** @type {any} */ ({
      title: `Create worktree at ${commit.hash.slice(0, HerdrVscodeGraph.DETAIL_SHA)}?`,
      detail: `git worktree add --detach ${path} ${commit.hash}`,
      label: "Create Worktree",
      action: { cmd: "git", args: ["worktree", "add", "--detach", path, commit.hash], cwd: this.repo.root, on: this.repo.on ?? null, doing: "Creating worktree", done: `Worktree at ${path}`, root: this.repo.root },
    }));
  }

  /** @param {string} kind @param {GraphCommit} commit */
  action(kind, commit) {
    const title = `${kind} ${commit.hash.slice(0, HerdrVscodeGraph.DETAIL_SHA)}?`;
    const danger = kind !== "cherry-pick";
    const details = kind === "cherry-pick"
      ? "Apply this commit's change to the current branch. If Git finds a conflict, use Changes to continue or abort."
      : "Apply the inverse of this commit on the current branch. If Git finds a conflict, use Changes to continue or abort.";
    askConfirm(HerdrVscodeGraph.MOD, /** @type {any} */ ({
      title,
      detail: details,
      label: kind === "cherry-pick" ? "Cherry Pick…" : "Revert",
      danger,
      action: { cmd: "git", args: [kind, commit.hash], cwd: this.repo.root, on: this.repo.on ?? null, doing: kind === "cherry-pick" ? "Cherry-picking" : "Reverting", done: `${kind === "cherry-pick" ? "Cherry-picked" : "Reverted"} ${commit.hash.slice(0, HerdrVscodeGraph.SHORT_SHA)}`, root: this.repo.root },
    }));
  }

  /** @param {GraphCommit} commit @param {string} mode */
  reset(commit, mode) {
    askConfirm(HerdrVscodeGraph.MOD, /** @type {any} */ ({
      title: `Reset ${mode} to ${commit.hash.slice(0, HerdrVscodeGraph.DETAIL_SHA)}?`,
      detail: mode === "soft"
        ? "Moves the current branch to this commit. Keeps its files staged."
        : mode === "mixed"
          ? "Moves the current branch to this commit. Keeps file changes unstaged and discards the index state."
          : "Moves the current branch to this commit and permanently discards uncommitted tracked-file changes. This can't be undone.",
      label: `Reset ${mode}`,
      danger: true,
      action: { cmd: "git", args: ["reset", `--${mode}`, commit.hash], cwd: this.repo.root, on: this.repo.on ?? null, doing: `Resetting ${mode}`, done: `Reset ${mode} to ${commit.hash.slice(0, HerdrVscodeGraph.SHORT_SHA)}`, root: this.repo.root },
    }));
  }

  /** @param {string} kind @param {GraphCommit} commit */
  openAsk(kind, commit) {
    openOverlay({ mod: HerdrVscodeGraph.MOD, kind: "dialog", width: 420, height: 180, props: { graphAsk: { kind, hash: commit.hash, short: commit.hash.slice(0, HerdrVscodeGraph.SHORT_SHA), root: this.repo.root, on: this.repo.on ?? null } } });
  }

  /** @param {any} cx */
  askSubmit(cx) {
    const ask = this.graphAsk;
    const value = this.askInput.value().trim();
    if (!value || badBranchName(value)) {
      cx.notify();
      return;
    }
    const args = ask.kind === "branch" ? ["branch", value, ask.hash] : ["tag", value, ask.hash];
    closeOverlay(props()?.overlay);
    askConfirm(HerdrVscodeGraph.MOD, /** @type {any} */ ({
      title: `Create ${ask.kind} “${value}” from ${ask.short}?`,
      label: `Create ${ask.kind === "branch" ? "Branch" : "Tag"}`,
      action: { cmd: "git", args, cwd: ask.root, on: ask.on, doing: `Creating ${ask.kind}`, done: `Created ${ask.kind} ${value}`, root: ask.root },
    }));
  }

  renderGraphAsk() {
    const t = theme();
    const ask = this.graphAsk;
    const value = this.askInput.value().trim();
    const problem = badBranchName(value);
    const noun = ask.kind === "branch" ? "branch" : "tag";
    return v_flex().id("graph-ask").size_full().p(18).gap(10).bg(/** @type {any} */ (t.popover ?? t.chrome)).text_color(/** @type {any} */ (t.foreground))
      .child(h_flex().gap(8).items_center()
        .child(Icon(ask.kind === "branch" ? "branch" : "check", 15).text_color(/** @type {any} */ (t.accent)))
        .child(div().text_size(TEXT.title).font_semibold().child(`Create ${noun} from ${ask.short}`)))
      .child(h_flex().h(32).px(10).items_center().rounded(7).border_1().border_color(problem ? /** @type {any} */ (t.ansi1) : /** @type {any} */ (t.accent)).bg(/** @type {any} */ (t.input ?? t.background))
        .child(Input.new(this.askInput).flex_1().h(30).text_size(TEXT.body)))
      .when(Boolean(problem), (el) => el.child(div().text_size(TEXT.caption).text_color(/** @type {any} */ (t.ansi1)).child(problem)))
      .child(div().flex_1())
      .child(h_flex().gap(8).justify_end()
        .child(Button({ id: "ask-no", label: "Cancel", onClick: () => closeOverlay(props()?.overlay) }))
        .child(Button({ id: "ask-yes", label: `Create ${ask.kind === "branch" ? "Branch" : "Tag"}`, primary: true, disabled: !value || Boolean(problem), onClick: (cx) => this.askSubmit(cx) })));
  }

  /** @param {Theme} t @param {GraphCommit} commit @returns {any} */
  actionBar(t, commit) {
    /** @param {string} id @param {string} icon @param {string} label @param {() => void} click @param {boolean} [danger] */
    const action = (id, icon, label, click, danger = false) => h_flex().id(`ga-${id}`).h(24).px(7).gap(4).items_center().rounded(5).cursor_pointer()
      .text_size(TEXT.caption).text_color(/** @type {any} */ (danger ? t.ansi1 : t.muted)).hover((style) => style.bg(/** @type {any} */ (t.hover)).text_color(/** @type {any} */ (danger ? t.ansi1 : t.foreground)))
      .on_click(() => click()).child(Icon(icon, 11)).child(label);
    return v_flex().p(8).gap(5).border_b(1).border_color(/** @type {any} */ (t.border))
      .child(h_flex().gap(3).flex_wrap()
        .child(action("cherry", "copy", "Cherry Pick…", () => this.action("cherry-pick", commit)))
        .child(action("revert", "discard", "Revert", () => this.action("revert", commit), true))
        .child(action("branch", "branch", "Create Branch…", () => this.openAsk("branch", commit)))
        .child(action("tag", "check", "Create Tag…", () => this.openAsk("tag", commit))))
      .when(featureEnabled("graphTools"), (el) => el.child(h_flex().gap(3)
        .child(action("compare", "compare", "Compare with HEAD", () => this.compareCommit(commit)))
        .child(action("rebase", "pipeline", "Interactive Rebase…", () => this.interactiveRebase(commit)))
        .child(action("worktree", "folder", "Create Worktree…", () => this.commitWorktree(commit)))
        .child(action("rebase-todo", "file", "Edit Todo", () => this.launchRebaseControl("edit-todo")))
        .child(action("rebase-continue", "play", "Continue Rebase", () => this.launchRebaseControl("continue")))
        .child(action("rebase-abort", "discard", "Abort Rebase", () => this.launchRebaseControl("abort"), true))))
      .child(h_flex().gap(3).child(div().text_size(TEXT.caption).text_color(/** @type {any} */ (t.dim)).child("Reset:"))
        .child(action("soft", "arrow-left", "Soft", () => this.reset(commit, "soft"), true))
        .child(action("mixed", "arrow-left", "Mixed", () => this.reset(commit, "mixed"), true))
        .child(action("hard", "arrow-left", "Hard", () => this.reset(commit, "hard"), true)));
  }

  /** @param {Theme} t @param {GraphCommit} commit @returns {any} */
  detailsHeader(t, commit) {
    return h_flex().h(30).flex_none().px(10).gap(6).items_center().border_b(1).border_color(/** @type {any} */ (t.border))
      .child(Icon("git-commit", 13).text_color(/** @type {any} */ (t.accent)))
      .child(div().flex_1().font_family(codeFont()).text_size(TEXT.small).child(commit.hash.slice(0, HerdrVscodeGraph.DETAIL_SHA)))
      .child(IconButton({ id: "copy", icon: "copy", label: "Copy hash", size: 20, onClick: (cx) => cx.write_to_clipboard(commit.hash) }))
      .child(IconButton({
        id: "close", icon: "x", label: "Close", size: 20,
        onClick: (cx) => {
          this.selected = null;
          cx.notify();
        },
      }));
  }

  /** @param {Theme} t @returns {any} */
  details(t) {
    const selection = this.selected;
    const commit = selection.commit;
    const body = v_flex().id("details-body").flex_1().min_h(0).overflow_y_scrollbar().p(10).gap(8);
    body.child(div().text_size(TEXT.body).whitespace_normal().text_color(/** @type {any} */ (t.foreground)).child(selection.body?.msg ?? commit.subject));
    if (selection.body) {
      body.child(div().text_size(TEXT.caption).text_color(/** @type {any} */ (t.dim)).child(`${selection.body.author}\n${selection.body.date}`));
    }
    if (commit.refs.length) {
      body.child(h_flex().flex_wrap().gap(4).children(refLabels(commit.refs).map((ref) => this.label(t, ref))));
    }
    if (commit.parents.length > 1) {
      const parents = commit.parents.map((parent) => parent.slice(0, HerdrVscodeGraph.SHORT_SHA)).join(" + ");
      body.child(div().text_size(TEXT.caption).text_color(/** @type {any} */ (t.dim)).child(`Merge of ${parents} · files vs first parent`));
    }
    if (!selection.files) {
      body.child(Message("Loading files…"));
    } else {
      const count = selection.files.length;
      body.child(div().text_size(TEXT.caption).font_medium().text_color(/** @type {any} */ (t.muted)).child(`${count} FILE${count === 1 ? "" : "S"}`));
      body.children(selection.files.map((file) => this.fileRow(t, commit, file)));
    }
    return v_flex().id("details").w(340).flex_none().h_full().border_l(1).border_color(/** @type {any} */ (t.border)).bg(/** @type {any} */ (t.chrome))
      .child(this.detailsHeader(t, commit))
      .child(this.actionBar(t, commit))
      .child(body);
  }

  commitCountText() {
    if (!this.commits) {
      return "";
    }
    const shown = this.visibleCommitIndexes().length;
    return shown === this.commits.length ? `${shown} commits${shown >= HerdrVscodeGraph.COUNT ? " (latest)" : ""}` : `${shown} of ${this.commits.length} commits`;
  }

  visibleCommitIndexes() {
    return filterGraphCommits(this.commits ?? [], this.queryInput?.value() ?? "");
  }

  /** @param {any} cx */
  toggleAll(/** @type {any} */ cx) {
    this.all = !this.all;
    setSetting("graph", "allBranches", this.all);
    cx.notify();
  }

  /** @param {Theme} t @param {GraphRepo|null|undefined} repo @returns {any} */
  header(t, repo) {
    return h_flex().h(32).flex_none().px(10).gap(8).items_center().border_b(1).border_color(/** @type {any} */ (t.border)).text_size(TEXT.small)
      .child(Icon("pipeline", 14).text_color(/** @type {any} */ (t.accent)))
      .child(this.fixed ? div().font_medium().child(baseName(repo.root)) : RepoButton(this, HerdrVscodeGraph.MOD, repo?.root ?? null))
      .child(h_flex().h(24).w(170).px(7).items_center().rounded(5).border_1().border_color(/** @type {any} */ (t.border)).bg(/** @type {any} */ (t.input ?? t.background))
        .child(Icon("search", 11).text_color(/** @type {any} */ (t.dim))).child(Input.new(this.queryInput).flex_1().h(22).pl(5).text_size(TEXT.caption)))
      .child(div().flex_1().text_color(/** @type {any} */ (t.dim)).child(this.commitCountText()))
      .child(h_flex().id("scope").h(22).px(8).items_center().rounded(11).cursor_pointer().text_size(TEXT.caption)
        .text_color(/** @type {any} */ (t.accent)).hover((style) => style.bg(/** @type {any} */ (t.hover))).tooltip("Show every branch, or only the current one")
        .on_click((/** @type {any} */ _event, /** @type {any} */ cx) => this.toggleAll(cx))
        .child(this.all ? "all branches" : "current branch"))
      .child(IconButton({
        id: "refresh", icon: "refresh", label: "Refresh", spinning: Boolean(this.loading), size: 22,
        onClick: (cx) => {
          this.key = null;
          this.follow(cx);
        },
      }));
  }

  /** @param {Theme} t @returns {any} */
  commitList(t) {
    const indexes = this.visibleCommitIndexes();
    const listId = `graph-${this.key}-${this.queryInput?.value() ?? ""}`;
    const renderRange = (/** @type {{start: number, end: number}} */ range) => {
      const out = [];
      for (let visible = range.start; visible < range.end; visible++) {
        out.push(this.row(t, indexes[visible]));
      }
      return out;
    };
    if (!indexes.length) {
      return Message("No commits match the search.");
    }
    return div().id("g-list").flex_1().min_w(0).h_full().relative()
      .child(v_virtual_list(listId, indexes.length, HerdrVscodeGraph.ROW, (visible) => this.commits[indexes[visible]].hash, renderRange)
        .on_item_click((hash, cx) => this.select(hash, cx)).size_full())
      .child(Scrollbar.vertical(listId).viewport_from_layout().absolute().inset_0());
  }

  /** @returns {any} */
  render() {
    if (this.confirmSpec) {
      return ConfirmView(this);
    }
    if (this.graphAsk) {
      return this.renderGraphAsk();
    }
    if (this.repoMenu) {
      return RepoMenu(this);
    }
    const t = theme();
    const repo = this.target();
    const root = viewRoot(HerdrVscodeGraph.MOD, "Git History").size_full().min_w(0).min_h(0).overflow_hidden().bg(/** @type {any} */ (t.background)).text_color(/** @type {any} */ (t.foreground))
      .child(this.header(t, repo));
    if (!repo) {
      return root.child(Message("Open the graph from the Commits section in Changes."));
    }
    if (this.error) {
      return root.child(Message(this.error, true));
    }
    if (!this.rows) {
      return root.child(Message("Loading…"));
    }
    return root.child(h_flex().flex_1().min_h(0).child(this.commitList(t)).when(Boolean(this.selected), (el) => el.child(this.details(t))));
  }
}

export default HerdrVscodeGraph;
