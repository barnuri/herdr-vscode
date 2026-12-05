import { div } from "gpui-kit";
import { v_flex, h_flex, Textarea } from "gpui-base";
import { randomUUID } from "crypto";
import { theme, shared, setShared, exec, readTextFile, writeTextFile, hc, panes, spaces, focused, run } from "herdr";
import { ctx, spaceCtx, focusInfo, active, contextKey, git, gitStatus, repoTop, changedAt, bump, baseName, writeText } from "./ws.js";
import { chooseContext } from "./ws-core.js";
import { MERGE, STATUS_ARGS, NUMSTAT_ARGS, OPERATION_SCRIPT, OPERATIONS, plural, stagedLetter, unstagedLetter, syncDetail, discardDetail, discardSteps, buildTree, filesUnder, foldSingleChildren, groupsOf, indexArgs, stashArgs, statusState } from "./vm-scm.js";
import { diffTabName } from "./vm-diff.js";
import { primaryAction, discardPlan, addGitIgnore, subjectInfo, bodyWarning, repoRows, hasConflictMarkers, commitKeyAction, enterNewlineUndone } from "./scm-core.js";
import { TEXT, Icon, IconButton, FileIcon, Message, Button, stateLook, tint as tintRaw, SPIN_MS, viewRoot } from "./ui.js";
import { cloneFolderName, pushMessageHistory, stepHistory } from "./gitops-core.js";
import { aiHandoffPrompt, COMMIT_MESSAGE_FILE, commitDraftFile, commitMessageBuffer, sameCommitRepo, undoCommitMessage } from "./gitops-c3-core.js";
import { isLight } from "./icons-core.js";
import { applySmartCommit, autofetchDue, commitArgs, fetchArgs, postCommitThen, prefixedBranchName, pullArgs, pushArgs, readGitSettings, stashRestoreArgs } from "./git-settings-core.js";
import { workspace, setActive } from "./ws.js";
import { keptTabs, showInViewer } from "./tabs.js";
import { DIRTY_EDITORS_KEY } from "./untitled-core.js";
import { RepoButton } from "./repo-picker.js";
import { askConfirm as askConfirmRaw, runAction } from "./actions.js";
import { openScmMenu, openScmAsk } from "./scm-popups.js";
import { toast as toastRaw, logError, logInfo, progress } from "./log.js";
import { featureEnabled, getSetting, setSetting, whenSettings } from "./settings.js";
import { withTreeIndent, twistieSlot, treePadding } from "./tree-ui.js";
import { treeKey } from "./tree-core.js";

const tint = /** @type {(color: any, alpha?: string) => `#${string}`} */ (tintRaw);
const toast = /** @type {(...args: any[]) => any} */ (toastRaw);
const askConfirm = /** @type {(...args: any[]) => any} */ (askConfirmRaw);

const MOD = "herdr-vscode-changes";
const MESSAGE_HISTORY_KEY = "commitMessageHistory";
const HISTORY_PART = "history";
const FILES_MOD = "herdr-vscode-files";
const KEPT_TABS_KEY = "herdr-vscode.tabs.kept";
const COMMAND_KEY = "herdr-vscode.changes.cmd";
const CLOSED_KEY = "closed";
// Before settings.json "View as Tree/List" lived in localStorage: still the default.
const OLD_VIEW_KEY = "view";
const VIEW_TREE = "tree";
const VIEW_FLAT = "flat";
const VIEW_COMMAND = "view";
const STAGED = "staged";
const STAGE = "stage";
const UNSTAGE = "unstage";
const AMEND = "amend";
const COMMIT = "commit";
const COMMIT_ALL = "commitAll";
const SHOWN_FILES_LIMIT = 1000;
const INDEX_BATCH = 200;
const ROW_HEIGHT = 22;
const GROUP_HEIGHT = 22;
const GRAPH_GROUP = "graph";
const COMMITS_SECTION = "commits";
const REPOS_GROUP = "repositories";
const CI_SUMMARY_KEY = "herdr-vscode.ci.summary";
const CI_POKE_KEY = "herdr-vscode.ci.poke";
// VS Code's gitDecoration colours (Dark Modern, Light Modern).
const DECORATION = {
  dark: { M: "#E2C08D", A: "#73C991", U: "#73C991", R: "#73C991", C: "#73C991", D: "#C74E39", conflict: "#E4676B" },
  light: { M: "#895503", A: "#587C0C", U: "#587C0C", R: "#587C0C", C: "#587C0C", D: "#AD0707", conflict: "#AD0707" },
};
const BADGE = /** @type {Record<string, {bg: `#${string}`, fg: `#${string}`}>} */ ({ dark: { bg: "#616161", fg: "#F8F8F8" }, light: { bg: "#CCCCCC", fg: "#3B3B3B" } });
const DISABLED_BUTTON_ALPHA = "80";
const WRITE_TIMEOUT_MS = 120000;
const SUCCESS_TIMEOUT_MS = 3000;
const SHORT_SHA = 8;
const CI_WAIT_SHOWN_MS = 120000;
const COMMIT_MENU_WIDTH = 250;
const ID_RADIX = 36;
const ID_SUFFIX_START = 2;
const ID_SUFFIX_END = 7;
const TRANSPARENT = "#00000000";
const PRESSED_TINT = "#ffffff";
const REMOTE_COMMANDS = new Set(["fetch", "fetchAll", "pull", "push", "forcePush", "sync", "publish"]);
const CONFLICT_SCOPE = "conflict";

const gitSettings = () => readGitSettings(getSetting);

const tone = (/** @type {any} */ colors) => (isLight(colors.background) ? "light" : "dark");
const decorationColor = (/** @type {any} */ colors, /** @type {any} */ letter, /** @type {any} */ conflict) => /** @type {any} */ (DECORATION)[tone(colors)][conflict ? "conflict" : letter] ?? colors.foreground;

const commandFailure = (/** @type {any} */ result) => new Error((result.stderr || result.stdout).trim());

function primaryIcon(/** @type {any} */ kind) {
  if (kind === "sync") {
    return "sync";
  }
  if (kind === "publish") {
    return "cloud-upload";
  }
  return kind === AMEND ? "pencil" : "commit-check";
}

/** @typedef {{path: string, conflict?: boolean, conflictKind?: string, x?: string, y?: string, untracked?: boolean}} FileEntry */
/** @typedef {{background: `#${string}`, foreground: `#${string}`, border: `#${string}`, selected: `#${string}`, hover: `#${string}`, dim: `#${string}`, muted: `#${string}`, input?: `#${string}`, accent: `#${string}`, accent_foreground?: `#${string}`, ansi1: `#${string}`, ansi2: `#${string}`, ansi3: `#${string}`}} PanelColors */

export const panelMethods = /** @type {any} */ ({
  initPanel(/** @type {any} */ cx) {
    this.uid = `scm-${Date.now().toString(ID_RADIX)}-${Math.random().toString(ID_RADIX).slice(ID_SUFFIX_START, ID_SUFFIX_END)}`;
    this.tops = new Map();
    this.files = [];
    this.stats = [{}, {}];
    this.scmFocus = cx.focus_handle();
    /** @type {Map<string, { file: FileEntry, scope: string }>} */
    this.rowFiles = new Map();
    try {
      this.closed = new Set(JSON.parse(localStorage.getItem(CLOSED_KEY) ?? "[]"));
    } catch {
      this.closed = new Set();
    }
    const viewOf = (/** @type {any} */ fallback) => (getSetting("scm", "view", fallback) === VIEW_TREE ? VIEW_TREE : VIEW_FLAT);
    this.view = viewOf(localStorage.getItem(OLD_VIEW_KEY));
    whenSettings(cx, () => {
      this.view = viewOf(this.view);
    });
    this.amend = false;
    this.ahead = 0;
    this.behind = 0;
    this.message.on("change", (/** @type {any} */ e, /** @type {any} */ cx) => this.onMessageChange(e, cx));
  },

  // One Enter reaches both the key handler and the change handler: commit once per press.
  commitOnce(/** @type {any} */ cx, /** @type {string|undefined} */ text = undefined) {
    const now = Date.now();
    if (this.busy || now - (this.msgCommitAt ?? 0) < 600) {
      return;
    }
    this.msgCommitAt = now;
    this.commit(cx, null, null, text);
  },

  // The textarea types a plain Enter as a newline before any key handler runs. Undo that newline
  // and commit, unless Alt, Ctrl or Shift is held (they keep it as a new line).
  onMessageChange(/** @type {any} */ _e, /** @type {any} */ cx) {
    const next = this.message.value();
    const prev = this.msgPrev ?? "";
    this.msgPrev = next;
    const mods = this.msgMods ?? {};
    const undone = enterNewlineUndone(prev, next);
    if (undone !== null && !(mods.alt || mods.control || mods.shift)) {
      this.msgPrev = undone;
      this.commitOnce(cx, undone);
      this.message.set_value(undone);
      return;
    }
    cx.notify();
  },

  // The repo to show. A repo picked here wins until focus moves to another terminal (or its folder
  // changes). Focus on a terminal shows that terminal's repo. Focus on a mod pane keeps the last one.
  scmContext() {
    const focus = focusInfo();
    const focusKey = `${focus.terminal ?? ""}|${focus.cwd ?? ""}`;
    if (focus.terminal && focusKey !== this.focusKey) {
      this.focusKey = focusKey;
      this.focusAt = Date.now();
    }
    const pick = active();
    if (pick?.by === "pick" && pick.at > (this.focusAt ?? 0)) {
      return ctx();
    }
    if (focus.terminal) {
      this.lastContext = chooseContext({ focus, roots: workspace()?.roots ?? [], active: null, spaceFolder: focus.space?.folder ?? null });
    }
    return this.lastContext ?? spaceCtx();
  },

  followPanel(/** @type {any} */ cx) {
    const key = contextKey(this.scmContext());
    if (key !== this.key) {
      this.key = key;
      this.note = null;
      this.files = [];
      this.root = null;
      this.amend = false;
      this.refresh(cx);
    } else if (changedAt() !== this.seenChange) {
      this.seenChange = changedAt();
      this.refresh(cx);
    }
    this.trackCommitEditor(cx);
    this.takeScmCommand(cx);
  },

  // Menu commands (Open Changes, Stage, ...) arrive on a shared key: checked every COMMAND_MS.
  takeScmCommand(/** @type {any} */ cx) {
    const cmd = /** @type {any} */ (shared(COMMAND_KEY));
    if (cmd?.owner !== this.uid || cmd.id === this.seenCmd) {
      return;
    }
    this.seenCmd = cmd.id;
    this.runCmd(cmd, cx);
    cx.notify();
  },

  applyStatus(/** @type {any} */ top, /** @type {any} */ context, /** @type {any} */ results) {
    const next = statusState(results);
    if (top !== this.root) {
      this.amend = false;
    }
    this.root = top;
    this.repoContextKey = contextKey(context);
    this.noRepo = null;
    this.on = context.on;
    this.source = context.source;
    this.pokeCiAfterPush(top, next, next.head);
    this.branch = next.branch;
    this.syncPlaceholder();
    this.detached = next.detached;
    this.upstream = next.upstream;
    this.ahead = next.ahead;
    this.behind = next.behind;
    this.files = next.files;
    this.stats = next.stats;
    this.head = next.head;
    this.operation = next.operation;
    this.error = null;
    return `${top}|${this.head}|${next.signature}`;
  },

  // S-G13: a push (ahead went to 0 on the same HEAD, or the branch was published) asks the CI mod to
  // read HEAD's runs again soon instead of on its next minute.
  pokeCiAfterPush(/** @type {string} */ top, /** @type {any} */ parsed, /** @type {string|null} */ head) {
    const same = top === this.root && head && head === this.head;
    const pushed = same && parsed.upstream && ((this.ahead > 0 && parsed.ahead === 0 && parsed.upstream === this.upstream) || (!this.upstream && parsed.upstream));
    if (pushed) {
      setShared(CI_POKE_KEY, { root: top, at: Date.now() });
    }
  },

  async readRepo(/** @type {any} */ context, /** @type {any} */ key, /** @type {any} */ cx) {
    const top = await repoTop(this.tops, context.cwd, context.on);
    if (contextKey(this.scmContext()) !== key) {
      return;
    }
    if (!top) {
      this.root = null;
      this.noRepo = { cwd: context.cwd, on: context.on ?? null };
      this.error = "Not a git repository. Pick a repo in Workspace.";
      return;
    }
    const runGit = (/** @type {any} */ args) => git(args, { cwd: top, on: context.on });
    const startedAt = Date.now();
    const [status, staged, unstaged, head, operation] = await Promise.all([
      gitStatus(top, STATUS_ARGS, { on: context.on }),
      runGit(["diff", "--cached", ...NUMSTAT_ARGS]),
      runGit(["diff", ...NUMSTAT_ARGS]),
      runGit(["rev-parse", "--verify", "-q", "HEAD"]),
      exec("sh", ["-c", OPERATION_SCRIPT, "herdr-vscode-operation"], { cwd: top, on: context.on }).catch(/** @returns {null} */ () => null),
    ]);
    if (contextKey(this.scmContext()) !== key) {
      return;
    }
    if (status.code !== 0) {
      throw new Error(status.stderr.trim() || "git status failed");
    }
    // Sections reload only when HEAD, the tree or the upstream moved.
    const signature = this.applyStatus(top, context, { status, staged, unstaged, head, operation });
    this.pollPacer?.note({ changed: signature !== this.sectionsSig, tookMs: Date.now() - startedAt });
    if (signature !== this.sectionsSig) {
      this.sectionsSig = signature;
      this.refreshSections(cx);
    }
  },

  // A refresh asked for while one runs (the repo changed) runs right after it, not on the next timer.
  // `polled` is the timer's: any other caller (a click, a git action, a repo switch) resets the poll to its base rate.
  refresh(/** @type {any} */ cx, polled = false) {
    if (!polled) {
      this.pollPacer?.reset();
    }
    if (this.loading) {
      this.refreshAgain = true;
      return;
    }
    const context = this.scmContext();
    const key = contextKey(context);
    if (!context.cwd) {
      return;
    }
    this.loading = true;
    if (polled) {
      this.autofetchIfDue(cx);
    }
    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        await this.readRepo(context, key, cx);
      } catch (error) {
        logError("herdr-vscode-changes", "read repo failed", String(/** @type {any} */ (error)?.message ?? error));
        this.error = String(/** @type {any} */ (error)?.message ?? error);
      } finally {
        this.loading = false;
        cx.notify();
        if (this.refreshAgain) {
          this.refreshAgain = false;
          this.refresh(cx);
        }
      }
    });
  },

  // git.autofetch: the Source Control timer calls refresh(cx, true), so a fetch runs when the period
  // has passed since the last one. The first sight of a repo starts the clock; a hidden window never polls.
  autofetchIfDue(/** @type {any} */ cx) {
    const settings = gitSettings();
    const root = this.root;
    if (!root || this.busy || this.fetching || this.operation || !this.upstream) {
      return;
    }
    const now = Date.now();
    this.autofetchAt ??= {};
    this.autofetchAt[root] ??= now;
    if (!autofetchDue({ enabled: settings.autofetch, periodSeconds: settings.autofetchPeriod, lastAt: this.autofetchAt[root], now })) {
      return;
    }
    this.autofetchAt[root] = now;
    this.fetching = true;
    const on = this.on;
    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        const result = await git(fetchArgs({ prune: settings.pruneOnFetch }), { cwd: root, on, timeout: WRITE_TIMEOUT_MS });
        if (result.code !== 0) {
          logError("herdr-vscode-changes", "autofetch failed", commandFailure(result).message);
        }
        bump(root);
      } catch (error) {
        logError("herdr-vscode-changes", "autofetch failed", String(/** @type {any} */ (error)?.message ?? error));
      } finally {
        this.fetching = false;
        cx.notify();
      }
    });
  },

  setView(/** @type {any} */ view, /** @type {any} */ cx) {
    this.view = view;
    setSetting("scm", "view", this.view);
    cx.notify();
  },

  commitRepo() {
    return { root: this.root, on: this.on ?? null };
  },

  /** @param {import('./gitops-c3-core.js').CommitRepo} repo @param {string} key */
  currentCommitRepo(repo, key) {
    return sameCommitRepo(repo, this.commitRepo()) && this.repoContextKey === key && contextKey(this.scmContext()) === key;
  },

  trackCommitEditor(/** @type {any} */ cx) {
    const draft = this.commitDraft;
    if (!draft) {
      return;
    }
    if (draft.pane) {
      if (!this.commitEditorPaneExists(draft.pane)) {
        this.commitDraft = null;
        cx.notify();
      }
      return;
    }
    const tab = spaces().find((space) => space.id === draft.space)?.tabs.find((candidate) => candidate.name === draft.name);
    const pane = tab && panes().find((candidate) => candidate.tab === tab.id && candidate.mod === FILES_MOD);
    if (pane) {
      draft.pane = pane.pane;
      setShared(KEPT_TABS_KEY, { ...keptTabs(), [pane.tab]: { mod: FILES_MOD, value: draft.file } });
      run("tab.rename", { id: pane.tab, name: "Commit Message" });
      if (draft.seed && this.currentCommitRepo(draft.repo, draft.key) && this.message.value() === draft.seed) {
        this.message.set_value("");
      }
      cx.notify();
    }
  },

  /** @param {string} pane */
  commitEditorPaneExists(pane) {
    return panes().some((candidate) => candidate.pane === pane && candidate.mod === FILES_MOD);
  },

  activeCommitDraft() {
    const draft = this.commitDraft;
    return draft?.pane && featureEnabled("commitMessageEditor") && sameCommitRepo(draft.repo, this.commitRepo())
      && this.commitEditorPaneExists(draft.pane) ? draft : null;
  },

  /** @param {string} pane */
  requireSavedCommitDraft(pane) {
    const dirty = /** @type {Record<string, string>|null} */ (shared(DIRTY_EDITORS_KEY));
    if (dirty?.[pane]) {
      throw new Error("Save the commit message editor before committing.");
    }
  },

  openCommitEditor(/** @type {any} */ cx) {
    const repo = this.commitRepo();
    const key = this.repoContextKey;
    const space = spaces().find((candidate) => candidate.active)?.id;
    if (!repo.root || !space || this.busy || this.openingCommitEditor || !featureEnabled("commitMessageEditor") || !this.currentCommitRepo(repo, key)) {
      return;
    }
    const value = this.message.value();
    const id = randomUUID();
    this.openingCommitEditor = true;
    this.commitDraft = null;
    cx.spawn(async (/** @type {any} */ asyncCx) => {
      try {
        const result = await git(["rev-parse", "--path-format=absolute", "--git-path", COMMIT_MESSAGE_FILE], { cwd: repo.root, on: repo.on });
        if (result.code !== 0) {
          throw commandFailure(result);
        }
        const file = commitDraftFile(result.stdout, id);
        if (repo.on) {
          throw new Error("The file editor cannot edit files on another machine.");
        }
        if (!this.currentCommitRepo(repo, key) || !spaces().some((candidate) => candidate.id === space && candidate.active)) {
          throw new Error("The selected repository or space changed. Open the editor again.");
        }
        const path = `${file.root === "/" ? "" : file.root}/${file.rel}`;
        await writeTextFile(path, value, null);
        if (!this.currentCommitRepo(repo, key) || !spaces().some((candidate) => candidate.id === space && candidate.active)) {
          throw new Error("The selected repository or space changed. Open the editor again.");
        }
        const name = `Commit Message ${id}`;
        run("tab.new", { space, name, mod: FILES_MOD, props: { mode: "view", space, fixed: true, file } });
        this.commitDraft = { id, repo, key, space, name, path, file, seed: value };
      } catch (error) {
        toast(MOD, { title: "Could not open commit message editor", body: String(/** @type {Error} */ (error).message), level: "error" });
      } finally {
        this.openingCommitEditor = false;
        asyncCx.notify();
      }
    });
  },

  async handoffAi(/** @type {"commit"|"conflict"} */ kind, /** @type {string} */ subject = "") {
    if (!featureEnabled("ai") || (kind === "conflict" && !featureEnabled("resolveConflictWithAi"))) {
      return;
    }
    const tab = focused()?.tab;
    const agent = panes().find((pane) => pane.tab === tab && pane.terminal && (pane.program?.agent || pane.app || pane.status));
    if (!agent?.terminal) {
      toast(MOD, { title: "No agent terminal in this tab", body: "Open or focus an agent terminal, then try again.", level: "warning" });
      return;
    }
    const prompt = aiHandoffPrompt(kind, subject, this.root ?? "");
    const result = await hc(["send", agent.terminal, `${prompt} `]).catch((/** @type {any} */ error) => ({ code: -1, stderr: String(error?.message ?? error) }));
    if (result.code !== 0) {
      toast(MOD, { title: "Couldn't send to the agent", body: String(result.stderr || ("stdout" in result ? result.stdout : "") || "").trim(), level: "error" });
      return;
    }
    run("pane.focus", { terminal: agent.terminal });
  },

  runFileCmd(/** @type {any} */ command, /** @type {any} */ file, /** @type {any} */ cx) {
    switch (command.cmd) {
      case STAGE: return this.index(STAGE, [file], cx);
      case UNSTAGE: return this.index(UNSTAGE, [file], cx);
      case "discard": return this.askDiscard([file]);
      case "ignore": return this.ignorePaths([file.path], cx);
      case "openDiff": return this.openDiff(file, command.scope);
      case "resolve": return this.markResolved([file], cx);
      default: return undefined;
    }
  },

  runCmd(/** @type {any} */ command, /** @type {any} */ cx) {
    const file = command.path ? this.files.find((/** @type {any} */ candidate) => candidate.path === command.path) : null;
    if (REMOTE_COMMANDS.has(command.cmd)) {
      return this.askGit(command.cmd, {}, cx);
    }
    switch (command.cmd) {
      case COMMIT: return this.commit(cx, command.then ?? null, command.kind ?? null);
      case AMEND: return this.setAmend(!this.amend, cx);
      case "undoCommit": return this.undoCommit(cx);
      case "stageAll": return this.index(STAGE, this.groups().unstaged, cx);
      case "unstageAll": return this.index(UNSTAGE, this.groups().staged, cx);
      case "discardAll": return this.askDiscard(this.groups().unstaged);
      case "abortOperation": return this.askOperation("abort");
      case "continueOperation": return this.askOperation("resume");
      case "ignoreFolder": return this.ignorePaths(command.paths, cx, true);
      case STAGE:
      case UNSTAGE:
      case "discard":
      case "resolve":
      case "openDiff": return file && this.runFileCmd(command, file, cx);
      case "openFile": return this.openFile(command.path);
      case "reveal": return this.on ? Promise.resolve() : exec("open", ["-R", `${this.root}/${command.path}`]).catch(() => {});
      case VIEW_COMMAND: return this.setView(command.value, cx);
      case "stashAsk": return openScmAsk(this.uid, /** @type {any} */ ({ kind: "stash", staged: Boolean(command.staged) }));
      case "stashPush": return this.stashPush(command, cx);
      case "stashPop": return this.runWrite(stashRestoreArgs("pop"), { doing: "Pop stash", done: "Popped latest stash" }, cx);
      case "stashApply": return this.runWrite(stashRestoreArgs("apply"), { doing: "Apply stash", done: "Applied latest stash" }, cx);
      case "aiCommit": return this.handoffAi("commit");
      case "aiConflict": return this.handoffAi("conflict", command.path);
      case "commitEditor": return this.openCommitEditor(cx);
      case "branchAsk": return openScmAsk(this.uid, /** @type {any} */ ({ kind: "branch", from: this.branch ?? this.head?.slice(0, SHORT_SHA) }));
      case "createBranch": return this.createBranch(command, cx);
      case "cloneRepo": return this.cloneRepo(command);
      case "checkout": return this.branchMenu();
      default: return this.runSectionCmd(command, cx);
    }
  },

  // A write that a dialog already confirmed: run it, report how it went, reread everything.
  runWrite(/** @type {any} */ args, /** @type {{doing: any, done: any}} */ { doing, done }, /** @type {any} */ cx) {
    const root = this.root;
    if (!root || this.busy) {
      return;
    }
    this.busy = true;
    this.note = null;
    cx.notify();
    const endProgress = progress("herdr-vscode-changes", `${doing}…`);
    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        const result = await git(args, { cwd: root, on: this.on, timeout: WRITE_TIMEOUT_MS });
        if (result.code !== 0) {
          throw commandFailure(result);
        }
        toast("herdr-vscode-changes", { title: done, body: (result.stdout || result.stderr).trim().split("\n").pop() || undefined, level: "success", timeout: SUCCESS_TIMEOUT_MS });
        bump(root);
      } catch (error) {
        logError("herdr-vscode-changes", `${doing} failed`, String(/** @type {any} */ (error)?.message ?? error));
        this.note = `${doing} failed: ${/** @type {any} */ (error).message}`;
      } finally {
        endProgress();
        this.busy = false;
        this.refresh(cx);
      }
    });
  },

  stashPush(/** @type {any} */ command, /** @type {any} */ cx) {
    const args = stashArgs(command);
    this.runWrite(args, { doing: "Stash", done: "Stashed" }, cx);
  },

  createBranch(/** @type {any} */ command, /** @type {any} */ cx) {
    if (!command.value) {
      return;
    }
    const name = prefixedBranchName(gitSettings().branchPrefix, command.value);
    const args = command.switch ? ["switch", "-c", name] : ["branch", name];
    this.runWrite(args, { doing: "New branch", done: command.switch ? `On ${name}` : `Created ${name}` }, cx);
  },

  gitAction(/** @type {any} */ args, /** @type {any} */ doing, /** @type {any} */ done) {
    return { cmd: "git", args, cwd: this.root, on: this.on ?? null, doing, done, root: this.root };
  },

  // Sync pulls, then pushes, with git's own config (no --rebase / --ff-only flags), like VS Code. git.autoStash and git.followTagsWhenSync add --autostash and --follow-tags.
  syncSpec(/** @type {any} */ branch, /** @type {any} */ upstream, /** @type {any} */ ahead, /** @type {any} */ afterCommit) {
    const settings = gitSettings();
    const steps = [];
    if (this.behind || !afterCommit) {
      steps.push({ cmd: "git", args: pullArgs({ autoStash: settings.autoStash }) });
    }
    if (ahead) {
      steps.push({ cmd: "git", args: pushArgs({ followTags: settings.followTagsWhenSync }) });
    }
    return {
      title: `Sync ${branch} with ${upstream}?`,
      detail: syncDetail(this.behind, ahead, afterCommit),
      label: "Sync",
      danger: Boolean(ahead),
      action: { ...this.gitAction(steps[0].args, "Syncing", `Synced ${branch}`), steps },
    };
  },

  gitSpec(/** @type {any} */ kind, { afterCommit = false } = {}) {
    const name = baseName(this.root);
    const branch = this.branch ?? "HEAD";
    const upstream = this.upstream ?? "its upstream";
    const ahead = this.ahead + (afterCommit ? 1 : 0);
    const settings = gitSettings();
    if (kind === "fetch" || kind === "fetchAll") {
      const all = kind === "fetchAll";
      return { title: `Fetch ${all ? "all remotes of " : ""}${name}?`, detail: "Downloads new commits and branches from the remote. Nothing local changes.", label: "Fetch", action: this.gitAction(fetchArgs({ prune: settings.pruneOnFetch, all }), "Fetching", `Fetched ${name}`) };
    }
    if (kind === "pull") {
      return { title: `Pull into ${branch}?`, detail: `From ${upstream}, as your git config says.${settings.autoStash ? " Local changes are stashed first and restored after." : ""}`, label: "Pull", action: this.gitAction(pullArgs({ autoStash: settings.autoStash }), "Pulling", `Pulled ${name}`) };
    }
    if (kind === "push") {
      return { title: `Push ${branch}?`, detail: `${afterCommit ? "Your new commit and any others" : plural(ahead, "commit")} go to ${upstream}. Other people will see them.`, label: "Push", danger: true, action: this.gitAction(pushArgs({ followTags: settings.followTagsWhenSync }), "Pushing", `Pushed ${branch}`) };
    }
    if (kind === "forcePush") {
      const lease = settings.useForcePushWithLease;
      return { title: `Force push ${branch}?`, detail: `Overwrites ${upstream} with your branch${lease ? ", unless it has commits you have not fetched" : ". Anything on the remote that you do not have is lost"}. Other people will see it.`, label: "Force Push", danger: true, action: this.gitAction(pushArgs({ followTags: settings.followTagsWhenSync, force: true, withLease: lease }), "Force pushing", `Force pushed ${branch}`) };
    }
    if (kind === "publish") {
      return { title: `Publish ${branch}?`, detail: "Pushes the branch to origin and tracks it there. Other people will see it.", label: "Publish", danger: true, action: this.gitAction(["push", "-u", "origin", branch], "Publishing", `Published ${branch}`) };
    }
    return this.syncSpec(branch, upstream, ahead, afterCommit);
  },

  // Fetch, pull, push, sync and publish run with the primary button's spinner until git ends.
  askGit(/** @type {any} */ kind, /** @type {any} */ options, /** @type {any} */ cx) {
    if (!this.root || this.busy) {
      return;
    }
    const needsUpstream = (kind === "push" || kind === "sync") && !this.upstream;
    if (kind === "forcePush" && !this.upstream) {
      this.note = "No upstream to force push to. Publish the branch first.";
      return;
    }
    const resolvedKind = needsUpstream ? "publish" : kind;
    if (resolvedKind === "publish" && !this.branch) {
      this.note = "Detached HEAD: make a branch first.";
      return;
    }
    this.busy = true;
    this.note = null;
    cx.notify();
    const endProgress = progress("herdr-vscode-changes", `${resolvedKind[0].toUpperCase()}${resolvedKind.slice(1)}…`);
    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        await runAction(this.gitSpec(resolvedKind, options).action);
      } finally {
        endProgress();
        this.busy = false;
        this.refresh(cx);
      }
    });
  },

  indexArgs(/** @type {any} */ action, /** @type {any} */ paths) {
    return indexArgs(action, paths, this.head);
  },

  /** @param {string} action @param {FileEntry[]} files @param {{conflicts?: boolean, repo?: import('./gitops-c3-core.js').CommitRepo}} options */
  async runIndex(action, files, { conflicts = false, repo } = {}) {
    const { root, on } = repo ?? this.commitRepo();
    const paths = files.filter((/** @type {any} */ file) => conflicts || !file.conflict).map((/** @type {any} */ file) => file.path);
    for (let i = 0; i < paths.length; i += INDEX_BATCH) {
      const result = await git(this.indexArgs(action, paths.slice(i, i + INDEX_BATCH)), { cwd: root, on });
      if (result.code !== 0) {
        throw commandFailure(result);
      }
    }
    return paths.length;
  },

  // Stage all leaves conflicts alone: staging one marks it resolved with its markers still in.
  index(/** @type {any} */ action, /** @type {any} */ files, /** @type {any} */ cx) {
    if (!this.root || this.busy || !files?.some((/** @type {any} */ file) => !file.conflict)) {
      return;
    }
    this.busy = true;
    this.note = null;
    cx.notify();
    const root = this.root;
    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        const count = await this.runIndex(action, files);
        logInfo("herdr-vscode-changes", `${action === STAGE ? "Staged" : "Unstaged"} ${count} ${count === 1 ? "file" : "files"}`);
        bump(root);
      } catch (error) {
        logError("herdr-vscode-changes", "stage/unstage failed", String(/** @type {any} */ (error)?.message ?? error));
        this.note = `${action === STAGE ? "Stage" : "Unstage"} failed: ${/** @type {any} */ (error).message}`;
      } finally {
        this.busy = false;
        this.refresh(cx);
      }
    });
  },

  // VS Code's way: staging a conflicted file marks it resolved, after a warning when it still has markers.
  markResolved(/** @type {FileEntry[]} */ files, /** @type {any} */ cx) {
    if (!this.root || this.busy || !files?.length) {
      return;
    }
    const root = this.root;
    const on = this.on ?? null;
    this.busy = true;
    this.note = null;
    cx.notify();
    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        const texts = await Promise.all(files.map((file) => readTextFile(`${root}/${file.path}`, { on }).catch(/** @returns {null} */ () => null)));
        const marked = files.filter((_file, index) => hasConflictMarkers(texts[index]));
        if (marked.length) {
          this.askStageMarked(files, marked);
          return;
        }
        await this.runIndex(STAGE, files, { conflicts: true });
        bump(root);
      } catch (error) {
        logError(MOD, "mark resolved failed", String(/** @type {any} */ (error)?.message ?? error));
        this.note = `Mark Resolved failed: ${/** @type {any} */ (error).message}`;
      } finally {
        this.busy = false;
        this.refresh(cx);
      }
    });
  },

  askStageMarked(/** @type {FileEntry[]} */ files, /** @type {FileEntry[]} */ marked) {
    const which = marked.length === 1 ? baseName(marked[0].path) : plural(marked.length, "file");
    const done = files.length === 1 ? `Resolved ${baseName(files[0].path)}` : `Resolved ${plural(files.length, "file")}`;
    askConfirm(MOD, {
      title: `${which} still ${marked.length === 1 ? "has" : "have"} conflict markers. Mark resolved anyway?`,
      detail: "Git stages the file as it is, with the <<<<<<< and >>>>>>> lines in it.",
      label: "Mark Resolved",
      danger: true,
      action: this.gitAction(["--literal-pathspecs", "add", "--", ...files.map((file) => file.path)], "Marking resolved", done),
    });
  },

  // kind "abort" or "resume" (continue) for the merge, rebase, cherry-pick or revert in progress.
  askOperation(/** @type {"abort" | "resume"} */ kind) {
    const operation = OPERATIONS[this.operation ?? ""];
    const args = operation?.[kind];
    if (!this.root || !args) {
      return;
    }
    const word = operation.label.toLowerCase();
    if (kind === "abort") {
      askConfirm(MOD, {
        title: `Abort ${word}?`,
        detail: `Git tries to put HEAD and the files back to how they were before the ${word} started. Conflict fixes made since then are lost.`,
        label: `Abort ${operation.label}`,
        danger: true,
        action: this.gitAction(args, `Aborting ${word}`, `Aborted ${word}`),
      });
      return;
    }
    askConfirm(MOD, {
      title: `Continue ${word}?`,
      detail: "Git commits the staged resolution with the original message, then goes on with the next commit.",
      label: "Continue",
      action: this.gitAction(args, `Continuing ${word}`, `Continued ${word}`),
    });
  },

  // The merge, rebase, cherry-pick or revert in progress: Continue (not for a merge: Commit concludes it) and Abort.
  operationItems(/** @type {any} */ colors) {
    const operation = OPERATIONS[this.operation ?? ""];
    if (!operation) {
      return [];
    }
    const conflicts = this.groups().conflicts.length;
    return [
      { header: `${operation.label} in Progress`, id: "h-op" },
      ...(operation.resume ? [{ id: "op-continue", icon: "forward", color: colors.ansi2, label: `Continue ${operation.label}…`, sub: conflicts ? `${conflicts} unresolved` : "", cmd: { cmd: "continueOperation" }, disabled: conflicts > 0 }] : []),
      { id: "op-abort", icon: "x", color: colors.ansi1, label: `Abort ${operation.label}…`, cmd: { cmd: "abortOperation" } },
    ];
  },

  ignorePaths(/** @type {string[]} */ paths, /** @type {any} */ cx, directory = false) {
    if (!this.root || this.busy || !paths?.length) {
      return;
    }
    this.busy = true;
    this.note = null;
    cx.notify();
    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        const ignoreFile = `${this.root}/.gitignore`;
        let text = await readTextFile(ignoreFile, { on: this.on ?? null }) ?? "";
        for (const path of paths) {
          text = addGitIgnore(text, path, directory);
        }
        await writeText(ignoreFile, text, this.on ?? null);
        toast(MOD, { title: "Added to .gitignore", body: directory ? paths.join(", ") : paths[0], level: "success", timeout: SUCCESS_TIMEOUT_MS });
        bump(this.root);
      } catch (error) {
        logError(MOD, "git ignore failed", String(/** @type {any} */ (error)?.message ?? error));
        this.note = `Git ignore failed: ${/** @type {any} */ (error).message}`;
      } finally {
        this.busy = false;
        this.refresh(cx);
      }
    });
  },

  /** @param {any} cx */
  undoCommit(cx) {
    const repo = this.commitRepo();
    const key = this.repoContextKey;
    const head = this.head;
    if (!repo.root || !head || this.busy || !this.currentCommitRepo(repo, key)) {
      return;
    }
    cx.spawn(async (/** @type {any} */ cx) => {
      const result = await git(["log", "-1", "--format=%B", head], { cwd: repo.root, on: repo.on }).catch(/** @returns {null} */ () => null);
      if (!this.currentCommitRepo(repo, key) || this.head !== head || this.busy) {
        return;
      }
      const { message, detail } = undoCommitMessage(this.message.value(), result?.code === 0 ? result.stdout : null);
      if (message) {
        this.message.set_value(message);
        cx.notify();
      }
      askConfirm(MOD, /** @type {any} */ ({
        title: "Undo Last Commit?",
        detail,
        label: "Undo Last Commit",
        danger: true,
        action: this.gitAction(["reset", "--soft", "HEAD~1"], "Undoing last commit", "Undid last commit"),
      }));
    });
  },

  askDiscard(/** @type {any} */ files) {
    const { restore, trash } = discardPlan(files);
    const count = restore.length + trash.length;
    if (!count || !this.root) {
      return;
    }
    const single = count === 1 ? baseName(restore[0] ?? trash[0]) : null;
    const steps = discardSteps(restore, trash);
    askConfirm(MOD, {
      title: single ? `Discard changes in ${single}?` : `Discard ${count} changes?`,
      detail: discardDetail(restore, trash, single),
      label: "Discard",
      danger: true,
      action: { cmd: steps[0].cmd, args: steps[0].args, steps, cwd: this.root, on: this.on ?? null, doing: "Discarding", done: single ? `Discarded ${single}` : `Discarded ${count} changes`, root: this.root },
    });
  },

  loadAmendMessage(/** @type {any} */ cx) {
    const repo = this.commitRepo();
    const key = this.repoContextKey;
    const head = this.amendHead;
    cx.spawn(async (/** @type {any} */ cx) => {
      const result = await git(["log", "-1", "--format=%B", head], { cwd: repo.root, on: repo.on });
      if (result.code === 0 && this.currentCommitRepo(repo, key) && this.amend && this.amendHead === head && !this.message.value().trim()) {
        this.message.set_value(result.stdout.trimEnd());
        this.amendLoaded = result.stdout.trimEnd();
      }
      cx.notify();
    });
  },

  setAmend(/** @type {any} */ on, /** @type {any} */ cx) {
    this.amend = on;
    if (on) {
      this.amendHead = this.head;
    }
    if (on && !this.message.value().trim() && this.head) {
      this.loadAmendMessage(cx);
    } else if (!on && this.amendLoaded && this.message.value() === this.amendLoaded) {
      this.message.set_value("");
      this.amendLoaded = null;
    }
    cx.notify();
  },

  groups() {
    return groupsOf(this.files);
  },

  primary() {
    const groups = this.groups();
    return applySmartCommit(primaryAction({
      amend: this.amend, staged: groups.staged.length, unstaged: groups.unstaged.length, conflicts: groups.conflicts.length, merging: this.operation === MERGE,
      ahead: this.ahead, behind: this.behind, upstream: this.upstream, branch: this.branch, head: this.head,
      message: this.message.value().trim() || (this.activeCommitDraft() ? "draft" : ""), busy: this.busy || !this.root || this.openingCommitEditor,
    }), gitSettings().enableSmartCommit);
  },

  commitMode(/** @type {any} */ primary, /** @type {any} */ kind) {
    if (this.amend) {
      return AMEND;
    }
    return kind ?? (primary.kind === COMMIT_ALL ? COMMIT_ALL : COMMIT);
  },

  // Returns true when the commit can go ahead; may set a note explaining why not.
  canCommit(/** @type {any} */ mode, /** @type {any} */ message, /** @type {any} */ groups) {
    if (!this.root || this.busy || !message || groups.conflicts.length) {
      return false;
    }
    if (mode === COMMIT && !groups.staged.length && this.operation !== MERGE) {
      this.note = "Nothing staged. Use Commit All, or stage files first.";
      return false;
    }
    if (mode === COMMIT_ALL && !groups.staged.length && !groups.unstaged.length) {
      return false;
    }
    return mode !== AMEND || Boolean(this.head);
  },

  async runCommit(/** @type {{mode: string, message: string, repo: import('./gitops-c3-core.js').CommitRepo, key: string, expectedHead: string|null, unstaged: FileEntry[]}} */ { mode, message, repo, key, expectedHead, unstaged }) {
    const options = { cwd: repo.root, on: repo.on };
    if (mode === AMEND) {
      const head = await git(["rev-parse", "--verify", "HEAD"], options);
      if (head.code !== 0 || head.stdout.trim() !== expectedHead) {
        throw new Error("the latest commit changed since you chose Amend; choose it again");
      }
    }
    if (mode === COMMIT_ALL) {
      await this.runIndex(STAGE, unstaged, { repo });
    }
    if (!this.currentCommitRepo(repo, key)) {
      throw new Error("The selected repository changed. Try again.");
    }
    const result = await git(commitArgs({ amend: mode === AMEND, signOff: gitSettings().alwaysSignOff, message }), { ...options, timeout: WRITE_TIMEOUT_MS });
    if (result.code !== 0) {
      throw commandFailure(result);
    }
    toast("herdr-vscode-changes", { title: mode === AMEND ? "Amended" : "Committed", body: result.stdout.split("\n")[0], level: "success", timeout: SUCCESS_TIMEOUT_MS });
    this.commitDraft = null;
    if (this.currentCommitRepo(repo, key)) {
      if (this.message.value().trim() === message) {
        this.message.set_value("");
      }
      this.amend = false;
      this.amendLoaded = null;
    }
    bump(repo.root);
  },

  // then: null | "push" | "sync"; kind forces "commit" / "commitAll" from the ⌄ menu.
  commit(/** @type {any} */ cx, /** @type {any} */ then = null, /** @type {any} */ kind = null, /** @type {string|undefined} */ text = undefined) {
    const repo = this.commitRepo();
    const key = this.repoContextKey;
    if (!repo.root || this.busy || this.openingCommitEditor || !this.currentCommitRepo(repo, key)) {
      return undefined;
    }
    const primary = this.primary();
    if (!kind && (primary.kind === "sync" || primary.kind === "publish")) {
      return primary.enabled && this.askGit(primary.kind, {}, cx);
    }
    const groups = this.groups();
    const mode = this.commitMode(primary, kind);
    const message = (text ?? this.message.value()).trim();
    const draft = message ? null : this.activeCommitDraft();
    if (!this.canCommit(mode, message, groups) && message) {
      return undefined;
    }
    const expectedHead = this.amendHead;
    this.busy = true;
    this.note = null;
    cx.notify();
    cx.spawn(async (/** @type {any} */ cx) => {
      let committed = false;
      try {
        if (draft) {
          this.requireSavedCommitDraft(draft.pane);
        }
        const editorText = draft ? await readTextFile(draft.path, { on: repo.on }) : null;
        if (!this.currentCommitRepo(repo, key)) {
          throw new Error("The selected repository changed. Try again.");
        }
        const activeDraft = draft ? this.activeCommitDraft() : null;
        if (activeDraft) {
          this.requireSavedCommitDraft(activeDraft.pane);
        }
        const finalMessage = commitMessageBuffer(message, activeDraft, draft && { ...draft, text: editorText });
        // busy is already true here (set before the spawn), and canCommit rejects while busy.
        this.busy = false;
        const allowed = this.canCommit(mode, finalMessage, groups);
        this.busy = true;
        if (!allowed) {
          throw new Error("Enter a commit message first");
        }
        await this.runCommit({ mode, message: finalMessage, repo, key, expectedHead, unstaged: groups.unstaged });
        committed = true;
        this.rememberMessage(finalMessage);
      } catch (error) {
        logError("herdr-vscode-changes", "commit failed", String(/** @type {any} */ (error)?.message ?? error));
        if (this.currentCommitRepo(repo, key)) {
          this.note = `${mode === AMEND ? "Amend" : "Commit"} failed: ${/** @type {any} */ (error).message}`;
        }
      } finally {
        this.busy = false;
        this.refresh(cx);
      }
      const followUp = then ?? (mode === AMEND ? null : postCommitThen(gitSettings().postCommitCommand));
      if (committed && followUp && this.currentCommitRepo(repo, key)) {
        this.askGit(followUp, { afterCommit: true }, cx);
      }
    });
    return undefined;
  },

  /** @returns {string[]} */
  messageHistory() {
    try {
      const list = JSON.parse(localStorage.getItem(MESSAGE_HISTORY_KEY) ?? "[]");
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  },

  /** @param {string} message */
  rememberMessage(message) {
    localStorage.setItem(MESSAGE_HISTORY_KEY, JSON.stringify(pushMessageHistory(this.messageHistory(), message)));
    this.historyIndex = -1;
  },

  /** @param {number} step 1 = older, -1 = newer @returns {boolean} handled */
  recallMessage(step) {
    const list = this.messageHistory();
    const index = this.historyIndex ?? -1;
    const value = this.message.value();
    const browsing = index >= 0 && value === list[index];
    if (!list.length || (value && !browsing)) {
      return false;
    }
    const next = stepHistory(index, step, list.length);
    this.historyIndex = next;
    this.message.set_value(next < 0 ? "" : list[next]);
    return true;
  },

  toggleGroup(/** @type {any} */ id, /** @type {any} */ cx) {
    if (!this.closed.delete(id)) {
      this.closed.add(id);
    }
    localStorage.setItem(CLOSED_KEY, JSON.stringify([...this.closed]));
    cx.notify();
  },

  // A group's "Open Changes": the diff of its first file (the viewer shows one diff per space).
  openAll(/** @type {any} */ files, /** @type {any} */ scope) {
    if (files[0]) {
      this.openDiff(files[0], scope);
    }
  },

  openDiff(/** @type {any} */ file, /** @type {any} */ scope) {
    showInViewer(MOD, { root: this.root, on: this.on ?? null, path: file.path, scope, untracked: file.untracked }, diffTabName(file.path, { scope, untracked: file.untracked }));
  },

  openFile(/** @type {any} */ path) {
    showInViewer(FILES_MOD, { root: this.root, on: this.on ?? null, rel: path }, baseName(path));
  },

  fileMenu(/** @type {any} */ file, /** @type {any} */ scope) {
    const isStaged = scope === STAGED;
    const deleted = isStaged ? file.x === "D" : file.y === "D";
    const indexItem = isStaged
      ? { id: UNSTAGE, icon: "minus", label: "Unstage Changes", cmd: { cmd: UNSTAGE, path: file.path } }
      : file.conflict
        ? { id: "resolve", icon: "check", label: "Mark Resolved", cmd: { cmd: "resolve", path: file.path } }
        : { id: STAGE, icon: "plus", label: "Stage Changes", cmd: { cmd: STAGE, path: file.path } };
    openScmMenu(this.uid, [
      { id: "diff", icon: "split", label: "Open Changes", cmd: { cmd: "openDiff", path: file.path, scope } },
      { id: "file", icon: "file-code", label: "Open File", cmd: { cmd: "openFile", path: file.path }, disabled: deleted },
      ...(file.conflict ? [{ id: "ai-conflict", icon: "sparkle", label: "Resolve with AI", cmd: { cmd: "aiConflict", path: file.path }, disabled: !featureEnabled("ai") || !featureEnabled("resolveConflictWithAi") }] : []),
      { sep: true, id: "s1" },
      indexItem,
      { id: "discard", icon: "discard", label: "Discard Changes…", color: theme().ansi1, cmd: { cmd: "discard", path: file.path }, disabled: isStaged || file.conflict },
      { sep: true, id: "s2" },
      { id: "ignore", icon: "file", label: "Add to Git Ignore", cmd: { cmd: "ignore", path: file.path } },
      { id: "reveal", icon: "folder", label: "Reveal in Finder", cmd: { cmd: "reveal", path: file.path }, disabled: deleted || Boolean(this.on) },
      { id: "copy", icon: "copy", label: "Copy Path", copy: `${this.root}/${file.path}` },
      { id: "copyrel", icon: "copy", label: "Copy Relative Path", copy: file.path },
    ]);
  },

  folderMenu(/** @type {string} */ path, /** @type {any[]} */ files) {
    openScmMenu(this.uid, [
      { id: "ignore-folder", icon: "folder", label: "Add to Git Ignore", cmd: { cmd: "ignoreFolder", paths: [path] }, disabled: !files.length },
    ]);
  },

  pullSub(/** @type {any} */ upstream) {
    if (this.behind) {
      return `↓${this.behind}`;
    }
    return upstream ? "" : "no upstream";
  },

  moreMenu() {
    const colors = theme();
    const upstream = this.upstream;
    openScmMenu(this.uid, [
      { header: "Remote", id: "h1" },
      { id: "pull", icon: "arrow-down", color: colors.ansi4, label: "Pull", sub: this.pullSub(upstream), subColor: colors.ansi4, cmd: { cmd: "pull" }, disabled: !upstream },
      { id: "push", icon: "arrow-up", color: colors.ansi6, label: upstream ? "Push" : "Publish Branch", sub: this.ahead ? `↑${this.ahead}` : "", subColor: colors.ansi6, cmd: { cmd: upstream ? "push" : "publish" }, disabled: !this.branch },
      { id: "sync", icon: "sync", color: colors.accent, label: "Sync…", sub: "pull, then push", cmd: { cmd: "sync" }, disabled: !upstream },
      { id: "fetch", icon: "cloud", color: colors.muted, label: "Fetch…", cmd: { cmd: "fetch" } },
      { id: "fetch-all", icon: "cloud", color: colors.muted, label: "Fetch From All Remotes…", cmd: { cmd: "fetchAll" } },
      { id: "force-push", icon: "arrow-up", color: colors.ansi1, label: "Push (Force)…", sub: gitSettings().useForcePushWithLease ? "with lease" : "force", cmd: { cmd: "forcePush" }, disabled: !upstream },
      { header: "Stash", id: "h2" },
      { id: "stash", icon: "archive", color: colors.ansi5, label: "Stash Changes…", cmd: { cmd: "stashAsk" }, disabled: !this.files.length },
      { id: "stash-staged", icon: "archive", color: colors.ansi5, label: "Stash Staged…", cmd: { cmd: "stashAsk", staged: true }, disabled: !this.groups().staged.length },
      { id: "stash-pop", icon: "archive", color: colors.ansi5, label: "Pop Latest Stash", cmd: { cmd: "stashPop" } },
      { id: "stash-apply", icon: "archive", color: colors.ansi5, label: "Apply Latest Stash", cmd: { cmd: "stashApply" } },
      { header: "Branch", id: "h3" },
      { id: "checkout", icon: "branch", color: colors.ansi2, label: "Checkout to…", sub: this.branch ?? "", cmd: { cmd: "checkout" } },
      { id: "branch", icon: "branch-plus", color: colors.ansi2, label: "New Branch…", cmd: { cmd: "branchAsk" } },
      { id: "graph", icon: "pipeline", color: colors.accent, label: "Open Commit Graph", cmd: { cmd: "graph" } },
      ...this.operationItems(colors),
      { sep: true, id: "s1" },
      { id: VIEW_FLAT, icon: "list", label: "View as List", checked: this.view === VIEW_FLAT, cmd: { cmd: VIEW_COMMAND, value: VIEW_FLAT } },
      { id: VIEW_TREE, icon: "list-tree", label: "View as Tree", checked: this.view === VIEW_TREE, cmd: { cmd: VIEW_COMMAND, value: VIEW_TREE } },
    ]);
  },

  commitMenu() {
    const colors = theme();
    const groups = this.groups();
    const noMessage = !this.message.value().trim() && !this.activeCommitDraft();
    const all = !groups.staged.length;
    const kind = all ? COMMIT_ALL : COMMIT;
    openScmMenu(this.uid, [
      { id: "editor", icon: "external", label: "Open Message in Editor", cmd: { cmd: "commitEditor" }, disabled: !featureEnabled("commitMessageEditor") },
      { id: "ai", icon: "sparkle", color: colors.accent, label: "Generate Message with AI", sub: "uses staged diff", cmd: { cmd: "aiCommit" }, disabled: !groups.staged.length },
      { id: "c", icon: "commit-check", color: colors.accent, label: all ? "Commit All" : "Commit", sub: all ? `${groups.unstaged.length}` : `${groups.staged.length} staged`, cmd: { cmd: COMMIT, kind }, disabled: noMessage || this.amend },
      // oxlint-disable-next-line unicorn/no-thenable -- `then` is the follow-up step name ("push"/"sync"), never awaited
      { id: "cp", icon: "arrow-up", color: colors.ansi6, label: all ? "Commit All & Push" : "Commit & Push", cmd: { cmd: COMMIT, kind, then: "push" }, disabled: noMessage || this.amend || !this.branch },
      // oxlint-disable-next-line unicorn/no-thenable -- `then` is the follow-up step name ("push"/"sync"), never awaited
      { id: "cs", icon: "sync", color: colors.ansi4, label: all ? "Commit All & Sync" : "Commit & Sync", cmd: { cmd: COMMIT, kind, then: "sync" }, disabled: noMessage || this.amend || !this.upstream },
      { sep: true, id: "s1" },
      { id: AMEND, icon: "pencil", color: colors.ansi3, label: "Amend Last Commit", checked: this.amend, tip: "Rewrite the latest commit. Careful if it's already pushed.", cmd: { cmd: AMEND }, disabled: !this.head },
      { id: "undo", icon: "discard", color: colors.ansi1, label: "Undo Last Commit", cmd: { cmd: "undoCommit" }, disabled: !this.head },
    ], COMMIT_MENU_WIDTH);
  },

  hoverable(/** @type {any} */ el, /** @type {any} */ key) {
    return el.on_hover((/** @type {any} */ on, /** @type {any} */ cx) => {
      if (on) {
        this.hot = key;
      } else if (this.hot === key) {
        this.hot = null;
      }
      cx.notify();
    });
  },

  pill(/** @type {any} */ text, /** @type {any} */ color) {
    return div().flex_none().h(16).min_w(18).px(5).flex().items_center().justify_center().rounded(8)
      .bg(tint(color, "26")).text_size(TEXT.tiny).font_medium().text_color(color).child(String(text));
  },

  // VS Code's count badge: grey, rounded, right-aligned.
  countBadge(/** @type {any} */ colors, /** @type {any} */ count) {
    const badge = BADGE[tone(colors)];
    return div().flex_none().h(18).min_w(18).px(6).flex().items_center().justify_center().rounded(9)
      .bg(badge.bg).text_size(TEXT.caption).text_color(badge.fg).child(String(count));
  },

  /** @param {FileEntry} file @param {any} stat */
  fileTooltip(file, stat) {
    const conflict = file.conflict ? ` · ${file.conflictKind}` : "";
    const counts = stat && !stat.binary ? ` · +${stat.add} −${stat.del}` : "";
    return `${file.path}${conflict}${counts}\nClick: changes · double-click: file · right-click: more`;
  },

  /** @param {FileEntry} file @param {string} scope @param {string} key @param {boolean} deleted */
  fileRowActions(file, scope, key, deleted) {
    const isStaged = scope === STAGED;
    /** @param {string} id @param {string} icon @param {string} label @param {(...args: any[]) => any} onClick */
    const button = (id, icon, label, onClick) => IconButton({ id: `${id}-${key}`, icon, label, size: 20, disabled: this.busy, onClick });
    const actions = [];
    if (!deleted) {
      actions.push(button("of", "file-code", "Open File", () => this.openFile(file.path)));
    }
    if (!isStaged && !file.conflict) {
      actions.push(button("dc", "discard", "Discard Changes…", () => this.askDiscard([file])));
    }
    if (file.conflict) {
      actions.push(button("mr", "check", "Mark Resolved", (/** @type {any} */ cx) => this.markResolved([file], cx)));
    } else {
      actions.push(button("st", isStaged ? "minus" : "plus", isStaged ? "Unstage" : "Stage", (/** @type {any} */ cx) => this.index(isStaged ? UNSTAGE : STAGE, [file], cx)));
    }
    return actions;
  },

  /** @param {any} event @param {FileEntry} file @param {string} scope @param {string} key @param {boolean} deleted @param {any} cx */
  clickFile(event, file, scope, key, deleted, cx) {
    this.selected = key;
    if (event.click_count >= 2 && !deleted) {
      this.openFile(file.path);
    } else {
      this.openDiff(file, scope);
    }
    cx.notify();
  },

  // AC-01: Up / Down (Home, End, Page Up / Down) select a change and show its diff; Enter opens the
  // file; Space stages or unstages it; Shift+F10 opens its menu.
  scmKey(/** @type {any} */ event, /** @type {any} */ cx) {
    const keystroke = String(event.keystroke ?? "").replace(/^page-?/, "page");
    const picked = this.selected ? this.rowFiles.get(this.selected) : null;
    if (picked && keystroke === "shift-f10") {
      cx.stop_propagation();
      this.fileMenu(picked.file, picked.scope);
      return;
    }
    if (picked && keystroke === "space") {
      cx.stop_propagation();
      if (!picked.file.conflict) {
        this.index(picked.scope === STAGED ? UNSTAGE : STAGE, [picked.file], cx);
      }
      return;
    }
    const plan = treeKey({ key: keystroke, order: [...this.rowFiles.keys()], selected: this.selected, isDir: () => false, isOpen: () => false, parentOf: () => null });
    if (!plan) {
      return;
    }
    cx.stop_propagation();
    const target = this.rowFiles.get(plan.select ?? plan.open ?? "");
    if (plan.select && target) {
      this.selected = plan.select;
      this.openDiff(target.file, target.scope);
    }
    if (plan.open && target) {
      this.openFile(target.file.path);
    }
    cx.notify();
  },

  /** @param {PanelColors} colors @param {FileEntry} file @param {string} scope @param {number} depth */
  fileRow(colors, file, scope, depth = 0) {
    const stat = scope === STAGED ? this.stats[0][file.path] : this.stats[1][file.path];
    const letter = file.conflict ? "C" : scope === STAGED ? stagedLetter(file) : unstagedLetter(file);
    const color = decorationColor(colors, letter, file.conflict);
    const slash = file.path.lastIndexOf("/");
    const name = file.path.slice(slash + 1);
    const dir = this.view === VIEW_FLAT && slash > 0 ? file.path.slice(0, slash) : "";
    const key = `${scope}:${file.path}`;
    this.rowFiles.set(key, { file, scope });
    const selected = this.selected === key;
    const hot = this.hot === key;
    const deleted = letter === "D";
    const row = h_flex().id(`c-${key}`).h(ROW_HEIGHT).flex_none().pr(12).gap(6).items_center()
      .bg(selected ? colors.selected : hot ? colors.hover : TRANSPARENT).cursor_pointer().text_size(TEXT.body)
      .tooltip(this.fileTooltip(file, stat))
      .on_click((/** @type {any} */ event, /** @type {any} */ cx) => this.clickFile(event, file, scope, key, deleted, cx))
      .on_mouse_down("right", (/** @type {any} */ _e, /** @type {any} */ cx) => {
        cx.stop_propagation();
        this.selected = key;
        this.fileMenu(file, scope);
        cx.notify();
      })
      .child(twistieSlot(null))
      .child(FileIcon(this.icons, file.path, { size: 16 }))
      .child(div().flex_shrink(1).min_w(30).truncate().text_color(color).when(deleted, (el) => el.line_through()).child(name))
      .child(div().flex_1().min_w(0).truncate().text_size(TEXT.small).text_color(colors.dim).child(file.conflict ? file.conflictKind : dir));
    if (hot) {
      row.children(this.fileRowActions(file, scope, key, deleted));
    }
    row.child(div().w(12).flex_none().text_right().text_size(TEXT.small).text_color(color).child(letter));
    return this.hoverable(withTreeIndent(row, colors, { depth: depth + 1, height: ROW_HEIGHT, firstLevel: 1, hovered: this.treeHovered }), key);
  },

  // Like VS Code, a folder's hover actions act on every changed file under it.
  /** @param {FileEntry[]} files @param {string} scope @param {string} id */
  folderRowActions(files, scope, id) {
    if (scope === CONFLICT_SCOPE) {
      return [IconButton({ id: `dr-${id}`, icon: "check", label: "Mark Resolved", size: 20, disabled: this.busy, onClick: (cx) => this.markResolved(files, cx) })];
    }
    const isStaged = scope === STAGED;
    const ready = files.filter((/** @type {FileEntry} */ file) => !file.conflict);
    /** @param {string} key @param {string} icon @param {string} label @param {(...args: any[]) => any} onClick */
    const button = (key, icon, label, onClick) => IconButton({ id: `${key}-${id}`, icon, label, size: 20, disabled: this.busy || !ready.length, onClick });
    const actions = [];
    if (!isStaged) {
      actions.push(button("dd", "discard", "Discard Changes…", () => this.askDiscard(ready)));
    }
    actions.push(button("ds", isStaged ? "minus" : "plus", isStaged ? "Unstage" : "Stage", (/** @type {any} */ cx) => this.index(isStaged ? UNSTAGE : STAGE, ready, cx)));
    return actions;
  },

  /** @param {PanelColors} colors @param {string} id @param {string} label @param {number} depth @param {boolean} open @param {FileEntry[]} files @param {string} scope */
  folderRow(colors, id, label, depth, open, files, scope) {
    const key = `dir:${id}`;
    const row = h_flex().id(`d-${id}`).h(ROW_HEIGHT).flex_none().pr(12).gap(2).items_center().cursor_pointer()
      .bg(this.hot === key ? colors.hover : TRANSPARENT)
      .text_size(TEXT.body).text_color(colors.foreground).on_click((/** @type {any} */ _e, /** @type {any} */ cx) => this.toggleGroup(id, cx))
      .on_mouse_down("right", (/** @type {any} */ _e, /** @type {any} */ cx) => {
        cx.stop_propagation();
        this.folderMenu(id.slice(`${scope}:`.length), files);
      })
      .child(twistieSlot(Icon(open ? "chevron-down" : "chevron-right", 14).text_color(colors.dim)))
      .child(FileIcon(this.icons, label.split("/").pop(), { dir: true, open, size: 16 }))
      .child(div().flex_1().min_w(0).truncate().child(label));
    if (this.hot === key) {
      row.children(this.folderRowActions(files, scope, id));
    }
    return this.hoverable(withTreeIndent(row, colors, { depth: depth + 1, height: ROW_HEIGHT, firstLevel: 1, hovered: this.treeHovered }), key);
  },

  /** @param {PanelColors} colors @param {any} node @param {string} scope @param {number} depth @param {string} prefix @param {any[]} out */
  walkTree(colors, node, scope, depth, prefix, out) {
    for (const [name, child] of /** @type {any[]} */ ([...node.dirs]).sort((/** @type {any[]} */ [a], /** @type {any[]} */ [b]) => a.localeCompare(b))) {
      const folded = foldSingleChildren(name, child);
      const id = `${scope}:${prefix}${folded.label}`;
      const open = !this.closed.has(id);
      out.push(this.folderRow(colors, id, folded.label, depth, open, filesUnder(folded.node), scope));
      if (open) {
        this.walkTree(colors, folded.node, scope, depth + 1, `${prefix}${folded.label}/`, out);
      }
    }
    for (const file of node.files.sort((/** @type {any} */ a, /** @type {any} */ b) => a.path.localeCompare(b.path))) {
      out.push(this.fileRow(colors, file, scope, depth));
    }
  },

  treeRows(/** @type {any} */ colors, /** @type {any} */ files, /** @type {any} */ scope) {
    const out = /** @type {any[]} */ ([]);
    this.walkTree(colors, buildTree(files), scope, 0, "", out);
    return out;
  },

  // A VS Code resource group row: twistie, label, hover actions, count badge.
  groupHead(/** @type {any} */ colors, /** @type {any} */ id, /** @type {any} */ label, /** @type {any} */ count, /** @type {any} */ _color, /** @type {any} */ _icon, actions = /** @type {any[]} */ ([])) {
    const open = !this.closed.has(id);
    const key = `g:${id}`;
    const row = h_flex().id(`g-${id}`).h(GROUP_HEIGHT).flex_none().pl(treePadding(0)).pr(12).gap(2).items_center().cursor_pointer()
      .bg(this.hot === key ? colors.hover : TRANSPARENT).on_click((_e, cx) => this.toggleGroup(id, cx))
      .child(twistieSlot(Icon(open ? "chevron-down" : "chevron-right", 14).text_color(colors.foreground)))
      .child(div().flex_1().min_w(0).truncate().text_size(TEXT.body).text_color(colors.foreground).child(label))
      .when(this.hot === key, (el) => el.gap(4).children(actions))
      .when(count !== null, (el) => el.child(this.countBadge(colors, count)));
    return this.hoverable(row, key);
  },

  group(/** @type {any} */ colors, /** @type {any} */ id, /** @type {any} */ label, /** @type {any} */ files, /** @type {any} */ scope, /** @type {any} */ color, /** @type {any} */ icon, /** @type {any} */ actions) {
    if (!files.length) {
      return [];
    }
    const open = !this.closed.has(id);
    const shown = files.slice(0, SHOWN_FILES_LIMIT);
    const out = [this.groupHead(colors, id, label, files.length, color, icon, actions)];
    if (!open) {
      return out;
    }
    out.push(...(this.view === VIEW_TREE ? this.treeRows(colors, shown, scope) : shown.map((/** @type {any} */ file) => this.fileRow(colors, file, scope))));
    if (files.length > SHOWN_FILES_LIMIT) {
      out.push(Message(`Showing ${SHOWN_FILES_LIMIT} of ${files.length}.`));
    }
    return out;
  },

  // VS Code 1.9x's Graph section at the bottom of Source Control: the commit graph.
  graphGroup(/** @type {any} */ colors) {
    const open = !this.closed.has(GRAPH_GROUP);
    const out = [this.groupHead(colors, GRAPH_GROUP, "Graph", null, null, null, [
      IconButton({ id: "gr-open", icon: "pipeline", label: "Open Commit Graph", size: 20, onClick: () => this.runCmd({ cmd: "graph" }) }),
    ])];
    if (open) {
      out.push(...this.sectionBody(colors, COMMITS_SECTION, this.data[COMMITS_SECTION]));
    }
    return out;
  },

  messageCard(/** @type {any} */ colors) {
    const info = subjectInfo(this.message.value());
    const body = bodyWarning(this.message.value());
    const infoColor = info.level === "over" ? colors.ansi1 : info.level === "long" ? colors.ansi3 : colors.dim;
    return v_flex().id("c-card").flex_none().rounded(2).border_1().border_color(this.amend ? colors.ansi3 : colors.border).bg(colors.input ?? colors.background)
      .on_key_up((event) => {
        this.msgMods = event.modifiers;
      })
      .on_key_down((event, cx) => {
        this.msgMods = event.modifiers;
        // S-G11: ↑ / ↓ recall earlier commit messages while the box is empty or shows one.
        if ((event.key === "up" || event.key === "down") && this.recallMessage(event.key === "up" ? 1 : -1)) {
          cx.stop_propagation();
          cx.notify();
          return;
        }
        // Enter commits. Alt, Ctrl or Shift + Enter adds a newline.
        const action = commitKeyAction(event);
        if (!action) {
          return;
        }
        cx.stop_propagation();
        if (action === "newline") {
          this.message.set_value(`${this.message.value()}\n`);
          cx.notify();
          return;
        }
        this.commitOnce(cx);
      })
      .child(h_flex().items_start()
        .child(Textarea.new(this.message).id("c-msg").flex_1().px(6).text_size(TEXT.body))
        .when(!this.amend && info.len > 0, (el) => el.child(div().id("c-len").h(20).flex_none().px(4).flex().items_center().text_size(TEXT.tiny).text_color(infoColor).tooltip("Subject line length: 50 is tidy, 72 is the limit").child(`${info.len}`)))
        .child(IconButton({ id: "c-editor", icon: "external", label: "Open Commit Message in Editor", size: 16, disabled: !this.root || this.busy || this.openingCommitEditor, onClick: (cx) => this.openCommitEditor(cx) })))
      .when(this.amend, (el) => el.child(h_flex().h(20).flex_none().px(6).gap(6).items_center()
        .when(this.amend, (el) => el.child(h_flex().h(16).px(6).gap(4).items_center().rounded(8).bg(tint(colors.ansi3, "26")).text_size(TEXT.tiny).text_color(colors.ansi3)
          .child(Icon("pencil", 9)).child("AMEND")))
        .child(div().flex_1())
        .when(info.len > 0, (el) => el.child(div().id("c-len2").text_size(TEXT.tiny).text_color(infoColor).tooltip("Subject line length: 50 is tidy, 72 is the limit").child(`${info.len}`)))))
      // S-G11: VS Code's body checks: a blank line 2, body lines up to 72 characters.
      .when(Boolean(body), (el) => el.child(h_flex().id("c-body-warn").px(6).pb(3).gap(4).items_center().text_size(TEXT.tiny).text_color(colors.ansi3)
        .child(Icon("alert", 9)).child(div().flex_1().min_w(0).whitespace_normal().child(/** @type {string} */ (body)))));
  },

  // S-G13: CI for the commit you are on, from the CI mod's summary (read again soon after a push).
  ciHeadRow(/** @type {any} */ colors) {
    const entry = /** @type {any} */ (shared(CI_SUMMARY_KEY))?.[this.root];
    const head = entry?.head;
    const poke = /** @type {any} */ (shared(CI_POKE_KEY));
    const waiting = !head && poke?.root === this.root && Date.now() - poke.at < CI_WAIT_SHOWN_MS;
    if (!this.head || (!waiting && head?.sha !== this.head)) {
      return null;
    }
    const short = this.head.slice(0, SHORT_SHA);
    if (!head || head.sha !== this.head) {
      return h_flex().id("c-ci-head").h(20).px(2).gap(6).items_center().text_size(TEXT.small).text_color(colors.dim)
        .child(Icon("spinner", 11).spin(SPIN_MS)).child(div().child(`Waiting for CI on ${short}…`));
    }
    const look = stateLook(head.kind, colors);
    const tip = [`CI for HEAD ${short}: ${head.label}`, ...head.runs.map((/** @type {any} */ item) => `${stateLook(item.kind, colors).glyph} ${item.name}`), "Click to open the run in the browser"].join("\n");
    return h_flex().id("c-ci-head").h(20).px(2).gap(6).items_center().rounded(4).cursor_pointer().text_size(TEXT.small)
      .hover((style) => style.bg(colors.hover)).tooltip(tip)
      .on_click(() => head.url && exec("open", [head.url]).catch(() => {}))
      .child(Icon(head.done ? "ci" : "spinner", 11).text_color(look.color).when(!head.done, (el) => el.spin(SPIN_MS)))
      .child(div().text_color(look.color).child(`${look.glyph} CI ${head.label}`))
      .child(div().flex_1().min_w(0).truncate().text_color(colors.dim).child(`${short} · ${plural(head.count, "run")}`));
  },

  // SC-16: VS Code's Repositories section, shown when the workspace has more than one repo.
  reposGroup(/** @type {any} */ colors) {
    const roots = workspace()?.roots ?? [];
    if (roots.length < 2) {
      return [];
    }
    const rows = repoRows(roots, /** @type {any} */ (shared("herdr-vscode.git") ?? {}), this.root);
    const out = [this.groupHead(colors, REPOS_GROUP, "Repositories", rows.length, null, null, [])];
    if (this.closed.has(REPOS_GROUP)) {
      return out;
    }
    for (const repo of rows) {
      const key = `repo:${repo.path}`;
      const sync = [repo.behind ? `${repo.behind}↓` : "", repo.ahead ? `${repo.ahead}↑` : ""].filter(Boolean).join(" ");
      const row = h_flex().id(`repo-${repo.path}`).h(ROW_HEIGHT).flex_none().pl(treePadding(1)).pr(12).gap(6).items_center().cursor_pointer()
        .bg(repo.active ? colors.selected ?? colors.hover : this.hot === key ? colors.hover : TRANSPARENT)
        .tooltip(`${repo.path}${repo.error ? `\n${repo.error}` : ""}\nClick to show this repository`)
        .on_click((_e, cx) => this.pickRepo(repo, cx))
        .child(FileIcon(this.icons, repo.name, { dir: true, size: 14 }))
        .child(div().flex_none().max_w(140).truncate().text_size(TEXT.body).text_color(repo.active ? colors.foreground : colors.muted ?? colors.foreground).child(repo.name))
        .child(h_flex().flex_1().min_w(0).gap(4).items_center().text_size(TEXT.small).text_color(colors.dim)
          .when(Boolean(repo.branch), (el) => el.child(Icon("branch", 11)).child(div().min_w(0).truncate().child(repo.branch)))
          .when(Boolean(sync), (el) => el.child(div().flex_none().child(sync))))
        .when(repo.conflicts > 0, (el) => el.child(this.pill(`${repo.conflicts} !`, colors.ansi1)))
        .when(repo.changed > 0, (el) => el.child(this.countBadge(colors, repo.changed)));
      out.push(this.hoverable(row, key));
    }
    return out;
  },

  pickRepo(/** @type {any} */ repo, /** @type {any} */ cx) {
    setActive({ name: repo.name, path: repo.path, on: repo.on }, "pick");
    this.refresh(cx);
  },

  // VS Code's primary action button: full width, blue, with a split dropdown.
  commitButton(/** @type {any} */ colors) {
    const primary = this.primary();
    const solid = primary.enabled;
    const accent = primary.kind === AMEND ? colors.ansi3 : colors.accent;
    const background = solid ? accent : tint(accent, DISABLED_BUTTON_ALPHA);
    const foreground = colors.accent_foreground ?? "#ffffff";
    const label = primary.kind === COMMIT_ALL ? "Commit" : primary.label;
    return h_flex().id("c-commit-row").h(26).flex_none().rounded(2).overflow_hidden().bg(background)
      .child(h_flex().id("c-commit").flex_1().h_full().gap(6).items_center().justify_center().text_size(TEXT.body).text_color(solid ? foreground : tint(foreground, "b0"))
        .tooltip(primary.tip)
        .when(solid, (el) => el.cursor_pointer().hover((style) => style.bg(tint(PRESSED_TINT, "14"))).on_click((_e, cx) => this.commit(cx)))
        .child(this.busy ? Icon("spinner", 14).spin(SPIN_MS) : Icon(primaryIcon(primary.kind), 14))
        .child(label)
        .when(primary.kind === "sync", (el) => el.child(div().child(`${primary.behind}↓ ${primary.ahead}↑`))))
      .child(div().w(1).h(16).flex_none().bg(tint(foreground, "40")))
      .child(div().id("c-commit-more").w(24).h_full().flex_none().flex().items_center().justify_center().cursor_pointer().text_color(foreground)
        .hover((style) => style.bg(tint(PRESSED_TINT, "14"))).tooltip("More Actions…")
        .on_click(() => this.commitMenu())
        .child(Icon("chevron-down", 14)));
  },

  dismissNote(/** @type {any} */ cx) {
    this.note = null;
    cx.notify();
  },

  commitBox(/** @type {any} */ colors) {
    return v_flex().flex_none().pl(20).pr(12).pt(2).pb(6).gap(6)
      .child(this.messageCard(colors))
      .child(this.commitButton(colors))
      .children([this.ciHeadRow(colors)].filter(Boolean))
      .when(Boolean(this.note), (el) => el.child(h_flex().gap(6).items_start().px(8).py(6).rounded(6).bg(tint(colors.ansi1, "1a"))
        .child(Icon("alert", 12).text_color(colors.ansi1))
        .child(div().flex_1().min_w(0).text_size(TEXT.small).text_color(colors.ansi1).whitespace_normal().child(this.note))
        .child(IconButton({ id: "c-note-x", icon: "x", label: "Dismiss", size: 18, onClick: (cx) => this.dismissNote(cx) }))));
  },

  // VS Code's view title actions: Commit, Refresh, More. The repo picker shows only with more
  // than one repo (VS Code's Repositories section); the branch is in the message placeholder.
  panelHead() {
    const repos = workspace()?.roots?.length ?? 0;
    return h_flex().h(28).flex_none().pl(4).pr(8).gap(2).items_center()
      .when(repos > 1, (el) => el.child(RepoButton(this, MOD, this.root)))
      .child(div().flex_1())
      .child(IconButton({ id: "c-title-commit", icon: "check", label: `Commit${this.branch ? ` on "${this.branch}"` : ""} (Enter)`, size: 22, disabled: !this.primary().enabled, onClick: (cx) => this.commit(cx) }))
      .child(IconButton({ id: "c-refresh", icon: "refresh", label: "Refresh", spinning: Boolean(this.loading || this.busy), size: 22, onClick: (cx) => this.refresh(cx) }))
      .child(IconButton({ id: "c-more", icon: "more", label: "More Actions… (View as Tree/List, Pull, Push, Checkout, Stash)", size: 22, onClick: () => this.moreMenu() }));
  },

  // SC-17: VS Code's empty Source Control view offers Initialize Repository and Clone Repository.
  noRepoActions() {
    const cwd = this.noRepo.cwd;
    return v_flex().mx(10).my(6).gap(6)
      .child(Button({ id: "scm-init", label: "Initialize Repository", primary: true, onClick: () => askConfirmRaw(MOD, /** @type {any} */ ({ title: `Initialize a repository in ${baseName(cwd)}?`, detail: `git init ${cwd}`, label: "Initialize",
        action: { cmd: "git", args: ["init"], cwd, on: this.noRepo.on, doing: "Initializing", done: "Repository initialized", root: cwd } })) }))
      .child(Button({ id: "scm-clone", label: "Clone Repository…", onClick: () => openScmAsk(this.uid, /** @type {any} */ ({ kind: "clone", from: cwd })) }));
  },

  /** @param {any} command */
  cloneRepo(command) {
    const name = cloneFolderName(command.value);
    const into = command.from ?? this.noRepo?.cwd;
    if (!name || !into) {
      return;
    }
    askConfirmRaw(MOD, /** @type {any} */ ({ title: `Clone ${name}?`, detail: `git clone ${command.value} ${into}/${name}`, label: "Clone",
      action: { cmd: "git", args: ["clone", "--", command.value, `${into}/${name}`], cwd: into, on: this.noRepo?.on ?? null, timeout: 600000, doing: "Cloning", done: `Cloned into ${into}/${name}`, root: null } }));
  },

  cleanTree(/** @type {any} */ colors) {
    return h_flex().mx(10).my(4).px(10).py(8).gap(8).items_center().rounded(6).bg(tint(colors.ansi2, "14"))
      .child(Icon("check", 13).text_color(colors.ansi2)).child(div().text_size(TEXT.small).text_color(colors.muted).child("Working tree clean"));
  },

  renderPanel() {
    const colors = theme();
    const groups = this.groups();
    const panel = viewRoot(MOD, "Source Control").size_full().min_w(0).min_h(0).overflow_hidden().bg(/** @type {any} */ (colors).background).text_color(/** @type {any} */ (colors).foreground).child(this.panelHead());
    if (!this.root) {
      return panel.child(Message(this.error ?? "Pick a repo in Workspace, or focus a terminal inside one."))
        .when(Boolean(this.noRepo?.cwd), (el) => el.child(this.noRepoActions()));
    }
    this.rowFiles = new Map();
    const body = v_flex().id("c-body").flex_1().min_h(0).overflow_y_scrollbar().pb(8).gap(1)
      .track_focus(this.scmFocus)
      .on_key_down((/** @type {any} */ event, /** @type {any} */ cx) => this.scmKey(event, cx))
      .on_hover((hovered, cx) => {
        this.treeHovered = hovered;
        cx.notify();
      });
    if (this.part === HISTORY_PART) {
      return panel.child(body.children(this.renderSections(colors)));
    }
    body.children(this.reposGroup(colors));
    body.child(this.commitBox(colors));
    const operation = OPERATIONS[this.operation ?? ""];
    body.children(this.group(colors, "conflicts", "Merge Changes", groups.conflicts, CONFLICT_SCOPE, colors.ansi1, "merge", [
      IconButton({ id: "ga-open-conflicts", icon: "files", label: "Open Changes", size: 20, onClick: () => this.openAll(groups.conflicts, CONFLICT_SCOPE) }),
      ...(operation ? [IconButton({ id: "ga-abort", icon: "x", label: `Abort ${operation.label}…`, size: 20, disabled: this.busy, onClick: () => this.askOperation("abort") })] : []),
      IconButton({ id: "ga-resolve", icon: "check", label: "Mark All Resolved", size: 20, disabled: this.busy, onClick: (cx) => this.markResolved(groups.conflicts, cx) }),
    ]));
    body.children(this.group(colors, STAGED, "Staged Changes", groups.staged, STAGED, colors.ansi2, "check", [
      IconButton({ id: "ga-open-staged", icon: "files", label: "Open Changes", size: 20, onClick: () => this.openAll(groups.staged, STAGED) }),
      IconButton({ id: "ga-unstage", icon: "minus", label: "Unstage All Changes", size: 20, disabled: this.busy, onClick: (cx) => this.index(UNSTAGE, groups.staged, cx) }),
    ]));
    body.children(this.group(colors, "unstaged", "Changes", groups.unstaged, "unstaged", colors.ansi3, "pencil", [
      IconButton({ id: "ga-open", icon: "files", label: "Open Changes", size: 20, onClick: () => this.openAll(groups.unstaged, "unstaged") }),
      IconButton({ id: "ga-discard", icon: "discard", label: "Discard All Changes…", size: 20, disabled: this.busy, onClick: () => this.askDiscard(groups.unstaged) }),
      IconButton({ id: "ga-stage", icon: "plus", label: "Stage All Changes", size: 20, disabled: this.busy, onClick: (cx) => this.index(STAGE, groups.unstaged, cx) }),
    ]));
    if (!this.files.length && !this.loading) {
      body.child(this.cleanTree(colors));
    }
    body.children(this.graphGroup(colors));
    return panel.child(body);
  },
});
