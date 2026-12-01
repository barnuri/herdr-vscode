import { View, div } from "gpui-kit";
import { v_flex, h_flex, Input, InputState } from "gpui-base";
import { theme, shared, setShared, run, panes, spaces, exec, watchFolder, props, pickFolder, checking, window, nextCommand, closeOverlay, readTextFile } from "herdr";
import { PollPacer, stalest } from "./poll-core.js";
import {
  ctx, workspace, active, setActive, changedAt, git, findWorkspaceFile, folderRoots, loadWorkspace, rootFor,
  baseName, editWorkspaceFile, writeText, repoTop,
} from "./ws.js";
import { newWorkspace, stringifyWorkspace, workspaceName, parentOf } from "./ws-core.js";
import { parseStatus } from "./git-core.js";
import { askConfirm, confirmMethods, runAction } from "./actions.js";
import { CLIPBOARD_KEY, UNDO_DROP_KEY, pastePlan, trashTargets, dropPlan, undoDropSteps } from "./fileops-core.js";
import { logInfo, toast, logError } from "./log.js";
import { getSetting, loadSettings, setWorkspaceSettings } from "./settings.js";
import { sectionsOfFlat, layerSettings } from "./settings-core.js";
import { parseJsonc } from "./jsonc.js";
import { TEXT, Icon, IconButton, ConfirmView } from "./ui.js";
import { loadIcons } from "./icons.js";
import { showInViewer } from "./tabs.js";
import { explorerMethods } from "./explorer.js";
import { revealMethods } from "./reveal.js";
import { menuMethods, post } from "./menus.js";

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
    clip: "commandClip",
    paste: "commandPaste",
    delete: "commandDelete",
    renameFile: "commandRenameFile",
    newFile: "commandNewFile",
    newUntitled: "commandNewUntitled",
    drop: "commandDrop",
    undoDrop: "commandUndoDrop",
  };
  static KEY_COMMANDS = { undoDrop: "commandUndoDrop" };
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
      return JSON.parse(localStorage.getItem(HerdrVscodeWorkspace.KEY_RECENT) ?? "[]");
    } catch {
      return [];
    }
  }

  start(/** @type {any} */ cx) {
    this.recent = this.loadRecent();
    setShared(HerdrVscodeWorkspace.SHARED_RECENT, this.recent);
    this.cmdSeen = /** @type {any} */ (shared(HerdrVscodeWorkspace.SHARED_COMMAND))?.id ?? null;
    cx.spawn(async (/** @type {any} */ cx) => this.restoreWorkspace(cx));
    cx.timer.every(HerdrVscodeWorkspace.FOLLOW_MS, (/** @type {any} */ cx) => this.follow(cx));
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
      }
    });
  }

  // "focus" from pane.go puts the keyboard on the tree; palette entries send the others.
  keyCommand(/** @type {string} */ command, /** @type {any} */ cx) {
    if (command === "focus") {
      this.treeFocus.focus();
      return;
    }
    const handler = HerdrVscodeWorkspace.KEY_COMMANDS[/** @type {keyof typeof HerdrVscodeWorkspace.KEY_COMMANDS} */ (command)];
    if (handler) {
      cx.spawn(async (/** @type {any} */ cx) => this[handler]({}, cx));
    }
  }

  async restoreWorkspace(/** @type {any} */ cx) {
    if (localStorage.getItem(HerdrVscodeWorkspace.KEY_CLOSED) === "1") {
      cx.notify();
      return;
    }
    const ws = workspace();
    if (ws?.roots?.length && (/** @type {any} */ (ws).auto || ws.file)) {
      this.adopt(ws, cx);
      return;
    }
    // Like VS Code, the Explorer shows one folder (the focused terminal's repo) by default. A
    // workspace opens only when you open one, and comes back after a restart only with
    // explorer.restoreWorkspace on.
    await loadSettings();
    const saved = localStorage.getItem(HerdrVscodeWorkspace.KEY_FILE);
    if (saved && getSetting("explorer", "restoreWorkspace", false)) {
      await this.openFile(saved, cx);
    }
  }

  // Shows a workspace and makes it the one every herdr-vscode mod uses.
  adopt(/** @type {any} */ ws, /** @type {any} */ cx) {
    const changed = JSON.stringify(ws) !== JSON.stringify(this.ws);
    const switched = HerdrVscodeWorkspace.workspaceKey(ws) !== HerdrVscodeWorkspace.workspaceKey(this.ws);
    this.ws = ws;
    setShared(HerdrVscodeWorkspace.SHARED_WORKSPACE, ws);
    if (ws.file) {
      localStorage.setItem(HerdrVscodeWorkspace.KEY_FILE, ws.file);
    }
    localStorage.removeItem(HerdrVscodeWorkspace.KEY_CLOSED);
    if (switched) {
      this.resetForWorkspace(ws, cx);
    }
    if (changed && !checking()) {
      cx.spawn(async () => setWorkspaceSettings(await HerdrVscodeWorkspace.workspaceSettings(ws)));
    }
    if (changed) {
      this.refreshAll(cx);
    }
    cx.notify();
  }

  // Workspace settings (ST-02), as VS Code layers them: the .code-workspace file's "settings", then
  // each root's .vscode/settings.json over it. Only keys herdr-vscode knows (section.key) take effect.
  static async workspaceSettings(/** @type {any} */ ws) {
    const parse = (/** @type {string|null} */ text) => {
      try {
        return text ? sectionsOfFlat(parseJsonc(text)) : {};
      } catch {
        return {};
      }
    };
    let layered = {};
    if (ws.file) {
      const text = await readTextFile(ws.file).catch(/** @returns {null} */ () => null);
      try {
        layered = sectionsOfFlat(/** @type {any} */ (text ? parseJsonc(text) : {})?.settings);
      } catch {
        layered = {};
      }
    }
    for (const root of ws.roots ?? []) {
      const text = await readTextFile(`${root.path}/.vscode/settings.json`, { on: root.on ?? null }).catch(/** @returns {null} */ () => null);
      layered = layerSettings(layered, parse(text));
    }
    return layered;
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
    const key = HerdrVscodeWorkspace.workspaceKey(ws);
    const entry = { file: ws.file ?? null, dir: ws.file ? null : ws.dir, name: ws.name };
    /** @type {any[]} */
    const others = this.recent.filter((/** @type {any} */ recent) => HerdrVscodeWorkspace.workspaceKey(recent) !== key);
    this.recent = [entry, ...others].slice(0, HerdrVscodeWorkspace.RECENT);
    localStorage.setItem(HerdrVscodeWorkspace.KEY_RECENT, JSON.stringify(this.recent));
    setShared(HerdrVscodeWorkspace.SHARED_RECENT, this.recent);
  }

  async openFile(/** @type {any} */ file, /** @type {any} */ cx, { quiet = false } = {}) {
    try {
      const ws = await loadWorkspace(file);
      if (!quiet || JSON.stringify(ws) !== JSON.stringify(this.ws)) {
        this.adopt(ws, cx);
      }
      this.error = null;
    } catch (error) {
      logError("herdr-vscode-workspace", "workspace discovery failed", String(/** @type {any} */ (error)?.message ?? error));
      if (!quiet) {
        this.error = HerdrVscodeWorkspace.errorText(error);
      }
      cx.notify();
    }
  }

  async openDir(/** @type {any} */ dir, /** @type {any} */ cx) {
    const file = await findWorkspaceFile(dir);
    if (file && file.startsWith(`${dir}/`)) {
      return this.openFile(file, cx);
    }
    const roots = await folderRoots(dir);
    if (!roots.length) {
      return toast("herdr-vscode-workspace", { title: "No workspace there", body: "That folder has no .code-workspace file and no git repos.", level: "warning" });
    }
    this.adopt({ file: null, name: baseName(dir), dir, roots }, cx);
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
    if (!cwd || (this.ws && !this.ws.auto) || cwd === this.autoCwd) {
      return;
    }
    this.autoCwd = cwd;
    const on = ctx().focus.space?.machine ?? null;
    cx.spawn(async (/** @type {any} */ cx) => {
      const top = (await repoTop(this.tops, cwd, on).catch(/** @returns {any} */ () => null)) ?? cwd;
      if (this.autoCwd !== cwd || (this.ws && !this.ws.auto) || this.ws?.dir === top) {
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
    try {
      const { ws, lostComments } = await editWorkspaceFile(this.ws.file, op);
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
    const dir = await pickFolder({ prompt: "Open a folder holding a .code-workspace file, or a folder of repos" });
    if (dir) {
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
    this.ws = null;
    setShared(HerdrVscodeWorkspace.SHARED_WORKSPACE, null);
    setShared(HerdrVscodeWorkspace.SHARED_ACTIVE, null);
    localStorage.setItem(HerdrVscodeWorkspace.KEY_CLOSED, "1");
    cx.notify();
  }

  async commandCreate(/** @type {any} */ command, /** @type {any} */ cx) {
    try {
      const exists = await exec("test", ["-e", command.file]);
      if (exists.code === 0) {
        throw new Error(`${command.file} already exists`);
      }
      const dir = command.file.replace(/\/[^/]+$/, "");
      await writeText(command.file, stringifyWorkspace(newWorkspace(dir, command.paths)));
      await this.openFile(command.file, cx);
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

  commandTerminal(/** @type {any} */ command) {
    this.openTerminal(command.path);
  }

  commandPreview(/** @type {any} */ command) {
    showInViewer("herdr-vscode-files", { root: command.root, on: this.onFor(command.root), rel: command.rel }, baseName(command.rel));
  }

  static activeSpaceId() {
    return spaces().find((space) => space.active)?.id;
  }

  // A kept viewer of its own beside the current pane, like VS Code's Open to the Side.
  commandOpenSide(/** @type {any} */ command) {
    const space = HerdrVscodeWorkspace.activeSpaceId();
    run("pane.split", { direction: "right", mod: HerdrVscodeWorkspace.FILES_MOD, props: { mode: "view", space, fixed: true, file: { root: command.root, rel: command.rel } } });
  }

  commandFileHistory(/** @type {any} */ command) {
    const space = HerdrVscodeWorkspace.activeSpaceId();
    run("tab.new", { space, name: `History: ${baseName(command.rel)}`, mod: HerdrVscodeWorkspace.FILES_MOD, props: { mode: "view", space, fixed: true, history: "file", file: { root: command.root, rel: command.rel } } });
  }

  commandClip(/** @type {any} */ command) {
    setShared(CLIPBOARD_KEY, { path: command.path, cut: command.cut });
    logInfo(HerdrVscodeWorkspace.MOD, command.cut ? "cut" : "copy", command.path);
  }

  // Copies (cp -R) or moves (mv) the clipboard entry into the folder; replacing asks first and trashes the old one.
  // A cut entry leaves the clipboard only once it really moved, so a cancelled Replace keeps it.
  async commandPaste(/** @type {any} */ command) {
    const clip = /** @type {any} */ (shared(CLIPBOARD_KEY));
    const on = this.onFor(command.folder);
    const plan = pastePlan(clip, command.folder, (await this.listNames(command.folder, on)) ?? []);
    if (plan.skip) {
      toast("herdr-vscode-workspace", { title: "Nothing pasted", body: plan.reason, level: "info" });
      return;
    }
    const move = plan.move ? { cmd: "mv", args: ["-n", plan.source, plan.target] } : { cmd: "cp", args: ["-R", "-n", plan.source, plan.target] };
    const action = { doing: plan.move ? "Moving" : "Copying", done: `Pasted ${baseName(plan.target)}`, on, root: command.folder, steps: [move] };
    const clearCut = async () => {
      if (plan.move && /** @type {any} */ (shared(CLIPBOARD_KEY))?.path === plan.source && !(await this.pathExists(plan.source, on))) {
        setShared(CLIPBOARD_KEY, null);
      }
    };
    if (!plan.conflict) {
      await runAction(action);
      await clearCut();
      return;
    }
    this.confirmThen({
      title: `Replace ${baseName(plan.target)}?`,
      detail: `${command.folder} already has it. The old one goes to the Trash.`,
      label: "Replace",
      danger: true,
      action: { ...action, steps: [{ cmd: "trash", args: [plan.target] }, move] },
    }, clearCut);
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
    const action = { doing: copy ? "Copying" : "Moving", done: `${copy ? "Copied" : "Moved"} ${what}`, on, root: command.folder, steps };
    const record = { moves: plan.moves.map(({ from, to }) => ({ from, to })), copy, on };
    if (!plan.conflicts.length) {
      await runAction(action);
      await this.finishDrop(record, cx);
      return;
    }
    // A replaced copy can't be told from the old item it replaced, so Undo leaves it alone.
    const undoable = { ...record, moves: plan.moves.filter((move) => !(copy && move.conflict)).map(({ from, to }) => ({ from, to })) };
    const conflictNames = plan.conflicts.map((move) => baseName(move.to));
    this.confirmThen({
      title: conflictNames.length === 1 ? `Replace ${conflictNames[0]}?` : `Replace ${conflictNames.length} items?`,
      detail: `${command.folder} already has ${conflictNames.join(", ")}. The old ${conflictNames.length === 1 ? "one goes" : "ones go"} to the Trash.`,
      label: "Replace",
      danger: true,
      action: { ...action, steps: plan.moves.flatMap((move, index) => (move.conflict ? [{ cmd: "trash", args: [move.to] }, steps[index]] : [steps[index]])) },
    }, (cx) => this.finishDrop(undoable, cx));
  }

  // Keeps for Undo only the items that really landed, and selects them.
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
    setShared(UNDO_DROP_KEY, { ...record, moves: landed, at: Date.now() });
    this.selectPaths(landed.map((move) => move.to), cx);
  }

  // Undo Move / Undo Copy: moves the last drop back, or sends its copies to the Trash.
  async commandUndoDrop(/** @type {any} */ _command, /** @type {any} */ cx) {
    const record = /** @type {any} */ (shared(UNDO_DROP_KEY));
    const steps = undoDropSteps(record);
    if (!steps.length) {
      toast(HerdrVscodeWorkspace.MOD, { title: "Nothing to undo", level: "info" });
      return;
    }
    if (!record.copy) {
      for (const move of record.moves) {
        if (await this.pathExists(move.from, record.on)) {
          toast(HerdrVscodeWorkspace.MOD, { title: "Not undone", body: `${move.from} exists again.`, level: "warning" });
          return;
        }
      }
    }
    setShared(UNDO_DROP_KEY, null);
    const result = await runAction({ doing: "Undoing", done: record.copy ? "Undid Copy" : "Undid Move", on: record.on, root: parentOf(record.moves[0].from), steps });
    if (result?.code === 0 && !record.copy) {
      this.selectPaths(record.moves.map((/** @type {any} */ move) => move.from), cx);
    }
  }

  // Moves the paths to the Trash at once, with no confirm dialog (they can come back from the Trash).
  async commandDelete(/** @type {any} */ command) {
    const paths = trashTargets(command.paths ?? [command.path]);
    if (!paths.length) {
      return;
    }
    // One trash per machine: a selection can span roots on different machines.
    /** @type {Map<string|null, string[]>} */
    const byMachine = new Map();
    for (const path of paths) {
      const on = this.onFor(path);
      byMachine.set(on, [...(byMachine.get(on) ?? []), path]);
    }
    for (const [on, group] of byMachine) {
      const done = group.length === 1 ? `Moved ${baseName(group[0])} to the Trash` : `Moved ${group.length} items to the Trash`;
      await runAction({ doing: "Deleting", done, on, root: parentOf(group[0]), steps: [{ cmd: "trash", args: group }] });
    }
  }

  async commandRenameFile(/** @type {any} */ command) {
    const name = command.name;
    if (!name || name.includes("/") || name === baseName(command.path)) {
      return;
    }
    const target = `${parentOf(command.path)}/${name}`;
    const on = this.onFor(command.path);
    if (await this.pathExists(target, on)) {
      toast("herdr-vscode-workspace", { title: "Not renamed", body: `${name} already exists.`, level: "error" });
      return;
    }
    await runAction({ doing: "Renaming", done: `Renamed to ${name}`, on, root: parentOf(command.path), steps: [{ cmd: "mv", args: ["-n", command.path, target] }] });
  }

  // Creates an empty file; the name may hold folders, which are made. Never replaces an existing file.
  async commandNewFile(/** @type {any} */ command) {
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
    const result = await runAction({
      doing: "Creating", done: `Created ${rel}`, on, root: command.dir,
      steps: [{ cmd: "mkdir", args: ["-p", parentOf(target)] }, { cmd: "touch", args: [target] }],
    });
    if (result.code === 0) {
      this.commandPreview({ root: command.dir, rel });
    }
  }

  // Plus button: a new Untitled-N file in the folder, opened at once (rename it from the Explorer).
  async commandNewUntitled(/** @type {any} */ command) {
    const found = await exec("sh", ["-c", HerdrVscodeWorkspace.UNTITLED_SCRIPT, "sh", command.dir], { on: this.onFor(command.dir) }).catch(/** @returns {any} */ () => null);
    const name = found?.stdout?.trim();
    if (found?.code !== 0 || !name) {
      toast(HerdrVscodeWorkspace.MOD, { title: "Not created", body: found?.stderr?.trim() || "No free Untitled name.", level: "error" });
      return;
    }
    await this.commandNewFile({ dir: command.dir, name });
  }

  commandFinder(/** @type {any} */ command) {
    exec("open", command.reveal ? ["-R", command.path] : [command.path]).catch(() => {});
  }

  commandFetch(/** @type {any} */ command) {
    askConfirm(HerdrVscodeWorkspace.MOD, /** @type {any} */ ({
      title: `Fetch ${command.name}?`,
      detail: "Downloads new commits and branches from the remote. Your files and branches don't change.",
      label: "Fetch",
      action: { cmd: "git", args: ["fetch", "--prune"], cwd: command.path, doing: "Fetching", done: `Fetched ${command.name}`, root: command.path },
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
    // watchFolder sees this Mac only; a folder on another machine refreshes on the timer.
    if (!root || this.onFor(root)) {
      return;
    }
    cx.spawn(async (/** @type {any} */ cx) => {
      while (this.watching === root) {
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
      if (window()?.visible !== false) {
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
      const result = await git(["status", "--porcelain=v1", "-z", "-b", "--no-renames", "--untracked-files=normal"], { cwd: path, on: this.onFor(path) });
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
    this.index = new Map();
    this.refreshAll(cx);
    this.reloadOpen(cx);
    this.followActiveFile(cx, true);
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
          .child(IconButton({ id: "ws-dots", icon: "dot-files", label: this.showDots ? "Hide dotfiles" : "Show dotfiles", active: !this.showDots, size: 22, onClick: (cx) => this.toggleDots(cx) }))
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
      .child(Icon("history", 12).text_color(t.dim)).child(div().truncate().child(recent.name));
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
    const root = v_flex().id(HerdrVscodeWorkspace.MOD).size_full().min_h(0).bg(/** @type {`#${string}`} */ (t.background)).text_color(/** @type {`#${string}`} */ (t.foreground))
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
      await runAction(this.confirmSpec.action);
    } finally {
      HerdrVscodeWorkspace.markConfirmed(token);
      closeOverlay(props()?.overlay ?? this.confirmOverlay);
    }
  },
};

Object.assign(HerdrVscodeWorkspace.prototype, confirmMethods, markedConfirmMethods, explorerMethods, menuMethods, revealMethods);
export default HerdrVscodeWorkspace;
