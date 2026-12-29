import { agentLaunchArgs, agentSessions, agentSlashCommand, aiReviewPrompt, sessionHistory } from "/shared/ai-core.js";
import { READ, parseStatus } from "/shared/git-core.js";
import { WEB_ACTIVITY_BAR, activityButtonOf, clickActivity, commandForKey, initialShell, resizeShell, restoreActivity, showFile, showPanelView, togglePanel, toggleSidebar, toggleTerminal } from "/shared/web-shell-core.js";
import { activityModel, activityPrefs, orderActivity, panelLayoutModel } from "/shared/web-mods-core.js";
import { streamPath } from "/shared/web-terminal-core.js";
import { createEditorGroupsVm, diffTab } from "/shared/web-views-core.js";
import { LAYOUT_THEME, overrideCssVars, pickThemeName, themeFromCssVars, xtermTheme } from "/shared/web-theme-core.js";
import { UNTITLED_COUNTER_KEY, UNTITLED_PREFIX, nextUntitledNumber } from "/shared/untitled-core.js";
import { connectWsHost } from "./host-ws.js";
import { PENDING_BADGE_KEY } from "/shared/pending-web-core.js";
import { createPendingVm } from "/shared/web-view-models.js";
import { fileIcon, icon, setIconThemeSource } from "./icons.js";
import { captureBrowserHandoff, viewById as indexedViewById } from "./views/index.js";
import { SETTINGS_PATH_KEY, canOpenHostPath } from "./views/settings.js";
import { mountKeyboardShortcuts } from "./views/quick-open.js";
import { mountDiffTab, OPEN_DIFF_EVENT } from "./views/scm.js";

const POLL_LIST_MS = 2000;
const TERMINAL_RECONNECT_DELAYS = [500, 1000, 2000, 4000];
const mac = /Mac/u.test(navigator.platform);
// The Keyboard Shortcuts editor view lives here, next to the commands it lists.
const SHORTCUTS_VIEW = Object.freeze({ id: "keyboard-shortcuts", title: "Keyboard Shortcuts", icon: "search", area: "editor", mount: mountKeyboardShortcuts });
// The Chat sidebar view lists the agent sessions among the terminals and shows the transcript of one.
const CHAT_VIEW = Object.freeze({ id: "chat", title: "Chat", icon: "sparkles", area: "activity", mount: (target) => mountChat(target) });
const shellViews = Object.freeze({ [SHORTCUTS_VIEW.id]: SHORTCUTS_VIEW, [CHAT_VIEW.id]: CHAT_VIEW });
const viewById = (id) => shellViews[id] ?? indexedViewById(id);
// The Browser view is an editor tab in views/index.js, with the CI icon: the bar shows its own icon.
const BAR_ICONS = Object.freeze({ browser: "globe" });
const isCompact = () => matchMedia("(max-width: 720px)").matches;
const setViewportHeight = () => document.documentElement.style.setProperty("--vh", `${window.innerHeight * 0.01}px`);
const element = (id) => /** @type {HTMLElement} */ (document.getElementById(id));
setViewportHeight();
window.visualViewport?.addEventListener("resize", setViewportHeight);
window.addEventListener("resize", setViewportHeight);
const connectionListeners = new Set();
let connection = { state: "connected", attempt: 0, delay: 0 };
let reconnectHost = () => {};
const publishConnection = (next) => {
  connection = next;
  for (const listener of connectionListeners) listener(connection);
};
const socketProtocol = location.protocol === "https:" ? "wss:" : "ws:";
const socketUrl = `${socketProtocol}//${location.host}/rpc`;
const connectHost = () => connectWsHost(socketUrl, {
  notify: (note) => {
    if (note.action === "reload") {
      status = note.body;
      void renderChrome();
    } else {
      console.log(note);
    }
  },
  connection: publishConnection,
  settings: () => applyTheme(),
  openFile: (path, line) => openHostFile(path, line),
});
const host = await connectHost();
reconnectHost = () => host.reconnect();

// Theme: the layout's dark / light theme, the OS scheme and the preferred themes when window.autoDetectColorScheme
// is on, and workbench.colorCustomizations on top as inline variables. The values live in /theme.css.
const colorScheme = matchMedia("(prefers-color-scheme: dark)");
const themeRoot = document.documentElement;
let appliedOverrides = [];
let retheme = () => {};
function applyTheme() {
  const windowSettings = {
    autoDetect: host.settings.get("window", "autoDetectColorScheme", false),
    preferredDark: host.settings.get("window", "preferredDarkColorTheme", ""),
    preferredLight: host.settings.get("window", "preferredLightColorTheme", ""),
  };
  themeRoot.dataset.theme = pickThemeName(windowSettings, colorScheme.matches);
  // A name theme.css has no block for leaves the variables empty: fall back to the layout's dark theme.
  if (!getComputedStyle(themeRoot).getPropertyValue("--bg").trim()) { themeRoot.dataset.theme = LAYOUT_THEME.dark; }
  // The next load paints this theme before the module runs (the head script in index.html).
  try { localStorage.setItem("herdr-vscode.theme", themeRoot.dataset.theme); } catch {}
  for (const name of appliedOverrides) { themeRoot.style.removeProperty(name); }
  const overrides = overrideCssVars(host.settings.get("workbench", "colorCustomizations", {}));
  for (const [name, value] of Object.entries(overrides)) { themeRoot.style.setProperty(name, value); }
  appliedOverrides = Object.keys(overrides);
  retheme();
}
applyTheme();
colorScheme.addEventListener("change", applyTheme);
const rpc = (method, params = {}) => host.call(method.replace(/^terminals\./u, "webterm."), params);
let wasCompact = isCompact();
let shell = initialShell(wasCompact);
window.addEventListener("resize", () => {
  const compact = isCompact();
  const next = resizeShell(shell, wasCompact, compact);
  wasCompact = compact;
  if (next !== shell) { update(next); }
});
let terminals = [];
let active = null;
let terminalSocket = null;
let terminalReconnectAttempt = 0;
let terminalReconnectTimer = 0;
let status = "";
let sidebarDispose = null;
let panelDispose = null;
let titlebarDispose = null;
let statusDispose = null;
let mountVersion = 0;
let root = null;
let quickOpenSeed = "";
let quickOpenDispose = null;
let quickOpenRestore = null;

// @ts-ignore -- xterm.js loads as a global from the CDN script tag
const terminalTheme = () => xtermTheme(themeFromCssVars((name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()));
const terminalFontFamily = () => host.settings.get("editor", "fontFamily", "") || undefined;
const terminalFontSize = () => Number(host.settings.get("editor", "fontSize", 13)) || 13;
const textEncoder = new TextEncoder();
const term = new window.Terminal({
  allowProposedApi: false,
  convertEol: false,
  cursorBlink: true,
  fontFamily: terminalFontFamily(),
  fontSize: terminalFontSize(),
  lineHeight: 1,
  scrollback: 5000,
  theme: terminalTheme(),
});
// @ts-ignore -- addon-fit loads as a global from the CDN script tag
const fitAddon = new window.FitAddon.FitAddon();
term.loadAddon(fitAddon);
const terminalElement = element("terminal-host");
const terminalList = element("terminal-list");
const editorBody = element("editor-body");
term.open(terminalElement);

function fitTerminal() {
  if (terminalElement.hidden || !terminalElement.clientWidth || !terminalElement.clientHeight) { return; }
  fitAddon.fit();
}

retheme = () => {
  term.options.theme = terminalTheme();
  term.options.fontFamily = terminalFontFamily();
  term.options.fontSize = terminalFontSize();
  requestAnimationFrame(fitTerminal);
};

const terminalResizeObserver = new ResizeObserver(() => {
  fitTerminal();
  terminalList.classList.toggle("icon-only", terminalList.clientWidth > 0 && terminalList.clientWidth < 90);
});
terminalResizeObserver.observe(terminalElement);
terminalResizeObserver.observe(terminalList);

const editorGroups = createEditorGroupsVm(host);
setIconThemeSource(() => host.settings.get("icons", "theme", "vscode-icons"));

function createElement(tag, className = "", text = "") {
  const node = document.createElement(tag);
  if (className) { node.className = className; }
  if (text) { node.textContent = text; }
  return node;
}

function dispose(callback) {
  if (typeof callback === "function") { callback(); }
  return null;
}

// Editor groups. Group 0 takes the #tabs and #editor-body elements of the page, group 1 gets its own.
// Every group has a tab strip, a body, its own files object and a focus state.
const TAB_DRAG_TYPE = "application/x-herdr-tab";
const groupsElement = createElement("div", "editor-groups");
const groupViews = [element("tabs"), null].map((existingTabs, index) => {
  const tabsEl = existingTabs ?? createElement("div", "tabs");
  tabsEl.setAttribute("role", "tablist");
  const bodyEl = index === 0 ? editorBody : createElement("div", "editor-body");
  const actions = createElement("div", "editor-group-actions");
  const bar = createElement("div", "editor-group-bar");
  bar.append(tabsEl, actions);
  const el = createElement("div", "editor-group");
  el.dataset.group = String(index);
  el.append(bar, bodyEl);
  // A click, a key press or a drag in a group gives it the focus. The tabs, not the body, are redrawn on focus.
  el.addEventListener("pointerdown", () => editorGroups.focus(index), true);
  el.addEventListener("focusin", () => editorGroups.focus(index));
  el.addEventListener("dragover", (event) => { if (event.dataTransfer?.types.includes(TAB_DRAG_TYPE)) { event.preventDefault(); } });
  el.addEventListener("drop", (event) => {
    const id = event.dataTransfer?.getData(TAB_DRAG_TYPE);
    if (id && editorGroups.moveToGroup(id, index)) { event.preventDefault(); void renderEditors(); }
  });
  groupsElement.append(el);
  return { el, tabsEl, bodyEl, actions, files: {}, version: 0, editorDispose: null, tabsDispose: null };
});
document.querySelector(".editor")?.append(groupsElement);

function groupActionButton(name, title, onClick) {
  const button = createElement("button", "editor-group-action");
  button.append(icon(name, { size: 16 }));
  button.title = title;
  button.setAttribute("aria-label", title);
  button.addEventListener("click", onClick);
  return button;
}

// The action buttons are built once and shown or hidden: a focus change on pointerdown must not replace the button under the pointer.
const splitButton = groupActionButton("split", "Split Editor Right", splitEditor);
const closeGroupButton = groupActionButton("close", "Close Editor Group", closeEditorGroup);
groupViews[0].actions.append(splitButton);
groupViews[1].actions.append(closeGroupButton);

editorGroups.subscribe((state) => {
  groupsElement.classList.toggle("split", state.count > 1);
  splitButton.hidden = state.count > 1;
  closeGroupButton.hidden = state.count < 2;
  groupViews.forEach((group, index) => {
    group.el.hidden = index >= state.count;
    group.el.classList.toggle("focused", index === state.focused);
  });
});

function currentRoot() {
  if (root) { return root; }
  const terminal = terminals.find((entry) => entry.address === active && entry.cwd) ?? terminals.find((entry) => entry.cwd);
  if (terminal?.cwd) { return { name: terminal.cwd.split("/").pop(), path: terminal.cwd, on: null }; }
  const workspace = host.shared.get("herdr-vscode.workspace");
  return workspace?.roots?.[0] ?? null;
}

async function resolveRepo() {
  const selected = currentRoot();
  if (!selected?.path) { return ""; }
  const result = await host.exec("git", ["rev-parse", "--show-toplevel"], { cwd: selected.path, on: selected.on ?? null }).catch(() => null);
  return result?.code === 0 ? result.stdout.trim() : selected.path;
}

function routeView() {
  const match = location.hash.match(/(?:^|#|&)view=([^&]+)/u);
  if (!match) { return null; }
  try { return decodeURIComponent(match[1]); } catch { return null; }
}

function setRoute(id) {
  const next = `#view=${encodeURIComponent(id)}`;
  if (location.hash !== next) { history.replaceState(null, "", next); }
}

function openView(id, { restore = false } = {}) {
  if (id === "quick-open") {
    void openQuickOpen(quickOpenSeed);
    return;
  }
  const view = viewById(id);
  if (!view) { return; }
  if (view.area === "panel") {
    update(showPanelView(shell, id));
    return;
  }
  if (view.area === "editor") {
    openEditor(view);
    return;
  }
  const next = restore ? restoreActivity(shell, id) : clickActivity(shell, id);
  update(next);
  setRoute(id);
}

function openEditor(view, tab = null) {
  shell = { ...shell, sidebar: false };
  const key = tab?.id ?? `view:${view.id}`;
  const opened = editorGroups.open({ ...tab, id: key, title: tab?.title ?? view.title, view: view.id });
  void renderGroup(editorGroups.owner(opened.id), opened);
  void renderSidebar();
  void renderActivity();
  setRoute(view.id);
}

function closeQuickOpen() {
  quickOpenDispose = dispose(quickOpenDispose);
  element("quick-open-overlay").replaceChildren();
  element("quick-open-overlay").hidden = true;
  const restore = quickOpenRestore;
  const selector = restore?.classList.contains("titlebar-search") ? ".titlebar-search" : null;
  quickOpenRestore = null;
  queueMicrotask(() => {
    const target = restore?.isConnected ? restore : (selector ? document.querySelector(selector) : null);
    target?.focus({ preventScroll: true });
  });
}

// Always shows Quick Open (never toggles it off) with `seed` in the input: ">" opens the command palette.
async function openQuickOpen(seed, origin = null) {
  quickOpenSeed = seed;
  const overlayWasOpen = !element("quick-open-overlay").hidden;
  if (!overlayWasOpen || origin) {
    quickOpenRestore = origin ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
  }
  quickOpenDispose = dispose(quickOpenDispose);
  const overlay = element("quick-open-overlay");
  const target = createElement("div", "quick-open-mount");
  overlay.replaceChildren(target);
  overlay.hidden = false;
  quickOpenDispose = await mountView("quick-open", target, { closeQuickOpen });
}

// host.openFile (a view, or a server push) opens an absolute path as a file tab. Only a path inside the repo root
// or the settings.json file is allowed. Any other path is refused.
function openHostFile(path, startLine) {
  const allowed = canOpenHostPath(path, { root: host.app?.cwd, settingsPath: host.shared.get(SETTINGS_PATH_KEY) });
  if (!allowed) {
    console.warn(`openFile refused: ${path}`);
    return;
  }
  openFile({ path, line: startLine ?? 1, preview: false });
}

function openFile(file) {
  const tab = editorGroups.open(file);
  // showFile returns the same state when the sidebar stays. A full render would remount the sidebar view,
  // and a remount between the two clicks of a double click in the Explorer swallows the dblclick.
  const next = showFile(shell, isCompact());
  if (next === shell) {
    renderActivity();
  } else {
    update(next);
  }
  void renderGroup(editorGroups.owner(tab.id), tab);
}

// Closing the active tab re-renders its group: with no tab left it shows the empty view.
// A group left without tabs closes, which changes the layout, so every group renders again.
function closeTab(id) {
  const index = editorGroups.owner(id);
  if (index < 0) { return; }
  const wasActive = editorGroups.groups[index].state.active === id;
  const count = editorGroups.state.count;
  editorGroups.closeTab(id);
  if (editorGroups.state.count !== count) { void renderEditors(); } else if (wasActive) { void renderGroup(index); }
}

// Split Editor Right: the active tab of the focused group moves into a new group on its right.
function splitEditor() {
  if (editorGroups.split()) { void renderEditors(); }
}

// Close Editor Group: the right group's tabs join the left group.
function closeEditorGroup() {
  if (editorGroups.unsplit()) { void renderEditors(); }
}

element("sidebar-body").addEventListener(OPEN_DIFF_EVENT, (event) => openFile(diffTab(/** @type {CustomEvent} */ (event).detail)));

function context(extra = {}) {
  return {
    host,
    shell,
    el: createElement,
    tabs: editorGroups.focusedGroup(),
    files: groupViews[editorGroups.state.focused].files,
    openFile,
    closeTab,
    openView,
    setRoute,
    openEditor: (id, tab) => {
      const view = viewById(id);
      if (view) { openEditor(view, tab); }
    },
    openTerminal: async (options = {}) => {
      const terminal = await rpc("terminals.open", options);
      showPanel("terminal");
      await refreshList();
      select(terminal.address);
      return terminal;
    },
    showPanel,
    toggleSidebar: () => update(toggleSidebar(shell)),
    togglePanel: () => update(togglePanel(shell)),
    command,
    mac,
    runCommand: (id) => commands[id]?.(),
    closeQuickOpen,
    takeQuickOpenQuery: () => {
      const seed = quickOpenSeed;
      quickOpenSeed = "";
      return seed;
    },
    root: currentRoot()?.path ?? "",
    setRoot: (path) => { root = { name: path.split("/").pop(), path, on: null }; void render(); },
    status,
    terminalElement,
    terminalList,
    activeTerminal: active,
    reconnectHost,
    subscribeConnection: (listener) => {
      connectionListeners.add(listener);
      listener(connection);
      return () => connectionListeners.delete(listener);
    },
    sendTerminalInput: (ops) => rpc("terminals.input", { address: active, ops }),
    sendTerminalBytes: (bytes) => sendTerminalBytes(bytes),
    terminalPaste: (text) => term.paste(text),
    putTerminalFile: (params) => rpc("terminals.putFile", params),
    ...extra,
  };
}

async function mountView(id, target, extra = {}) {
  const view = viewById(id);
  if (!view) { return null; }
  target.replaceChildren();
  const ctx = context(extra);
  if (id === "changes" || id === "scm" || id === "graph" || id === "history" || id === "ci") {
    ctx.repo = await resolveRepo();
  }
  return view.mount(target, ctx);
}

// Change count of the active repo from the git RPC, the same read the status bar uses. Null when git fails.
let scmLive = null;
const SCM_STATUS_ARGS = ["status", "--porcelain=v1", "-z", "-b", "--no-renames", "--untracked-files=all"];

// The Pending Repos badge needs an audit even while the view is closed: audit at start and every polling.pendingMs.
// The audit writes PENDING_BADGE_KEY and the shared listener below redraws the activity bar.
const pendingAudit = createPendingVm(host);
function auditPending() {
  if (host.settings.get("features", "pendingRepos", true) !== false) { void pendingAudit.refresh(); }
}
host.shared.on(PENDING_BADGE_KEY, () => renderActivity());
function schedulePendingAudit() {
  auditPending();
  setTimeout(schedulePendingAudit, Math.max(10000, Number(host.settings.get("polling", "pendingMs", 300000)) || 300000));
}

async function refreshScmBadge() {
  const repo = await resolveRepo();
  const result = repo ? await host.exec("git", [...READ, ...SCM_STATUS_ARGS], { cwd: repo }).catch(() => null) : null;
  scmLive = result?.code === 0 ? { changed: parseStatus(result.stdout).files.length } : null;
  renderActivity();
}

function renderActivity() {
  const activity = element("activitybar");
  const entries = orderActivity(WEB_ACTIVITY_BAR, activityPrefs(host)).map((id) => viewById(id));
  const openButton = shell.sidebar ? activityButtonOf(shell.view) : null;
  const badges = activityModel(host, scmLive).badges;
  activity.replaceChildren(...entries.filter(Boolean).map((view) => {
    const selected = openButton === view.id;
    const button = createElement("button", selected ? "active" : "");
    button.append(icon(BAR_ICONS[view.id] ?? view.icon, { size: 22 }));
    // "changes" is the Source Control view; its badge comes from the change count.
    const count = view.id === "changes" ? badges.scm : view.id === "pending" ? badges.pending : null;
    if (count) {
      button.append(createElement("span", "activity-badge", count));
    }
    button.title = view.title;
    button.setAttribute("aria-label", view.title);
    button.setAttribute("aria-pressed", String(selected));
    button.addEventListener("click", () => openView(view.id));
    return button;
  }));
  // The gear opens the Settings editor view (⌘, does the same).
  const gear = createElement("button", "");
  gear.append(icon("settings", { size: 22 }));
  gear.title = "Settings";
  gear.setAttribute("aria-label", "Settings");
  gear.addEventListener("click", () => openView("settings"));
  activity.append(gear);
}

async function renderSidebar() {
  sidebarDispose = dispose(sidebarDispose);
  const version = ++mountVersion;
  const sidebar = element("sidebar");
  sidebar.classList.toggle("hidden", !shell.sidebar);
  const view = viewById(shell.view);
  element("sidebar-title").textContent = view?.title ?? "";
  if (shell.sidebar && view?.area === "activity") {
    const target = document.createElement("div");
    target.className = "sidebar-body-mount";
    element("sidebar-body").replaceChildren(target);
    const cleanup = await mountView(view.id, target);
    if (version !== mountVersion) {
      dispose(cleanup);
      return;
    }
    sidebarDispose = cleanup;
  } else {
    element("sidebar-body").replaceChildren();
  }
}

async function renderPanel() {
  panelDispose = dispose(panelDispose);
  const panel = element("panel");
  panel.classList.toggle("hidden", !shell.panel);
  if (!shell.panel) { return; }
  panelDispose = await mountView("panel", element("panel-host"), {
    onSelectTerminal: select,
  });
  terminalElement.hidden = shell.panelView !== "terminal" || !active;
  terminalList.hidden = shell.panelView !== "terminal" || terminals.length === 0;
  element("term-new").hidden = shell.panelView !== "terminal";
  element("term-kill").hidden = shell.panelView !== "terminal" || !active;
  element("keyboard-service").hidden = shell.panelView !== "terminal" || !active;
  if (shell.panelView === "terminal") { requestAnimationFrame(fitTerminal); }
}

const activeTabOf = (index) => editorGroups.groups[index].state.tabs.find((entry) => entry.id === editorGroups.groups[index].state.active) ?? null;

function renderBreadcrumbs(group, tab) {
  let breadcrumbs = group.el.querySelector(".editor-breadcrumbs");
  if (!breadcrumbs) {
    breadcrumbs = createElement("div", "editor-breadcrumbs");
    breadcrumbs.setAttribute("aria-label", "Breadcrumbs");
    const body = group.bodyEl;
    body.before(breadcrumbs);
  }
  breadcrumbs.replaceChildren();
  breadcrumbs.hidden = !tab || !(tab.rel || tab.path);
  if (breadcrumbs.hidden) return;
  const parts = String(tab.rel || tab.path).split("/").filter(Boolean);
  const root = tab.root?.name || currentRoot()?.name;
  if (root) parts.unshift(root);
  parts.forEach((part, index) => {
    if (index) breadcrumbs.append(icon("chevron-right", { size: 12, className: "breadcrumb-separator" }));
    const crumb = createElement(index === parts.length - 1 ? "span" : "button", "breadcrumb-item", part);
    if (index === parts.length - 1) crumb.append(fileIcon(part));
    else {
      crumb.title = `Show ${part} in Explorer`;
      crumb.addEventListener("click", () => commands["workbench.view.explorer"]());
    }
    breadcrumbs.append(crumb);
  });
}

async function renderGroup(index, tab = activeTabOf(index)) {
  const group = groupViews[index];
  const version = ++group.version;
  group.editorDispose = dispose(group.editorDispose);
  group.tabsDispose = dispose(group.tabsDispose);
  if (index >= editorGroups.state.count) {
    group.tabsEl.replaceChildren();
    group.bodyEl.replaceChildren();
    group.el.querySelector(".editor-breadcrumbs")?.remove();
    return;
  }
  renderBreadcrumbs(group, tab);
  // The group's own tabs vm and files object: the views of this group never see the other group's tab.
  const own = { tabs: editorGroups.groups[index], files: group.files };
  group.tabsEl.replaceChildren();
  const tabsCleanup = await mountView("tabs", group.tabsEl, own);
  if (version !== group.version) { dispose(tabsCleanup); return; }
  group.tabsDispose = tabsCleanup;
  let cleanup = null;
  if (tab?.kind === "diff") {
    cleanup = await mountDiffTab(group.bodyEl, { host, repo: tab.repo, path: tab.rel, staged: tab.staged, onClose: () => closeTab(tab.id) });
  } else if (tab) {
    const view = viewById(tab.view || "files");
    cleanup = view ? await mountView(view.id, group.bodyEl, { ...own, onTitle: (title) => { tab.title = title; } }) : null;
    if (version === group.version && view?.id === "files") {
      await Promise.resolve(group.files.mount?.(tab));
    }
  } else {
    cleanup = await mountView("empty", group.bodyEl, own);
  }
  if (version !== group.version) { dispose(cleanup); return; }
  group.editorDispose = cleanup;
}

function renderEditors() {
  return Promise.all(groupViews.map((_group, index) => renderGroup(index)));
}

let connectionDispose = null;
let keyboardDispose = null;

async function renderChrome() {
  titlebarDispose = dispose(titlebarDispose);
  statusDispose = dispose(statusDispose);
  connectionDispose = dispose(connectionDispose);
  keyboardDispose = dispose(keyboardDispose);
  titlebarDispose = await mountView("titlebar", element("editor-titlebar"));
  statusDispose = await mountView("status", element("statusbar"));
  connectionDispose = await mountView("connection", element("connection-service"));
  keyboardDispose = await mountView("keyboard", element("keyboard-service"));
}

async function render() {
  renderActivity();
  await Promise.all([renderSidebar(), renderPanel(), renderChrome()]);
  void refreshScmBadge();
  await renderEditors();
}

function update(next) {
  shell = next;
  void render();
  // Quick Open and the command palette keep the focus in their input.
  const typingInQuickOpen = shell.sidebar && shell.view === "quick-open";
  if (shell.panel && shell.panelView === "terminal" && active && !typingInQuickOpen) { term.focus(); }
}

function showPanel(view) {
  update(showPanelView(shell, view, isCompact()));
}

async function command(action) {
  if (action === "newterm") { return newTerminal(); }
  if (action === "goto") {
    openQuickOpen("", document.querySelector(".titlebar-search"));
    return;
  }
  if (action === "projects") { openView("projects"); return; }
  if (action === "untitled") { newUntitled(); }
}

// A new empty "Untitled-N" tab: the number passes the window's counter and every open Untitled-N tab.
function newUntitled() {
  const number = nextUntitledNumber(editorGroups.visible().flatMap((group) => group.state.tabs).map((tab) => tab.title), Number(host.shared.get(UNTITLED_COUNTER_KEY)) || 0);
  host.shared.set(UNTITLED_COUNTER_KEY, number);
  const name = `${UNTITLED_PREFIX}${number}`;
  openFile({ id: `untitled:${name}`, rel: name, title: name, untitled: true, view: "files" });
}

// Chat: one button per agent session, the transcript of the chosen one (refreshed every 2 s), and the
// agent commands. "New chat" opens the configured agent in a terminal.
function mountChat(target) {
  const toolbar = createElement("div", "view-toolbar");
  const newChat = createElement("button", "", "New chat");
  newChat.addEventListener("click", () => void openAgent().catch((error) => { status = String(error instanceof Error ? error.message : error); }));
  toolbar.append(newChat);
  const list = createElement("div", "view-list");
  const actions = createElement("div", "view-toolbar");
  const log = createElement("pre", "chat-transcript");
  const container = createElement("div", "mod-view");
  container.append(toolbar, list, actions, log);
  target.append(container);
  let chosen = null;
  let signature = "";
  const draw = (sessions) => {
    const next = JSON.stringify([sessions, chosen]);
    if (next === signature) { return; }
    signature = next;
    list.replaceChildren(...(sessions.length ? sessions.map((session) => {
      const button = createElement("button", "", `${session.title} · ${session.harness}${session.cwd ? ` · ${session.cwd.split("/").pop()}` : ""}`);
      button.setAttribute("aria-pressed", String(session.address === chosen));
      button.addEventListener("click", () => { chosen = session.address; void tick(); });
      return button;
    }) : [createElement("div", "view-empty", "No agent sessions. Open one with New chat.")]));
    actions.replaceChildren(...(chosen ? ["model", "sessions", "tools", "review"].map((name) => {
      const button = createElement("button", "", name[0].toUpperCase() + name.slice(1));
      button.addEventListener("click", () => { select(chosen); void agentCommand(name); });
      return button;
    }) : []));
  };
  let stopped = false;
  async function tick() {
    const sessions = agentSessions(terminals);
    if (chosen && !sessions.some((session) => session.address === chosen)) { chosen = null; }
    chosen ??= sessions[0]?.address ?? null;
    draw(sessions);
    if (!chosen) { log.textContent = ""; return; }
    const address = chosen;
    const screen = await rpc("terminals.read", { address }).catch(() => "");
    if (!stopped && address === chosen) { log.textContent = sessionHistory(screen).join("\n"); }
  }
  void tick();
  const timer = setInterval(() => void tick(), POLL_LIST_MS);
  return () => { stopped = true; clearInterval(timer); target.replaceChildren(); };
}

function renderTerminalList() {
  terminalList.setAttribute("role", "tablist");
  terminalList.setAttribute("aria-label", "Terminals");
  terminalList.classList.toggle("icon-only", terminalList.clientWidth > 0 && terminalList.clientWidth < 90);
  terminalList.replaceChildren(...terminals.map((terminal) => {
    const selected = terminal.address === active;
    const item = createElement("li", `terminal-tab${selected ? " active" : ""}`);
    const button = createElement("button", "terminal-tab-button");
    button.type = "button";
    button.setAttribute("role", "tab");
    button.setAttribute("aria-selected", String(selected));
    button.setAttribute("tabindex", selected ? "0" : "-1");
    button.title = terminal.cwd ?? terminal.address;
    button.setAttribute("aria-label", terminal.name ?? terminal.address);
    const glyph = icon(terminal.program?.icon ? "bot" : "terminal", { size: 14, className: "terminal-tab-icon" });
    const name = createElement("span", "terminal-tab-name", terminal.name ?? terminal.address);
    button.append(glyph, name);
    button.addEventListener("click", () => select(terminal.address));
    item.append(button);
    return item;
  }));
}

function closeTerminalStream() {
  clearTimeout(terminalReconnectTimer);
  terminalReconnectTimer = 0;
  const socket = terminalSocket;
  terminalSocket = null;
  if (socket && socket.readyState < WebSocket.CLOSING) {
    socket.close(1000);
  }
}

function sendTerminalBytes(bytes) {
  if (!bytes || terminalSocket?.readyState !== WebSocket.OPEN) { return false; }
  terminalSocket.send(textEncoder.encode(bytes));
  return true;
}

function sendTerminalResize() {
  if (terminalSocket?.readyState !== WebSocket.OPEN) { return; }
  terminalSocket.send(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }));
}

function writeTerminalEnded() {
  term.write("\r\n\u001b[2m[terminal ended]\u001b[0m\r\n");
}

function connectTerminalStream(address) {
  if (address !== active) { return; }
  const path = streamPath(address, term.cols, term.rows);
  if (!path) { return; }
  const socket = new WebSocket(`${socketProtocol}//${location.host}${path}`);
  socket.binaryType = "arraybuffer";
  terminalSocket = socket;
  socket.addEventListener("open", () => {
    if (socket !== terminalSocket || address !== active) { socket.close(1000); return; }
    terminalReconnectAttempt = 0;
    sendTerminalResize();
    term.focus();
  });
  socket.addEventListener("message", (event) => {
    if (socket !== terminalSocket || address !== active) { return; }
    if (event.data instanceof ArrayBuffer) {
      term.write(new Uint8Array(event.data));
      return;
    }
    try {
      const control = JSON.parse(String(event.data));
      if (control.type === "exit") {
        writeTerminalEnded();
        void refreshList();
      }
    } catch {}
  });
  socket.addEventListener("close", (event) => {
    if (socket !== terminalSocket || address !== active) { return; }
    terminalSocket = null;
    if (event.code === 1000 || !terminals.some((terminal) => terminal.address === address)) { return; }
    const delay = TERMINAL_RECONNECT_DELAYS[Math.min(terminalReconnectAttempt, TERMINAL_RECONNECT_DELAYS.length - 1)];
    terminalReconnectAttempt += 1;
    terminalReconnectTimer = window.setTimeout(async () => {
      try {
        const current = (await rpc("terminals.list")).filter((terminal) => terminal.live);
        if (active !== address || !current.some((terminal) => terminal.address === address)) { return; }
        terminals = current;
        term.reset();
        connectTerminalStream(address);
      } catch {}
    }, delay);
  });
}

function select(address) {
  closeTerminalStream();
  terminalReconnectAttempt = 0;
  active = address;
  term.reset();
  renderTerminalList();
  void renderPanel();
  if (address) {
    requestAnimationFrame(() => {
      fitTerminal();
      connectTerminalStream(address);
    });
    term.focus();
  }
}

async function refreshList() {
  try {
    terminals = (await rpc("terminals.list")).filter((terminal) => terminal.live);
    status = "";
    if (!active && terminals.length) {
      select(terminals[0].address);
    } else if (active && !terminals.some((terminal) => terminal.address === active)) {
      select(null);
    }
    renderTerminalList();
    await renderChrome();
  } catch (error) {
    status = String(error instanceof Error ? error.message : error);
    await renderChrome();
  }
}

async function newTerminal() {
  try {
    const terminal = await rpc("terminals.open", { argv: ["/bin/zsh"] });
    showPanel("terminal");
    await refreshList();
    select(terminal.address);
  } catch (error) {
    status = String(error instanceof Error ? error.message : error);
    await renderChrome();
  }
}

async function killTerminal() {
  if (!active) { return; }
  await rpc("terminals.kill", { address: active });
  terminals = terminals.filter((terminal) => terminal.address !== active);
  select(null);
  await refreshList();
}

async function openAgent() {
  const terminal = await rpc("terminals.open", { argv: agentLaunchArgs({ harness: host.settings.get("ai", "harness", "opencode"), model: host.settings.get("ai", "model", "") }) });
  showPanel("terminal");
  await refreshList();
  select(terminal.address);
}

async function agentCommand(name) {
  const session = agentSessions(terminals).find((entry) => entry.address === active);
  if (!session) { return; }
  const text = name === "review" ? aiReviewPrompt({ root: session.cwd ?? "" }) : agentSlashCommand({ harness: session.harness, command: name });
  await rpc("terminals.input", { address: session.address, ops: [{ type: "send", text }] });
}

const sendTerminalData = (data) => {
  if (!data || terminalSocket?.readyState !== WebSocket.OPEN) { return; }
  terminalSocket.send(textEncoder.encode(data));
};
term.onData(sendTerminalData);
term.onBinary(sendTerminalData);
term.onResize(() => sendTerminalResize());

const commands = {
  "workbench.action.toggleSidebarVisibility": () => update(toggleSidebar(shell)),
  "workbench.action.togglePanel": () => update(togglePanel(shell)),
  "workbench.action.terminal.toggleTerminal": () => update(toggleTerminal(shell)),
  "workbench.action.terminal.new": () => void newTerminal(),
  "workbench.action.terminal.kill": () => void killTerminal(),
  "workbench.view.explorer": () => openView("explorer", { restore: true }),
  "workbench.view.search": () => openView("search", { restore: true }),
  "workbench.view.scm": () => openView("scm", { restore: true }),
  "workbench.view.running": () => openView("running", { restore: true }),
  "workbench.view.graph": () => openView("graph", { restore: true }),
  "workbench.view.ci": () => openView("ci", { restore: true }),
  "workbench.view.scripts": () => openView("scripts", { restore: true }),
  "workbench.view.projects": () => openView("projects", { restore: true }),
  "workbench.view.pending": () => openView("pending", { restore: true }),
  "workbench.view.updates": () => openView("updates", { restore: true }),
  "workbench.action.quickOpen": () => { void openQuickOpen(""); },
  "workbench.action.showCommands": () => { void openQuickOpen(">"); },
  "workbench.action.openGlobalKeybindings": () => openView("keyboard-shortcuts"),
  "workbench.action.openSettings": () => openView("settings"),
  "workbench.action.splitEditor": splitEditor,
  "workbench.action.closeEditorsInGroup": closeEditorGroup,
};

window.addEventListener("keydown", (event) => {
  const action = commandForKey(event, mac);
  if (action && commands[action]) {
    event.preventDefault();
    event.stopPropagation();
    commands[action]();
  }
}, true);
window.addEventListener("hashchange", () => {
  captureBrowserHandoff(location.hash);
  const id = routeView();
  if (id) { openView(id, { restore: true }); }
});
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !element("quick-open-overlay").hidden) {
    event.preventDefault();
    event.stopPropagation();
    closeQuickOpen();
  }
}, true);
const quickOpenOverlay = createElement("div", "quick-open-overlay");
quickOpenOverlay.id = "quick-open-overlay";
quickOpenOverlay.hidden = true;
element("workbench").append(quickOpenOverlay);
quickOpenOverlay.addEventListener("pointerdown", (event) => {
  if (event.target === quickOpenOverlay) { closeQuickOpen(); }
});
element("term-new").append(icon("plus", { size: 14 }));
element("term-kill").append(icon("trash", { size: 14 }));
element("panel-close").append(icon("x", { size: 14 }));
const panel = element("panel");
const panelResize = createElement("div", "panel-resize-handle");
panelResize.setAttribute("role", "separator");
panelResize.setAttribute("aria-orientation", "horizontal");
panelResize.setAttribute("aria-label", "Resize panel");
panelResize.tabIndex = 0;
panel.prepend(panelResize);
// panel.height from settings applies on a wide screen; a phone keeps the stylesheet height.
if (!isCompact()) { panel.style.height = `${panelLayoutModel(host).height}px`; }
const savePanelHeight = () => { void host.settings.set("panel", "height", Math.round(panel.clientHeight)).catch(() => {}); };
let resizingPanel = false;
const resizePanelTo = (clientY) => {
  const nextHeight = Math.max(150, Math.min(window.innerHeight - 180, window.innerHeight - clientY - 22));
  panel.style.height = `${nextHeight}px`;
  fitTerminal();
};
panelResize.addEventListener("pointerdown", (event) => { resizingPanel = true; panelResize.setPointerCapture(event.pointerId); event.preventDefault(); });
panelResize.addEventListener("pointermove", (event) => { if (resizingPanel) { resizePanelTo(event.clientY); } });
panelResize.addEventListener("pointerup", () => { if (resizingPanel) { savePanelHeight(); } resizingPanel = false; });
panelResize.addEventListener("pointercancel", () => { if (resizingPanel) { savePanelHeight(); } resizingPanel = false; });
panelResize.addEventListener("keydown", (event) => {
  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") { return; }
  event.preventDefault();
  const delta = event.key === "ArrowUp" ? 20 : -20;
  panel.style.height = `${Math.max(150, Math.min(window.innerHeight - 180, panel.clientHeight + delta))}px`;
  savePanelHeight();
  fitTerminal();
});
element("term-new").addEventListener("click", commands["workbench.action.terminal.new"]);
element("term-kill").addEventListener("click", commands["workbench.action.terminal.kill"]);
element("panel-close").addEventListener("click", commands["workbench.action.togglePanel"]);
element("editor-body").addEventListener("dblclick", () => { if (shell.view === "agents") { void openAgent(); } });
element("statusbar").addEventListener("click", (event) => {
  const action = event.target instanceof HTMLElement ? event.target.dataset.command : null;
  if (action === "model" || action === "sessions" || action === "tools" || action === "review") { void agentCommand(action); }
});

// Keep #view=browser&favorite=<id> for the Browser mount, which takes it once.
captureBrowserHandoff(location.hash);
const initialView = routeView();
const initialViewDef = initialView ? viewById(initialView) : null;
if (initialView === "quick-open") {
  quickOpenSeed = "";
} else if (initialViewDef?.area === "editor") {
  // An editor view (Settings, Keyboard Shortcuts) opens as a tab; render() below draws it.
  shell = { ...shell, sidebar: false };
  editorGroups.open({ id: `view:${initialViewDef.id}`, title: initialViewDef.title, view: initialViewDef.id });
} else if (initialViewDef) {
  shell = restoreActivity(shell, initialView);
}
await refreshList();
await render();
if (initialView === "quick-open") { await openQuickOpen(""); }
schedulePendingAudit();
setInterval(() => void refreshList(), POLL_LIST_MS);
