import * as herdr from "herdr";
import { View, div } from "gpui-kit";
import { v_flex, h_flex, Input, InputState } from "gpui-base";
import { theme, shared, setShared, run, panes, spaces, exec, watchFolder, props, pickFolder, checking, window, nextCommand, closeOverlay, readTextFile } from "herdr";
import { PollPacer, stalest } from "./poll-core.js";
import {
  ctx, workspace, active, setActive, changedAt, git, findWorkspaceFile, folderRoots, loadWorkspace, rootFor,
  baseName, editWorkspaceFile, writeText, repoTop, gitStatus,
} from "./ws.js";
import { newWorkspace, stringifyWorkspace, workspaceName, parentOf, uniqueRecent, recentKey, recentDetail } from "./ws-core.js";
import { parseStatus } from "./git-core.js";
import { workspaceHealth, isGoneError, localRootPaths } from "./workspace-health-core.js";
import { askConfirm, confirmMethods, runAction } from "./actions.js";
import {
  CLIPBOARD_KEY, UNDO_DROP_KEY, pastePlans, trashTargets, dropPlan, undoDropSteps, clipPaths, journalPush, journalTop, journalPop, parseTrashMoves, renameSteps,
} from "./fileops-core.js";
import { logInfo, toast, logError } from "./log.js";
import { featureEnabled, getSetting, loadSettings, setWorkspaceSettings, setSetting } from "./settings.js";
import { readWorkspaceLayers, workspaceSources, workspaceRequests } from "./settings-core.js";
import { TEXT, Icon, IconButton, ConfirmView, viewRoot } from "./ui.js";
import { loadIcons } from "./icons.js";
import { createFileEditor, showInViewer } from "./tabs.js";
import { explorerMethods } from "./explorer.js";
import { revealMethods } from "./reveal.js";
import { menuMethods, post, KIND_NEW_FILE } from "./menus.js";
import { blockedOwnerRegistration } from "./blocked-features.js";

// Popups and dialogs post commands (shared "herdr-vscode.ws.cmd") that this panel runs, so a closing popup never drops half an action.
class HerdrVscodeWorkspace extends /** @type {any} */ (View) {
  static MOD = "herdr-vscode-workspace";
  static STATUS_MS = 10000;
  static STATUS_MAX_MS = 60000;
  // Repos read per timer pass, so a workspace of many repos cannot start many git processes at once.
  static STATUS_REPOS_PER_PASS = 4;
  static STATUS_MIN_AGE_MS = 5000;
  static RECHECK_FILE_MS = 15000;
  static FOLLOW_MS = 400;
  static REPLY_POLL_MS = 250;
  static RECENT = 10;
  static CREATED_TOAST_MS = 3000;
  static RECENT_SHOWN = 5;
  static INITIAL_WIDTH = 240;
  static NARROW_WIDTH = 160;
  static RESIZE_THRESHOLD = 4;
  static DROP_SPACE_HEIGHT = 44;
  static TRANSPARENT = "#00000000";
  // True when git ignores every changed path (build output, caches): no rescan for those.
  static async allIgnored(/** @type {any} */ root, /** @type {any} */ paths) {
    const sample = paths.slice(0, 200);
    if (!sample.length || paths.length > sample.length) {
      return false;
    }
    const result = await git(["check-ignore", ...sample], { cwd: root }).catch(/** @returns {any} */ () => null);
    if (!result || (result.code !== 0 && result.code !== 1)) {
      return false;
    }
    return result.stdout.split("\n").filter(Boolean).length === sample.length;
  }

  static NOISY_PATH = /\/(\.git|node_modules|\.next|dist)(\/|$)/;
  static NOT_A_REPO = /not a git repository/i;
  static KEY_RECENT = "recent";
  static KEY_CLOSED = "closed";
  static KEY_FILE = "file";
  // Prints the arguments that are folders; paths travel as arguments, never as script.
  static EXISTING_DIRS = 'for p; do [ -d "$p" ] && printf "%s\\n" "$p"; done; exit 0';
  static SHARED_WORKSPACE = "herdr-vscode.workspace";
  static SHARED_ACTIVE = "herdr-vscode.active";
  static SHARED_RECENT = "herdr-vscode.ws.recent";
  static SHARED_COMMAND = "herdr-vscode.ws.cmd";
  static SHARED_REPLY = "herdr-vscode.ws.reply";
  static SHARED_GIT = "herdr-vscode.git";
  // A confirm dialog runs its action in its own overlay, then adds its token here so the panel knows it ran.
  static SHARED_CONFIRMED = "herdr-vscode.ws.confirmed";
  static CONFIRMED_KEPT = 20;
  static MAX_REASONS_SHOWN = 3;
  static COMMAND_HANDLERS = {
    addFolder: "commandAddFolder",
    remove: "commandRemove",
    rename: "commandRename",
    move: "commandMove",
    pickOpen: "commandPickOpen",
    open: "commandOpen",
    close: "commandClose",
    create: "commandCreate",
    pickDir: "commandPickDir",
    pickNewFolder: "commandPickNewFolder",
    terminal: "commandTerminal",
    preview: "commandPreview",
    finder: "commandFinder",
    fetch: "commandFetch",
    openSide: "commandOpenSide",
    fileHistory: "commandFileHistory",
    findInFolder: "commandFindInFolder",
    clip: "commandClip",
    paste: "commandPaste",
    delete: "commandDelete",
    renameFile: "commandRenameFile",
    newFile: "commandNewFile",
    newFolder: "commandNewFolder",
    newUntitled: "commandNewUntitled",
    drop: "commandDrop",
    undoDrop: "commandUndoDrop",
    trust: "commandTrust",
    untrust: "commandUntrust",
  };
  // Palette entries (mod.json) and keys send these names; each runs the same action as the Explorer header button or menu.
  static KEY_COMMANDS = {
    undoDrop: "commandUndoDrop",
    collapseFolders: "commandCollapseFolders",
    revealActiveFile: "commandRevealActiveFile",
    refresh: "commandRefresh",
    newFileHere: "commandNewFileHere",
    newFolderHere: "commandNewFolderHere",
  };
  static UNDO_TOAST_MS = 6000;
  // The success toast of a file change: a click runs Undo (the shipped toast has no buttons, so the whole toast is the button).
  static undoToast() {
    return { body: "Click to undo (⌘Z)", action: { name: "herdr-vscode-workspace.undoDrop" }, timeout: HerdrVscodeWorkspace.UNDO_TOAST_MS };
  }
  // First Untitled-N name that is free in the folder given as $1.
  static UNTITLED_SCRIPT = 'n=1; while [ -e "$1/Untitled-$n" ]; do n=$((n+1)); done; printf "Untitled-%s" "$n"';
  static FILES_MOD = "herdr-vscode-files";

  static errorText(/** @type {any} */ error) {
    return String(/** @type {any} */ (error)?.message ?? error);
  }

  static workspaceKey(/** @type {any} */ ws) {
    return ws?.file ?? ws?.dir;
  }

  static workspaceTitle(/** @type {any} */ ws) {
    if (!ws) {
      return "Workspace";
    }
    return ws.file ? `${ws.name} (Workspace)` : ws.name;
  }

  static gitError(/** @type {any} */ stderr) {
    if (HerdrVscodeWorkspace.NOT_A_REPO.test(stderr)) {
      return "not a git repo";
    }
    return (stderr || "git failed").trim();
  }

  init(/** @type {any} */ given, /** @type {any} */ cx) {
    const initProps = props() ?? given ?? {};
    loadIcons(/** @type {any} */ (this), cx);
    if (initProps.confirm) {
      this.confirmSpec = initProps.confirm;
      this.confirmOverlay = initProps.overlay;
      this.confirmFocus = cx.focus_handle();
      this.confirmFocus.focus();
      return;
    }
    if (initProps.menu) {
      this.menu = initProps.menu;
      return;
    }
    // mod.open:herdr-vscode-workspace (a key) opens the workspace menu.
    if (initProps.overlay) {
      this.menu = { kind: "header" };
      return;
    }
    if (initProps.dialog) {
      this.initDialog(initProps.dialog);
      cx.timer.every(HerdrVscodeWorkspace.REPLY_POLL_MS, (/** @type {any} */ cx) => this.takeReply(cx));
      return;
    }
    this.initPanel(cx);
  }

  initPanel(/** @type {any} */ cx) {
    this.status = new Map();
    this.tops = new Map();
    this.width = HerdrVscodeWorkspace.INITIAL_WIDTH;
    this.initExplorer(cx);
    this.initReveal();
    this.filter = "";
    this.filterState = InputState.new({ placeholder: "Filter files in the workspace" });
    this.filterState.on("change", (_event, cx) => {
      this.filter = this.filterState.value().trim();
      if (this.filter) {
        this.buildIndex(cx);
      }
      cx.notify();
    });
    if (!checking()) {
      this.start(cx);
    }
  }

  /** @returns {any[]} */
  loadRecent() {
    try {
      return uniqueRecent(JSON.parse(localStorage.getItem(HerdrVscodeWorkspace.KEY_RECENT) ?? "[]"));
    } catch {
      return [];
    }
  }

  start(/** @type {any} */ cx) {
    this.recent = this.loadRecent();
    setShared(HerdrVscodeWorkspace.SHARED_RECENT, this.recent);
    setWorkspaceSettings(null);
    this.cmdSeen = /** @type {any} */ (shared(HerdrVscodeWorkspace.SHARED_COMMAND))?.id ?? null;
    cx.spawn(async (/** @type {any} */ cx) => this.restoreWorkspace(cx));
    cx.timer.every(HerdrVscodeWorkspace.FOLLOW_MS, (/** @type {any} */ cx) => {
      if (featureEnabled("explorer")) {
        this.follow(cx);
      }
    });
    this.statusPacer = new PollPacer({ baseMs: HerdrVscodeWorkspace.STATUS_MS, maxMs: HerdrVscodeWorkspace.STATUS_MAX_MS });
    this.scheduleStatus(cx);
    cx.spawn(async (/** @type {any} */ cx) => {
      for (;;) {
        this.keyCommand(await nextCommand(), cx);
      }
    });
    cx.timer.every(HerdrVscodeWorkspace.RECHECK_FILE_MS, (/** @type {any} */ cx) => {
      if (this.ws?.file) {
        this.openFile(this.ws.file, cx, { quiet: true });
      } else {
        this.refreshWorkspaceSettings(cx);
      }
      this.dropIfMissing(cx);
    });
  }

  // "focus" from pane.go puts the keyboard on the tree; palette entries send the others.
  keyCommand(/** @type {string} */ command, /** @type {any} */ cx) {
    if (command === "focus") {
      this.treeFocus.focus();
      return;
    }
    const notebook = blockedOwnerRegistration("notebooks", herdr, featureEnabled);
    if (notebook?.commands.some((item) => item.id === command)) {
      setShared("herdr-vscode.notebook.command", { id: command, at: Date.now() });
      cx.notify();
      return;
    }
    const handler = HerdrVscodeWorkspace.KEY_COMMANDS[/** @type {keyof typeof HerdrVscodeWorkspace.KEY_COMMANDS} */ (command)];
    if (handler) {
      cx.spawn(async (/** @type {any} */ cx) => this[handler]({}, cx));
    }
  }

  async restoreWorkspace(/** @type {any} */ cx) {
    const request = this.workspaceSelection.current();
    if (localStorage.getItem(HerdrVscodeWorkspace.KEY_CLOSED) === "1") {
      cx.notify();
      return;
    }
    await loadSettings();
    const ws = workspace();
    if (ws && (ws.roots?.length || ws.file) && (ws.auto || getSetting("explorer", "restoreWorkspace", false))) {
      this.adopt(ws, cx);
      return;
    }
    // Like VS Code, the Explorer shows one folder (the focused terminal's repo) by default. A
    // workspace opens only when you open one, and comes back after a restart only with
    // explorer.restoreWorkspace on.
    const saved = localStorage.getItem(HerdrVscodeWorkspace.KEY_FILE);
    if (this.workspaceSelection.isCurrent(request) && saved && getSetting("explorer", "restoreWorkspace", false)) {
      await this.openFile(saved, cx);
    }
  }

  workspaceSelection = workspaceRequests();
  settingsReads = workspaceRequests();
  /** @type {import('./settings-core.js').WorkspaceLayers|null} */
  settingsLayers = null;
  /** @type {number|null} */
  readingSettings = null;
  /** @type {number|null} */
  openingWorkspace = null;
  /** @type {number|null} */
  recheckingWorkspace = null;
  /** @type {string|null} */
  autoCwd = null;

  // Shows a workspace and makes it the one every herdr-vscode mod uses.
  adopt(/** @type {any} */ ws, /** @type {any} */ cx) {
    const changed = JSON.stringify(ws) !== JSON.stringify(this.ws);
    const switched = HerdrVscodeWorkspace.workspaceKey(ws) !== HerdrVscodeWorkspace.workspaceKey(this.ws)
      || (ws.auto && (ws.roots?.[0]?.on ?? null) !== (this.ws?.roots?.[0]?.on ?? null));
    this.ws = ws;
    setShared(HerdrVscodeWorkspace.SHARED_WORKSPACE, ws);
    if (ws.file) {
      localStorage.setItem(HerdrVscodeWorkspace.KEY_FILE, ws.file);
    }
    localStorage.removeItem(HerdrVscodeWorkspace.KEY_CLOSED);
    if (switched) {
      this.clearWorkspaceSettings();
      this.resetForWorkspace(ws, cx);
    }
    if (changed) {
      if (!switched) {
        this.settingsReads.begin();
      }
      this.refreshAll(cx);
    }
    this.refreshWorkspaceSettings(cx);
    cx.notify();
  }

  clearWorkspaceSettings() {
    this.settingsReads.begin();
    this.settingsLayers = null;
    setWorkspaceSettings(null);
  }

  refreshWorkspaceSettings(/** @type {any} */ cx) {
    const request = this.settingsReads.current();
    if (!this.ws || checking() || this.readingSettings === request) {
      return;
    }
    this.readingSettings = request;
    const sources = workspaceSources(this.ws);
    cx.spawn(async (/** @type {any} */ cx) => {
      const next = await readWorkspaceLayers(sources, this.settingsLayers, ({ path, on }) => readTextFile(path, { on }));
      if (!this.settingsReads.isCurrent(request)) {
        return;
      }
      this.readingSettings = null;
      if (JSON.stringify(next) !== JSON.stringify(this.settingsLayers)) {
        this.settingsLayers = next;
        setWorkspaceSettings(next);
        cx.notify();
      }
    });
  }

  resetForWorkspace(/** @type {any} */ ws, /** @type {any} */ cx) {
    this.entries = new Map();
    this.index = new Map();
    this.selected = null;
    this.selection = new Set();
    this.anchor = null;
    /** @type {any[]} */
    this.rowOrder = [];
    this.activeFileSeen = null;
    this.restoreOpen();
    this.reloadOpen(cx);
    this.status = new Map();
    if (!ws.auto) {
      this.remember(ws);
    }
    // The active repo belongs to the workspace you left.
    if (active()?.root && !rootFor(active().root, ws.roots)) {
      setShared(HerdrVscodeWorkspace.SHARED_ACTIVE, null);
    }
  }

  remember(/** @type {any} */ ws) {
    const entry = { file: ws.file ?? null, dir: ws.file ? null : ws.dir, name: ws.name };
    /** @type {any[]} */
    const others = this.recent.filter((/** @type {any} */ recent) => recentKey(recent) !== recentKey(entry));
    this.recent = [entry, ...others].slice(0, HerdrVscodeWorkspace.RECENT);
    localStorage.setItem(HerdrVscodeWorkspace.KEY_RECENT, JSON.stringify(this.recent));
    setShared(HerdrVscodeWorkspace.SHARED_RECENT, this.recent);
  }

  /** @param {string} file @param {any} cx @param {{quiet?: boolean, request?: number}} [options] */
  async openFile(file, cx, { quiet = false, request: existing } = {}) {
    const request = existing ?? (quiet ? this.workspaceSelection.current() : this.workspaceSelection.begin());
    if (quiet && (this.openingWorkspace !== null || this.recheckingWorkspace === request)) {
      return;
    }
    const before = this.ws;
    if (quiet) {
      this.recheckingWorkspace = request;
    } else {
      this.openingWorkspace = request;
    }
    const current = () => this.workspaceSelection.isCurrent(request) && (!quiet || this.ws === before);
    try {
      const ws = await loadWorkspace(file);
      if (!current()) {
        return;
      }
      if (!quiet || JSON.stringify(ws) !== JSON.stringify(before)) {
        this.adopt(ws, cx);
      } else {
        this.refreshWorkspaceSettings(cx);
      }
      this.error = null;
    } catch (error) {
      if (!current()) {
        return;
      }
      if (quiet && isGoneError(error)) {
        this.dropWorkspace(cx, "its .code-workspace file is gone");
        return;
      }
      if (quiet) {
        this.refreshWorkspaceSettings(cx);
      } else {
        logError("herdr-vscode-workspace", "workspace discovery failed", HerdrVscodeWorkspace.errorText(error));
        this.error = HerdrVscodeWorkspace.errorText(error);
      }
      cx.notify();
    } finally {
      if (quiet && this.recheckingWorkspace === request) this.recheckingWorkspace = null;
      if (!quiet && this.openingWorkspace === request) this.openingWorkspace = null;
    }
  }

  // Closes a workspace whose file or folders are gone from disk, like Close Workspace but without the
  // "closed" flag, so the Explorer follows the focused folder again and no view keeps the dead roots.
  dropWorkspace(/** @type {any} */ cx, /** @type {string} */ why) {
    const ws = this.ws;
    if (!ws || this.openingWorkspace !== null) {
      return;
    }
    this.workspaceSelection.begin();
    this.error = null;
    this.ws = null;
    this.clearWorkspaceSettings();
    setShared(HerdrVscodeWorkspace.SHARED_WORKSPACE, null);
    setShared(HerdrVscodeWorkspace.SHARED_ACTIVE, null);
    if (ws.file && localStorage.getItem(HerdrVscodeWorkspace.KEY_FILE) === ws.file) {
      localStorage.removeItem(HerdrVscodeWorkspace.KEY_FILE);
    }
    if (!ws.auto) {
      this.autoCwd = null;
    }
    logInfo("herdr-vscode-workspace", `workspace ${ws.name ?? ""} closed: ${why}`);
    cx.notify();
  }

  // The open workspace's local folders were deleted: drop it. Some folders left: keep it as is.
  async dropIfMissing(/** @type {any} */ cx) {
    const before = this.ws;
    const paths = localRootPaths(before);
    if (!before || !paths.length || checking() || this.checkingRoots) {
      return;
    }
    this.checkingRoots = true;
    try {
      const result = await exec("sh", ["-c", HerdrVscodeWorkspace.EXISTING_DIRS, "herdr-vscode-dirs", ...paths]).catch(() => /** @type {any} */ (null));
      if (!result || result.code !== 0 || this.ws !== before) {
        return;
      }
      const health = workspaceHealth(before, { existingDirs: new Set(String(result.stdout).split("\n").filter(Boolean)) });
      if (health.action === "drop") {
        this.dropWorkspace(cx, "its folders are gone");
      }
    } finally {
      this.checkingRoots = false;
    }
  }

  checkingRoots = false;

  async openDir(/** @type {string} */ dir, /** @type {any} */ cx) {
    const request = this.workspaceSelection.begin();
    this.openingWorkspace = request;
    try {
      const file = await findWorkspaceFile(dir);
      if (!this.workspaceSelection.isCurrent(request)) return;
      if (file && file.startsWith(`${dir}/`)) {
        await this.openFile(file, cx, { request });
        return;
      }
      const roots = await folderRoots(dir);
      if (!this.workspaceSelection.isCurrent(request)) return;
      if (!roots.length) {
        roots.push({ name: baseName(dir), path: dir });
      }
      this.adopt({ file: null, name: baseName(dir), dir, roots }, cx);
    } finally {
      if (this.openingWorkspace === request) this.openingWorkspace = null;
    }
  }

  // Focus moved to a terminal (or the terminal changed folder): a pick hands over to it.
  followFocus() {
    const focus = ctx().focus;
    // A folder picked or followed in another space does not follow you here.
    const spaceId = focus.space?.id ?? null;
    if (this.spaceId !== undefined && spaceId !== this.spaceId && active()?.root && !rootFor(active().root, this.ws?.roots ?? [])) {
      setShared(HerdrVscodeWorkspace.SHARED_ACTIVE, null);
    }
    this.spaceId = spaceId;
    /** @type {string} */
    const focusKey = `${focus.terminal ?? ""}|${focus.cwd ?? ""}`;
    if (focusKey === this.focusKey) {
      return;
    }
    const first = this.focusKey === undefined;
    /** @type {string} */
    this.focusKey = focusKey;
    const current = active();
    if (!first && focus.terminal && current?.by === "pick") {
      setShared(HerdrVscodeWorkspace.SHARED_ACTIVE, { ...current, by: "click" });
    }
  }

  // With no workspace open, the Explorer shows the focused terminal's repo (or folder).
  followActiveFolder(/** @type {any} */ cx) {
    const cwd = ctx().focus.cwd;
    const on = ctx().focus.space?.machine ?? null;
    const target = JSON.stringify([on, cwd]);
    if (!cwd || this.openingWorkspace !== null || localStorage.getItem(HerdrVscodeWorkspace.KEY_CLOSED) === "1" || (this.ws && !this.ws.auto) || target === this.autoCwd) {
      return;
    }
    this.autoCwd = target;
    const request = this.workspaceSelection.current();
    cx.spawn(async (/** @type {any} */ cx) => {
      const top = (await repoTop(this.tops, cwd, on).catch(/** @returns {any} */ () => null)) ?? cwd;
      if (!this.workspaceSelection.isCurrent(request) || this.autoCwd !== target || (this.ws && !this.ws.auto)
          || (this.ws?.dir === top && (this.ws.roots?.[0]?.on ?? null) === on)) {
        return;
      }
      this.adopt({ file: null, auto: true, name: baseName(top), dir: top, roots: [{ name: baseName(top), path: top, ...(on ? { on } : {}) }] }, cx);
    });
  }

  follow(/** @type {any} */ cx) {
    this.followReveal(cx);
    this.followFocus();
    this.followActiveFolder(cx);
    const context = ctx();
    if (context.source === "root" && active()?.root !== context.root.path) {
      setActive(context.root, "focus");
    }
    if (changedAt() !== this.seenChange) {
      this.seenChange = changedAt();
      this.index = new Map();
      this.refreshAll(cx);
      this.reloadOpen(cx);
    }
    this.takeConfirmed(cx);
    const command = /** @type {any} */ (shared(HerdrVscodeWorkspace.SHARED_COMMAND));
    if (command?.id && command.id !== this.cmdSeen) {
      this.cmdSeen = command.id;
      this.runCommand(command, cx);
    }
    const activeRoot = active()?.root ?? null;
    if (activeRoot !== this.watching) {
      this.watch(activeRoot, cx);
    }
  }

  // The machine of the workspace folder holding `path` (null: this Mac).
  onFor(/** @type {string} */ path) {
    return rootFor(path, this.ws?.roots ?? [])?.on ?? null;
  }

  async pathExists(/** @type {string} */ path, /** @type {string|null} */ on) {
    const result = await exec("test", ["-e", path], { on }).catch(/** @returns {any} */ () => null);
    return result?.code === 0;
  }

  // The names in `folder`, or null when it can't be read.
  async listNames(/** @type {string} */ folder, /** @type {string|null} */ on) {
    const listing = await exec("ls", ["-A", folder], { on }).catch(/** @returns {any} */ () => null);
    return listing?.code === 0 ? listing.stdout.split("\n").filter(Boolean) : null;
  }

  // Asks first; `onDone(cx)` runs in this panel once the dialog ran its action (it checks the result itself).
  confirmThen(/** @type {any} */ spec, /** @type {(cx: any) => Promise<void>} */ onDone) {
    const token = `${Date.now()}-${Math.random()}`;
    this.pendingConfirm = { token, onDone };
    askConfirm(HerdrVscodeWorkspace.MOD, /** @type {any} */ ({ ...spec, token }));
  }

  static confirmedTokens() {
    return /** @type {any} */ (shared(HerdrVscodeWorkspace.SHARED_CONFIRMED))?.tokens ?? [];
  }

  static markConfirmed(/** @type {string} */ token) {
    const tokens = [...HerdrVscodeWorkspace.confirmedTokens(), token].slice(-HerdrVscodeWorkspace.CONFIRMED_KEPT);
    setShared(HerdrVscodeWorkspace.SHARED_CONFIRMED, { tokens });
  }

  takeConfirmed(/** @type {any} */ cx) {
    const pending = this.pendingConfirm;
    if (!pending || !HerdrVscodeWorkspace.confirmedTokens().includes(pending.token)) {
      return;
    }
    this.pendingConfirm = null;
    cx.spawn(async (/** @type {any} */ cx) => pending.onDone(cx));
  }

  async edit(/** @type {any} */ op, /** @type {any} */ cx) {
    if (!this.ws?.file) {
      return toast("herdr-vscode-workspace", { title: "Save the workspace first", body: "This is a folder of repos, not a .code-workspace file: use Save Workspace As… in the ⋯ menu.", level: "warning" });
    }
    const request = this.workspaceSelection.current();
    try {
      const { ws, lostComments } = await editWorkspaceFile(this.ws.file, op);
      if (!this.workspaceSelection.isCurrent(request)) return;
      this.adopt(ws, cx);
      if (lostComments) {
        toast("herdr-vscode-workspace", { title: "Workspace saved", body: "Comments in the .code-workspace file were not kept.", level: "warning" });
      }
    } catch (error) {
      toast("herdr-vscode-workspace", { title: "Couldn't change the workspace", body: HerdrVscodeWorkspace.errorText(error), level: "error" });
    }
  }

  runCommand(/** @type {any} */ command, /** @type {any} */ cx) {
    const handler = HerdrVscodeWorkspace.COMMAND_HANDLERS[/** @type {keyof typeof HerdrVscodeWorkspace.COMMAND_HANDLERS} */ (command.cmd)];
    if (!handler) {
      return;
    }
    cx.spawn(async (/** @type {any} */ cx) => this[handler](command, cx));
  }

  async commandAddFolder(/** @type {any} */ _command, /** @type {any} */ cx) {
    const dir = await pickFolder({ prompt: "Add Folder to Workspace" });
    if (dir) {
      await this.edit({ type: "add", paths: [dir] }, cx);
    }
  }

  async commandRemove(/** @type {any} */ command, /** @type {any} */ cx) {
    await this.edit({ type: "remove", path: command.path }, cx);
    if (active()?.root === command.path) {
      setShared(HerdrVscodeWorkspace.SHARED_ACTIVE, null);
    }
  }

  async commandRename(/** @type {any} */ command, /** @type {any} */ cx) {
    await this.edit({ type: "rename", path: command.path, name: command.name }, cx);
  }

  async commandMove(/** @type {any} */ command, /** @type {any} */ cx) {
    if (command.to >= 0 && command.to < (this.ws?.roots.length ?? 0)) {
      await this.edit({ type: "move", path: command.path, to: command.to }, cx);
    }
  }

  async commandPickOpen(/** @type {any} */ _command, /** @type {any} */ cx) {
    const request = this.workspaceSelection.current();
    const dir = await pickFolder({ prompt: "Open a folder holding a .code-workspace file, or a folder of repos" });
    if (dir && this.workspaceSelection.isCurrent(request)) {
      await this.openDir(dir, cx);
    }
  }

  async commandOpen(/** @type {any} */ command, /** @type {any} */ cx) {
    if (command.file) {
      await this.openFile(command.file, cx);
    } else if (command.dir) {
      await this.openDir(command.dir, cx);
    }
  }

  commandClose(/** @type {any} */ _command, /** @type {any} */ cx) {
    this.workspaceSelection.begin();
    this.openingWorkspace = null;
    this.error = null;
    this.ws = null;
    this.clearWorkspaceSettings();
    setShared(HerdrVscodeWorkspace.SHARED_WORKSPACE, null);
    setShared(HerdrVscodeWorkspace.SHARED_ACTIVE, null);
    localStorage.setItem(HerdrVscodeWorkspace.KEY_CLOSED, "1");
    cx.notify();
  }

  async commandCreate(/** @type {any} */ command, /** @type {any} */ cx) {
    const request = this.workspaceSelection.current();
    try {
      const exists = await exec("test", ["-e", command.file]);
      if (exists.code === 0) {
        throw new Error(`${command.file} already exists`);
      }
      const dir = command.file.replace(/\/[^/]+$/, "");
      await writeText(command.file, stringifyWorkspace(newWorkspace(dir, command.paths)));
      if (this.workspaceSelection.isCurrent(request)) await this.openFile(command.file, cx);
      toast("herdr-vscode-workspace", /** @type {any} */ ({ title: `Created ${workspaceName(command.file)}`, body: command.file, level: "success", timeout: HerdrVscodeWorkspace.CREATED_TOAST_MS }));
    } catch (error) {
      toast("herdr-vscode-workspace", { title: "Couldn't create the workspace", body: HerdrVscodeWorkspace.errorText(error), level: "error" });
    }
  }

  async commandPickDir(/** @type {any} */ command) {
    const dir = await pickFolder({ prompt: "Where to save the .code-workspace file" });
    if (dir) {
      setShared(HerdrVscodeWorkspace.SHARED_REPLY, { id: command.id, dialog: command.dialog, dir });
    }
  }

  async commandPickNewFolder(/** @type {any} */ command) {
    const folder = await pickFolder({ prompt: "Add a folder to the new workspace" });
    if (folder) {
      setShared(HerdrVscodeWorkspace.SHARED_REPLY, { id: command.id, dialog: command.dialog, folder });
    }
  }

  commandTrust() {
    const roots = (this.ws?.roots ?? []).map((/** @type {any} */ root) => root.path);
    const trusted = getSetting("security", "trustedFolders", []);
    setSetting("security", "trustedFolders", [...new Set([.../** @type {string[]} */ (trusted), ...roots])]);
    toast("herdr-vscode-workspace", { title: "Workspace trusted", body: roots.join("\n"), level: "success" });
  }

  commandUntrust() {
    const roots = new Set((this.ws?.roots ?? []).map((/** @type {any} */ root) => root.path));
    const trusted = /** @type {string[]} */ (getSetting("security", "trustedFolders", []));
    setSetting("security", "trustedFolders", trusted.filter((root) => !roots.has(root)));
    toast("herdr-vscode-workspace", { title: "Workspace marked untrusted", level: "warning" });
  }

  commandTerminal(/** @type {any} */ command) {
    this.openTerminal(command.path);
  }

  commandPreview(/** @type {any} */ command) {
    showInViewer("herdr-vscode-files", { root: command.root, on: this.onFor(command.root), rel: command.rel }, baseName(command.rel));
  }

  commandFindInFolder(/** @type {any} */ command) {
    setShared("herdr-vscode.search.scope", { root: command.root, rel: command.rel ?? "", at: Date.now() });
    run("layout.select", { stack: "sidebar-views", child: "search" });
    run("layout.show", { id: "sidebar" });
    run("herdr-vscode-search.focus");
  }

  static activeSpaceId() {
    return spaces().find((space) => space.active)?.id;
  }

  // A kept viewer of its own beside the current pane, like VS Code's Open to the Side.
  commandOpenSide(/** @type {any} */ command) {
    const space = HerdrVscodeWorkspace.activeSpaceId();
    void createFileEditor("pane.split", { direction: "right" }, { space, fixed: true, file: { root: command.root, on: command.on ?? null, rel: command.rel } });
  }

  commandFileHistory(/** @type {any} */ command) {
    const space = HerdrVscodeWorkspace.activeSpaceId();
    void createFileEditor("tab.new", { space, name: `History: ${baseName(command.rel)}` }, { space, fixed: true, history: "file", file: { root: command.root, on: command.on ?? null, rel: command.rel } });
  }

  // Cut or copy of one or many paths (the clipboard holds them until a paste).
  commandClip(/** @type {any} */ command) {
    const paths = trashTargets(command.paths ?? [command.path]);
    setShared(CLIPBOARD_KEY, { paths, cut: Boolean(command.cut) });
    logInfo(HerdrVscodeWorkspace.MOD, command.cut ? "cut" : "copy", paths.join(", "));
  }

  // Copies (cp -R) or moves (mv) the clipboard paths into the folder; replacing asks first and trashes the old ones.
  // A cut path leaves the clipboard only once it really moved, so a cancelled Replace keeps it.
  async commandPaste(/** @type {any} */ command, /** @type {any} */ cx) {
    const clip = /** @type {any} */ (shared(CLIPBOARD_KEY));
    const on = this.onFor(command.folder);
    const plan = pastePlans(clip, command.folder, (await this.listNames(command.folder, on)) ?? []);
    if (!plan.moves.length) {
      const reasons = plan.rejected.slice(0, HerdrVscodeWorkspace.MAX_REASONS_SHOWN).map((item) => `${baseName(item.from)}: ${item.reason}`);
      toast("herdr-vscode-workspace", { title: "Nothing pasted", body: reasons.join("\n") || "The clipboard is empty.", level: "info" });
      return;
    }
    const steps = plan.moves.flatMap((move) => [
      ...(move.conflict ? [{ cmd: "trash", args: [move.to] }] : []),
      plan.move ? { cmd: "mv", args: ["-n", move.from, move.to] } : { cmd: "cp", args: ["-R", "-n", move.from, move.to] },
    ]);
    const what = plan.moves.length === 1 ? baseName(plan.moves[0].to) : `${plan.moves.length} items`;
    const action = { doing: plan.move ? "Moving" : "Copying", done: `Pasted ${what}`, on, root: command.folder, steps };
    // A replacement trashes the old destination; keep Undo to moves that did not replace anything.
    const record = { label: "Paste", copy: !plan.move, on, moves: plan.moves.filter((move) => !move.conflict).map(({ from, to }) => ({ from, to })) };
    const actionToast = record.moves.length ? HerdrVscodeWorkspace.undoToast() : undefined;
    const finish = async (/** @type {any} */ doneCx) => {
      await this.finishDrop(record, doneCx);
      await this.clearCut(plan, on);
    };
    if (!plan.conflicts.length) {
      await runAction({ ...action, toast: actionToast });
      await finish(cx);
      return;
    }
    const conflictNames = plan.conflicts.map((move) => baseName(move.to));
    this.confirmThen({
      title: conflictNames.length === 1 ? `Replace ${conflictNames[0]}?` : `Replace ${conflictNames.length} items?`,
      detail: `${command.folder} already has ${conflictNames.join(", ")}. The old ${conflictNames.length === 1 ? "one goes" : "ones go"} to the Trash.`,
      label: "Replace",
      danger: true,
      action: { ...action, toast: actionToast },
    }, finish);
  }

  // A cut paste leaves the clipboard for the paths that moved; the others stay for the next paste.
  async clearCut(/** @type {any} */ plan, /** @type {string|null} */ on) {
    const clip = /** @type {any} */ (shared(CLIPBOARD_KEY));
    if (!plan.move || !clip) {
      return;
    }
    const gone = new Set();
    for (const move of plan.moves) {
      if (!(await this.pathExists(move.from, on))) {
        gone.add(move.from);
      }
    }
    const rest = clipPaths(clip).filter((path) => !gone.has(path));
    setShared(CLIPBOARD_KEY, rest.length ? { paths: rest, cut: true } : null);
  }

  // Moves (or with ⌥, copies) dragged paths into `folder`; Finder drops always copy. Never overwrites
  // without asking once; the old items then go to the Trash.
  async commandDrop(/** @type {any} */ command, /** @type {any} */ cx) {
    const on = command.on ?? this.onFor(command.folder);
    if (command.external && on) {
      toast(HerdrVscodeWorkspace.MOD, { title: "Not copied", body: "Files from this Mac can't be dropped into a folder on another machine.", level: "warning" });
      return;
    }
    const names = await this.listNames(command.folder, on);
    if (!names) {
      toast(HerdrVscodeWorkspace.MOD, { title: "Not moved", body: `Can't read ${command.folder}.`, level: "error" });
      return;
    }
    const copy = Boolean(command.copy);
    const plan = dropPlan(command.paths, command.folder, { copy, names });
    if (plan.rejected.length) {
      const reasons = plan.rejected.slice(0, HerdrVscodeWorkspace.MAX_REASONS_SHOWN).map((item) => `${baseName(item.from)}: ${item.reason}`);
      toast(HerdrVscodeWorkspace.MOD, { title: copy ? "Not copied" : "Not moved", body: reasons.join("\n"), level: "info" });
    }
    if (!plan.moves.length) {
      return;
    }
    const steps = plan.moves.map((move) => (copy ? { cmd: "cp", args: ["-R", "-n", move.from, move.to] } : { cmd: "mv", args: ["-n", move.from, move.to] }));
    const what = plan.moves.length === 1 ? baseName(plan.moves[0].to) : `${plan.moves.length} items`;
    const action = { doing: copy ? "Copying" : "Moving", done: `${copy ? "Copied" : "Moved"} ${what}`, on, root: command.folder, steps, toast: HerdrVscodeWorkspace.undoToast() };
    const record = { label: copy ? "Copy" : "Move", moves: plan.moves.map(({ from, to }) => ({ from, to })), copy, on };
    if (!plan.conflicts.length) {
      if (getSetting("explorer", "confirmDragAndDrop", true) === false) {
        await runAction(action);
        await this.finishDrop(record, cx);
        return;
      }
      this.confirmThen({ title: `${copy ? "Copy" : "Move"} ${what}?`, detail: `Into ${command.folder}.`, label: copy ? "Copy" : "Move", action }, (/** @type {any} */ doneCx) => this.finishDrop(record, doneCx));
      return;
    }
    // A replacement trashes the old destination; keep Undo to moves that did not replace anything.
    const undoable = { ...record, moves: plan.moves.filter((move) => !move.conflict).map(({ from, to }) => ({ from, to })) };
    const conflictNames = plan.conflicts.map((move) => baseName(move.to));
    this.confirmThen({
      title: conflictNames.length === 1 ? `Replace ${conflictNames[0]}?` : `Replace ${conflictNames.length} items?`,
      detail: `${command.folder} already has ${conflictNames.join(", ")}. The old ${conflictNames.length === 1 ? "one goes" : "ones go"} to the Trash.`,
      label: "Replace",
      danger: true,
      action: { ...action, toast: undoable.moves.length ? action.toast : undefined, steps: plan.moves.flatMap((move, index) => (move.conflict ? [{ cmd: "trash", args: [move.to] }, steps[index]] : [steps[index]])) },
    }, (cx) => this.finishDrop(undoable, cx));
  }

  // Journals the items that really landed (for Undo), and selects them unless record.select is false.
  async finishDrop(/** @type {any} */ record, /** @type {any} */ cx) {
    const landed = [];
    for (const move of record.moves) {
      if (await this.pathExists(move.to, record.on) && (record.copy || !(await this.pathExists(move.from, record.on)))) {
        landed.push(move);
      }
    }
    if (!landed.length) {
      return;
    }
    setShared(UNDO_DROP_KEY, journalPush(shared(UNDO_DROP_KEY), { ...record, moves: landed, at: Date.now() }));
    if (record.select !== false) {
      this.selectPaths(landed.map((move) => move.to), cx);
    }
  }

  // Undo: reverses the newest journal entry (a move back, a copy or new file to the Trash, a trashed item back).
  async commandUndoDrop(/** @type {any} */ _command, /** @type {any} */ cx) {
    const entry = journalTop(shared(UNDO_DROP_KEY));
    const steps = undoDropSteps(entry);
    if (!entry || !steps.length) {
      toast(HerdrVscodeWorkspace.MOD, { title: "Nothing to undo", level: "info" });
      return;
    }
    if (!entry.copy) {
      for (const move of entry.moves) {
        if (await this.pathExists(move.from, entry.on)) {
          toast(HerdrVscodeWorkspace.MOD, { title: "Not undone", body: `${move.from} exists again.`, level: "warning" });
          return;
        }
      }
    }
    const first = entry.moves[0];
    const result = await runAction({ doing: "Undoing", done: `Undid ${entry.label ?? (entry.copy ? "Copy" : "Move")}`, on: entry.on, root: parentOf(first.from ?? first.to), steps });
    if (result?.code === 0) {
      setShared(UNDO_DROP_KEY, journalPop(shared(UNDO_DROP_KEY)));
      if (!entry.copy) {
        this.selectPaths(entry.moves.map((/** @type {any} */ move) => move.from), cx);
      }
    }
  }

  // Moves the paths to the Trash, one machine at a time. With explorer.confirmDelete on, each group asks first.
  // Undo moves them back from the Trash.
  async commandDelete(/** @type {any} */ command, /** @type {any} */ cx) {
    const paths = trashTargets(command.paths ?? [command.path]);
    if (!paths.length) {
      return;
    }
    // One trash per machine: a selection can span roots on different machines.
    const on = this.onFor(paths[0]);
    const group = paths.filter((path) => this.onFor(path) === on);
    const rest = paths.filter((path) => this.onFor(path) !== on);
    const done = group.length === 1 ? `Moved ${baseName(group[0])} to the Trash` : `Moved ${group.length} items to the Trash`;
    // trash -v prints each item's new place in the Trash (macOS, this Mac only); a remote trash runs without it.
    const action = { doing: "Deleting", done, on, root: parentOf(group[0]), steps: [{ cmd: "trash", args: ["-v", ...group] }], toast: on ? undefined : HerdrVscodeWorkspace.undoToast() };
    const finish = async (/** @type {any} */ doneCx) => {
      await this.finishTrash(on, group, this.confirmResult, doneCx);
      if (rest.length) {
        await this.commandDelete({ ...command, paths: rest }, doneCx);
      }
    };
    if (getSetting("explorer", "confirmDelete", true) === false) {
      this.confirmResult = await runAction(action);
      return finish(cx);
    }
    this.confirmThen({ title: group.length === 1 ? `Move ${baseName(group[0])} to the Trash?` : `Move ${group.length} items to the Trash?`, detail: `From ${parentOf(group[0])}.`, label: "Move to Trash", danger: true, action }, finish);
  }

  // Journals what the trash moved (for Undo), then drops the removed paths from the tree.
  async finishTrash(/** @type {string|null} */ on, /** @type {string[]} */ group, /** @type {any} */ result, /** @type {any} */ cx) {
    const moves = parseTrashMoves(result?.stdout, group);
    if (moves.length) {
      await this.finishDrop({ label: "Delete", copy: false, on, moves, select: false }, cx);
    }
    if (result?.code === 0) {
      this.pruneSelection(group);
      for (const path of group) {
        const root = rootFor(path, this.ws?.roots ?? []);
        if (root) {
          this.index.delete(root.path);
        }
      }
    }
  }

  async commandRenameFile(/** @type {any} */ command, /** @type {any} */ cx) {
    const name = command.name;
    if (!name || name.includes("/") || name === baseName(command.path)) {
      return;
    }
    const target = `${parentOf(command.path)}/${name}`;
    const on = this.onFor(command.path);
    const caseOnly = baseName(command.path).toLowerCase() === name.toLowerCase();
    if (!caseOnly && await this.pathExists(target, on)) {
      toast("herdr-vscode-workspace", { title: "Not renamed", body: `${name} already exists.`, level: "error" });
      return;
    }
    const moves = [{ from: command.path, to: target }];
    const result = await runAction({ doing: "Renaming", done: `Renamed to ${name}`, on, root: parentOf(command.path), steps: renameSteps(command.path, name), toast: HerdrVscodeWorkspace.undoToast() });
    if (result?.code === 0) {
      this.pruneSelection([command.path]);
      const root = rootFor(command.path, this.ws?.roots ?? []);
      if (root) {
        this.index.delete(root.path);
      }
    }
    await this.finishDrop({ label: "Rename", copy: false, on, moves, select: false }, cx);
  }

  // Creates an empty file; the name may hold folders, which are made. Never replaces an existing file.
  async commandNewFile(/** @type {any} */ command, /** @type {any} */ cx) {
    const rel = (command.name ?? "").trim();
    const parts = rel.split("/");
    if (!rel || rel.startsWith("/") || rel.endsWith("/") || parts.some((/** @type {any} */ part) => part === "" || part === "." || part === "..")) {
      toast(HerdrVscodeWorkspace.MOD, { title: "Not created", body: "Enter a file name, such as file.ts or folder/file.ts.", level: "error" });
      return;
    }
    const target = `${command.dir}/${rel}`;
    const on = this.onFor(command.dir);
    if (await this.pathExists(target, on)) {
      toast(HerdrVscodeWorkspace.MOD, { title: "Not created", body: `${rel} already exists.`, level: "error" });
      return;
    }
    let outer = target;
    for (let index = 0; index < parts.length; index++) {
      const candidate = `${command.dir}/${parts.slice(0, index + 1).join("/")}`;
      if (!(await this.pathExists(candidate, on))) {
        outer = candidate;
        break;
      }
    }
    const result = await runAction({
      doing: "Creating", done: `Created ${rel}`, on, root: command.dir,
      steps: [{ cmd: "mkdir", args: ["-p", parentOf(target)] }, { cmd: "touch", args: [target] }],
      toast: HerdrVscodeWorkspace.undoToast(),
    });
    if (result.code === 0) {
      // Undo trashes the outermost path created by this operation.
      await this.finishDrop({ label: "New File", copy: true, on, moves: [{ to: outer }], select: false }, cx);
      this.commandPreview({ root: command.dir, rel });
    }
  }

  // Creates an empty folder, with optional parent folders; Undo trashes the outermost folder it made.
  async commandNewFolder(/** @type {any} */ command, /** @type {any} */ cx) {
    const rel = (command.name ?? "").trim();
    const parts = rel.split("/");
    if (!rel || rel.startsWith("/") || rel.endsWith("/") || parts.some((/** @type {string} */ part) => part === "" || part === "." || part === "..")) {
      toast(HerdrVscodeWorkspace.MOD, { title: "Not created", body: "Enter a folder name, such as folder/subfolder.", level: "error" });
      return;
    }
    const target = `${command.dir}/${rel}`;
    const on = this.onFor(command.dir);
    if (await this.pathExists(target, on)) {
      toast(HerdrVscodeWorkspace.MOD, { title: "Not created", body: `${rel} already exists.`, level: "error" });
      return;
    }
    let outer = target;
    for (let index = 0; index < parts.length; index++) {
      const candidate = `${command.dir}/${parts.slice(0, index + 1).join("/")}`;
      if (!(await this.pathExists(candidate, on))) {
        outer = candidate;
        break;
      }
    }
    const result = await runAction({ doing: "Creating", done: `Created ${rel}`, on, root: command.dir, steps: [{ cmd: "mkdir", args: ["-p", target] }], toast: HerdrVscodeWorkspace.undoToast() });
    if (result.code === 0) {
      await this.finishDrop({ label: "New Folder", copy: true, on, moves: [{ to: outer }], select: false }, cx);
    }
  }

  commandCollapseFolders(/** @type {any} */ _command, /** @type {any} */ cx) {
    this.collapseAll(cx);
  }

  commandRevealActiveFile(/** @type {any} */ _command, /** @type {any} */ cx) {
    this.revealActiveFile(cx);
  }

  commandRefresh(/** @type {any} */ _command, /** @type {any} */ cx) {
    this.refreshEverything(cx);
  }

  // Palette New File / New Folder: the name dialog for the first folder of the workspace (the Explorer header's + target).
  commandNewFileHere(/** @type {any} */ _command) {
    const root = this.ws?.roots?.[0];
    if (root) {
      this.openDialog({ kind: KIND_NEW_FILE, dir: root.path });
    }
  }

  commandNewFolderHere(/** @type {any} */ _command) {
    const root = this.ws?.roots?.[0];
    if (root) {
      this.openDialog({ kind: "newFolder", dir: root.path });
    }
  }

  // Plus button: a new Untitled-N file in the folder, opened at once (rename it from the Explorer).
  async commandNewUntitled(/** @type {any} */ command, /** @type {any} */ cx) {
    const found = await exec("sh", ["-c", HerdrVscodeWorkspace.UNTITLED_SCRIPT, "sh", command.dir], { on: this.onFor(command.dir) }).catch(/** @returns {any} */ () => null);
    const name = found?.stdout?.trim();
    if (found?.code !== 0 || !name) {
      toast(HerdrVscodeWorkspace.MOD, { title: "Not created", body: found?.stderr?.trim() || "No free Untitled name.", level: "error" });
      return;
    }
    await this.commandNewFile({ dir: command.dir, name }, cx);
  }

  commandFinder(/** @type {any} */ command) {
    if (this.onFor(command.path)) {
      toast(HerdrVscodeWorkspace.MOD, { title: "Not revealed", body: "Reveal in Finder is available only for folders on this Mac.", level: "info" });
      return;
    }
    exec("open", command.reveal ? ["-R", command.path] : [command.path]).catch(() => {});
  }

  commandFetch(/** @type {any} */ command) {
    askConfirm(HerdrVscodeWorkspace.MOD, /** @type {any} */ ({
      title: `Fetch ${command.name}?`,
      detail: "Downloads new commits and branches from the remote. Your files and branches don't change.",
      label: "Fetch",
      action: { cmd: "git", args: ["fetch", "--prune"], cwd: command.path, on: this.onFor(command.path), doing: "Fetching", done: `Fetched ${command.name}`, root: command.path },
    }));
  }

  // A terminal already in that folder (its tab selected), else a new tab there.
  openTerminal(/** @type {any} */ path) {
    const inside = (/** @type {any} */ pane) => pane.terminal && pane.cwd && (pane.cwd === path || pane.cwd.startsWith(`${path}/`));
    const pane = panes().find(inside);
    if (!pane) {
      run("tab.new", { folder: path, name: baseName(path), space: spaces().find((space) => space.active)?.id });
      return;
    }
    run("tab.select", { id: pane.tab });
    run("pane.focus", { pane: pane.pane });
  }

  // Only the active repo is watched (recursive watches on eight node_modules-heavy repos wake
  // on every install); the rest refresh on the timer.
  watch(/** @type {any} */ root, /** @type {any} */ cx) {
    this.watcher?.cancel?.();
    this.watching = root;
    if (!featureEnabled("explorer")) {
      return;
    }
    // watchFolder sees this Mac only; a folder on another machine refreshes on the timer.
    if (!root || this.onFor(root)) {
      return;
    }
    cx.spawn(async (/** @type {any} */ cx) => {
      while (this.watching === root && featureEnabled("explorer")) {
        let paths;
        try {
          this.watcher = watchFolder(root);
          paths = await this.watcher;
        } catch {
          return;
        }
        if (paths.length && paths.every((path) => HerdrVscodeWorkspace.NOISY_PATH.test(path))) {
          continue;
        }
        if (await HerdrVscodeWorkspace.allIgnored(root, paths)) {
          continue;
        }
        if (this.watching !== root) {
          return;
        }
        this.index.delete(root);
        this.refreshOne(root, cx);
        this.reloadOpen(cx);
      }
    });
  }

  // One timer chain: the next pass backs off while no repo changed. A hidden window reads nothing.
  scheduleStatus(/** @type {any} */ cx) {
    cx.timer.after(this.statusPacer.nextMs(), (/** @type {any} */ cx) => {
      if (featureEnabled("explorer") && window()?.visible !== false) {
        this.statusPacer.note({ changed: Boolean(this.statusChanged), tookMs: 0 });
        this.statusChanged = false;
        this.refreshStale(cx);
        this.reloadOpen(cx);
      }
      this.scheduleStatus(cx);
    });
  }

  // The timer's pass: the stalest few repos only.
  refreshStale(/** @type {any} */ cx) {
    this.statusFetchedAt ??= new Map();
    const paths = (this.ws?.roots ?? []).map((/** @type {any} */ root) => root.path);
    const due = stalest(paths, this.statusFetchedAt, Date.now(), HerdrVscodeWorkspace.STATUS_REPOS_PER_PASS, HerdrVscodeWorkspace.STATUS_MIN_AGE_MS);
    for (const path of due) {
      this.statusFetchedAt.set(path, Date.now());
      this.refreshOne(path, cx);
    }
  }

  // Every repo now (a click, a workspace change): also resets the timer to its base rate.
  refreshAll(/** @type {any} */ cx) {
    this.statusPacer?.reset();
    this.statusFetchedAt ??= new Map();
    for (const root of this.ws?.roots ?? []) {
      this.statusFetchedAt.set(root.path, Date.now());
      this.refreshOne(root.path, cx);
    }
  }

  async readStatus(/** @type {any} */ path) {
    try {
      const result = await gitStatus(path, ["status", "--porcelain=v1", "-z", "-b", "--no-renames", "--untracked-files=normal"], { on: this.onFor(path) });
      return result.code === 0 ? parseStatus(result.stdout) : { error: HerdrVscodeWorkspace.gitError(result.stderr) };
    } catch (error) {
      logError("herdr-vscode-workspace", "file op failed", String(/** @type {any} */ (error)?.message ?? error));
      return { error: HerdrVscodeWorkspace.errorText(error) };
    }
  }

  refreshOne(/** @type {any} */ path, /** @type {any} */ cx) {
    this.loading ??= new Set();
    if (this.loading.has(path)) {
      return;
    }
    this.loading.add(path);
    cx.spawn(async (/** @type {any} */ cx) => {
      let next;
      try {
        next = await this.readStatus(path);
      } finally {
        this.loading.delete(path);
      }
      if (JSON.stringify(this.status.get(path)) === JSON.stringify(next)) {
        return;
      }
      this.status.set(path, next);
      this.statusChanged = true;
      this.publishSummary();
      cx.notify();
    });
  }

  // A small summary other mods may show (herdr-vscode-status, herdr-vscode-ci).
  publishSummary() {
    /** @type {Record<string, any>} */
    const summary = {};
    for (const [path, status] of this.status) {
      summary[path] = status.error
        ? { error: status.error }
        : { branch: status.branch, ahead: status.ahead, behind: status.behind, changed: status.changed, conflicts: status.conflicts };
    }
    setShared(HerdrVscodeWorkspace.SHARED_GIT, summary);
  }

  refreshEverything(/** @type {any} */ cx) {
    if (this.ws?.file) {
      this.openFile(this.ws.file, cx, { quiet: true });
    } else {
      this.refreshWorkspaceSettings(cx);
    }
    this.index = new Map();
    this.refreshAll(cx);
    this.reloadOpen(cx);
  }

  resize(/** @type {any} */ size, /** @type {any} */ cx) {
    if (Math.abs(size.width - this.width) <= HerdrVscodeWorkspace.RESIZE_THRESHOLD) {
      return;
    }
    this.width = size.width;
    cx.notify();
  }

  panelHeader(/** @type {any} */ t, /** @type {any} */ narrow) {
    const ws = this.ws;
    return h_flex().id("ws-head").h(36).flex_none().pl(narrow ? 0 : 12).pr(narrow ? 0 : 6).gap(2).items_center().border_b(1).border_color(t.border)
      .when(narrow, (el) => el.justify_center().child(Icon("layers", 13)))
      .when(!narrow, (el) => el
        .child(Icon("layers", 13).text_color(t.dim))
        .child(div().flex_1().min_w(0).pl(6).truncate().font_medium().text_size(TEXT.body).child(HerdrVscodeWorkspace.workspaceTitle(ws)))
        .when(Boolean(ws), (row) => row
          .child(IconButton({ id: "ws-add", icon: "plus", label: "New File", size: 22, onClick: () => post({ cmd: "newUntitled", dir: ws.roots[0]?.path }) }))
          .child(IconButton({ id: "ws-dots", icon: "dot-files", label: this.showDots() ? "Hide dotfiles" : "Show dotfiles", active: !this.showDots(), size: 22, onClick: (cx) => this.toggleDots(cx) }))
          .child(IconButton({ id: "ws-collapse", icon: "collapse", label: "Collapse Folders", size: 22, onClick: (cx) => this.collapseAll(cx) }))
          .child(IconButton({ id: "ws-refresh", icon: "refresh", label: "Refresh", size: 22, spinning: (this.loading?.size ?? 0) > 0, onClick: (cx) => this.refreshEverything(cx) })))
        .child(IconButton({ id: "ws-more", icon: "more", label: "Workspace…", size: 22, onClick: () => this.openMenu({ kind: "header" }) })));
  }

  filterBox(/** @type {any} */ t) {
    return h_flex().h(34).flex_none().px(8).items_center()
      .child(h_flex().flex_1().h(26).px(8).gap(6).items_center().rounded(6).border_1().border_color(t.border).bg(t.input ?? t.background)
        .child(Icon("search", 12).text_color(t.dim))
        .child(Input.new(this.filterState).flex_1().h(24).text_size(TEXT.small)));
  }

  actionButton(/** @type {any} */ t, /** @type {any} */ id, /** @type {any} */ icon, /** @type {any} */ label, /** @type {any} */ onClick) {
    return h_flex().id(id).h(26).px(8).gap(6).items_center().rounded(6).bg(t.raised).cursor_pointer().hover((style) => style.bg(t.hover)).text_size(TEXT.small)
      .on_click(onClick).child(Icon(icon, 13)).child(label);
  }

  recentRow(/** @type {any} */ t, /** @type {any} */ recent) {
    const location = recent.file ?? recent.dir;
    return h_flex().id(`rc-${location}`).h(24).px(8).gap(6).items_center().rounded(6).cursor_pointer().hover((style) => style.bg(t.hover))
      .text_size(TEXT.small).tooltip(location).on_click(() => post({ cmd: "open", file: recent.file, dir: recent.dir }))
      .child(Icon("history", 12).text_color(t.dim)).child(div().flex_1().min_w(0).truncate().child(recent.name))
      .child(div().min_w(0).truncate().text_size(TEXT.caption).text_color(t.dim).child(recentDetail(recent)));
  }

  noWorkspace(/** @type {any} */ t) {
    const recent = (this.recent ?? []).slice(0, HerdrVscodeWorkspace.RECENT_SHOWN);
    return v_flex().px(12).py(6).gap(6)
      .child(div().text_size(TEXT.small).text_color(t.dim).whitespace_normal().child("No workspace open."))
      .child(this.actionButton(t, "ws-open", "folder", "Open Workspace…", () => post({ cmd: "pickOpen" })))
      .child(this.actionButton(t, "ws-new", "layers", "New Workspace…", () => this.openDialog({ kind: "new" })))
      .when(recent.length > 0, (el) => el.child(div().pt(4).text_size(TEXT.caption).text_color(t.dim).child("RECENT")))
      .children(recent.map((/** @type {any} */ entry) => this.recentRow(t, entry)));
  }

  narrowRoots(/** @type {any} */ t, /** @type {any} */ ws) {
    return ws.roots.map((/** @type {any} */ root) => div().id(`n-${root.path}`).h(30).flex().items_center().justify_center().cursor_pointer()
      .bg(active()?.root === root.path ? t.selected : HerdrVscodeWorkspace.TRANSPARENT).tooltip(root.name)
      .on_click((_event, cx) => {
        setActive(root, "pick");
        cx.notify();
      })
      .child(Icon("folder", 15).text_color(t.muted)));
  }

  fillBody(/** @type {any} */ t, /** @type {any} */ body, /** @type {any} */ narrow) {
    const ws = this.ws;
    if (!ws) {
      if (!narrow) {
        body.child(this.noWorkspace(t));
      }
      return;
    }
    if (narrow) {
      body.children(this.narrowRoots(t, ws));
      return;
    }
    if (!ws.roots.length) {
      body.child(div().px(16).py(6).text_size(TEXT.small).text_color(t.dim).child("No folders. Use + to add one."));
    }
    if (this.filter) {
      body.children(this.filterRows(t, this.filter));
      return;
    }
    body.children(this.explorerRows(t));
    body.child(div().id("ws-drop-space").flex_1().min_h(HerdrVscodeWorkspace.DROP_SPACE_HEIGHT)
      .on_mouse_move((event, cx) => this.dragOver(this.emptyAreaTarget(), event, cx))
      .on_drop((event) => this.dropFromFinder(event.paths, this.emptyAreaTarget())));
  }

  renderPanel() {
    const t = theme();
    const narrow = this.width < HerdrVscodeWorkspace.NARROW_WIDTH;
    const root = viewRoot(HerdrVscodeWorkspace.MOD, "Explorer").size_full().min_h(0).bg(/** @type {`#${string}`} */ (t.background)).text_color(/** @type {`#${string}`} */ (t.foreground))
      .on_size_change((size, cx) => this.resize(size, cx))
      .on_mouse_up("left", () => {
        this.drag = null;
      })
      .on_window_mouse_move((event, cx) => this.dragWindowMove(event, cx))
      .on_window_mouse_up("left", (event, cx) => this.dragWindowUp(event, cx))
      .on_mouse_down_out((_event, cx) => this.cancelDrag(cx));
    root.child(this.panelHeader(t, narrow));
    if (this.ws && !narrow) {
      root.child(this.filterBox(t));
    }
    const body = v_flex().id("ws-body").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.bodyScroll).pb(6)
      .track_focus(this.treeFocus)
      .on_key_down((event, cx) => this.treeKeyDown(event, cx))
      .on_hover((hovered, cx) => {
        this.treeHovered = hovered;
        if (!hovered) {
          this.clearDropTarget(cx);
        }
        cx.notify();
      });
    if (this.error) {
      body.child(div().px(16).py(6).text_size(TEXT.small).text_color(/** @type {`#${string}`} */ (t.ansi1)).whitespace_normal().child(this.error));
    }
    const settingsErrors = new Map([this.settingsLayers?.window, ...(this.settingsLayers?.folders ?? [])]
      .filter((entry) => entry?.error).map((entry) => [JSON.stringify(entry?.source), entry]));
    for (const entry of settingsErrors.values()) {
      if (!entry) continue;
      const { source, error, layer } = entry;
      const location = source.on ? `${source.on}:${source.path}` : source.path;
      body.child(div().px(16).py(6).text_size(TEXT.small).text_color(/** @type {`#${string}`} */ (t.ansi1)).whitespace_normal()
        .child(`Fix workspace settings in ${location}: ${error}. ${layer ? "Using the last valid settings." : "No settings loaded from this file."}`));
    }
    this.fillBody(t, body, narrow);
    this.scrollToReveal(this.error ? 1 : 0);
    return root.child(body);
  }

  render(/** @type {any} */ cx) {
    if (this.confirmSpec) {
      return ConfirmView(this);
    }
    if (this.menu) {
      return this.renderMenu();
    }
    if (this.dlg) {
      return this.renderDialog(cx);
    }
    return this.renderPanel();
  }
}

// A confirm opened by confirmThen marks its token once its action ran, before the dialog closes.
const markedConfirmMethods = {
  /** @param {any} cx @this {any} */
  async confirmYes(cx) {
    const token = this.confirmSpec?.token;
    if (!token) {
      return confirmMethods.confirmYes.call(this, cx);
    }
    if (this.confirmBusy) {
      return;
    }
    this.confirmBusy = true;
    cx.notify();
    try {
      this.confirmResult = await runAction(this.confirmSpec.action);
    } finally {
      HerdrVscodeWorkspace.markConfirmed(token);
      closeOverlay(props()?.overlay ?? this.confirmOverlay);
    }
  },
};

Object.assign(HerdrVscodeWorkspace.prototype, confirmMethods, markedConfirmMethods, explorerMethods, menuMethods, revealMethods);
export default HerdrVscodeWorkspace;
