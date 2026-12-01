import { initialShell, clickActivity, toggleSidebar, togglePanel, toggleTerminal, showPanelView, commandForKey } from "/shared/web-shell-core.js";
import { applyInput, emptyLine, screenFrame } from "/shared/web-terminal-core.js";
import { agentSessions, agentLaunchArgs, agentSlashCommand, aiReviewPrompt, sessionHistory } from "/shared/ai-core.js";
import { connectWsHost } from "./host-ws.js";
import { renderView } from "./views/index.js";
import { createTabsVm } from "/shared/web-views-core.js";
import { mountWebView, webViews } from "./views/index.js";
import { views } from "./views/index.js";
import * as registeredViews from "./views/index.js";
import { views, viewById } from "./views/index.js";

const VIEW_REGISTRY = Object.fromEntries(Object.values(registeredViews).map((view) => [view.id, view]));
let unmountView = () => {};
const POLL_SCREEN_MS = 400;
const POLL_LIST_MS = 2000;
const mac = /Mac/u.test(navigator.platform);
const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));
const host = await connectWsHost(`ws://${location.host}/rpc`, { notify: (note) => console.log(note) });
const rpc = (method, params = {}) => host.call(method.replace(/^terminals\./u, "webterm."), params);
let shell = initialShell();
let terminals = [];
let active = null;
let line = emptyLine();
let lastScreen = null;
let status = "";
let inputChain = Promise.resolve();
let disposeSidebar = null;
let disposeFiles = null;
let disposeTabs = null;
const files = {};
const tabs = createTabsVm(host);
const openFile = (file) => {
  const tab = tabs.open(file);
  files.mount?.({ ...tab, ...file });
  renderEditor();
};
const viewContext = { host, tabs, files, openFile };
let sidebarUnmount = null;
let sidebarMount = 0;

let renderVersion = 0;
// @ts-ignore -- xterm.js loads as a global from the CDN script tag
const term = new window.Terminal({ convertEol: false, fontSize: 13, cursorBlink: true, theme: { background: "#1f1f1f" } });
const terminalElement = $("terminal-host");
const terminalList = $("terminal-list");
term.open(terminalElement);
terminalElement.hidden = false;
terminalList.hidden = false;

function el(tag, className = "", text = "") {
  const node = document.createElement(tag);
  if (className) { node.className = className; }
  if (text) { node.textContent = text; }
  return node;
}

function update(next) {
  shell = next;
  void render();
  if (shell.panel && shell.panelView === "terminal" && active) { term.focus(); }
}

function renderLayout() {
  const bar = $("activitybar");
  bar.replaceChildren(
    ...ACTIVITY_VIEWS.map((view) => {
      const button = document.createElement("button");
      button.textContent = view.icon;
      button.title = view.title;
      button.setAttribute("aria-label", view.title);
      button.className = shell.sidebar && shell.view === view.id ? "active" : "";
      button.onclick = () => update(clickActivity(shell, view.id));
      return button;
    }),
  );
  $("sidebar").classList.toggle("hidden", !shell.sidebar);
  const view = ACTIVITY_VIEWS.find((entry) => entry.id === shell.view);
  const registered = VIEW_REGISTRY[shell.view];
  $("sidebar-title").textContent = registered?.title ?? view?.title ?? "";
  renderSidebar(view?.id ?? "");
  $("panel").classList.toggle("hidden", !shell.panel);
  $("panel-tabs").replaceChildren(
    ...PANEL_VIEWS.map((panelView) => {
      const button = document.createElement("button");
      button.textContent = panelView.title;
      button.className = shell.panelView === panelView.id ? "active" : "";
      button.onclick = () => update(showPanelView(shell, panelView.id));
      return button;
    }),
  );
  const onTerminal = shell.panelView === "terminal";
  $("term-new").hidden = !onTerminal;
  $("term-kill").hidden = !onTerminal || !active;
  const body = $("panel").querySelector(".panel-body");
  body?.classList.toggle("empty", !onTerminal || !active);
  $("panel-empty").textContent = onTerminal ? "No terminal. Press + or ⌃⇧` to open one." : `${PANEL_VIEWS.find((entry) => entry.id === shell.panelView)?.title} is not in the web version yet.`;
  const tabs = document.createElement("div");
  tabs.className = "tab active";
  tabs.textContent = "Welcome";
  $("tabs").replaceChildren(tabs);
  const rendered = renderView(shell.view, {
    container: $("editor-body"),
    onTitle: (title) => {
      const activeTab = $("tabs").querySelector(".tab");
      if (activeTab) {
        activeTab.textContent = title;
      }
    },
  });
  if (!rendered) {
    $("editor-body").className = "editor-body";
    $("editor-body").textContent = shell.view === "chat"
      ? active ? "Loading agent session…" : "Select an agent session, or double-click here to start one."
      : "Open a view from the activity bar. Terminals are in the panel (⌃`).";
  }
  renderEditor();
  if (shell.view === "chat" && active) {
    void pollScreen();
  }
}

function renderEditor() {
  const editor = $("editor-body");
  disposeTabs?.();
  disposeFiles?.();
  disposeTabs = mountWebView("tabs", $("tabs"), viewContext);
  disposeFiles = mountWebView("files", editor, viewContext);
  const activeTab = tabs.state.tabs.find((tab) => tab.id === tabs.state.active);
  if (shell.view === "chat") {
    editor.classList.add("empty");
    return;
  }
  editor.classList.remove("empty");
  if (activeTab) {
    void files.mount?.(activeTab);
    return;
  }
  editor.querySelector(".file-preview")?.replaceChildren();
  const empty = document.createElement("p");
  empty.className = "view-empty";
  empty.textContent = "Open a view from the activity bar, or press ⌘P to find a file.";
  editor.append(empty);
}

function renderSidebar(view) {
  const body = $("sidebar-body");
  disposeSidebar?.();
  disposeSidebar = null;
  if (webViews[view]) {
    disposeSidebar = mountWebView(view, body, viewContext);
    return;
  }
  body.replaceChildren();
  if (view === "browser") {
    body.textContent = "Open any web page in the main editor.";
  sidebarUnmount?.();
  sidebarUnmount = null;
  body.replaceChildren();
  const registration = views.get(view);
  if (registration) {
    const mount = ++sidebarMount;
    const terminal = terminals.find((entry) => entry.address === active && entry.cwd) ?? terminals.find((entry) => entry.cwd) ?? null;
    if (terminal?.cwd) {
      void host.exec("git", ["rev-parse", "--show-toplevel"], { cwd: terminal.cwd }).then(async (result) => {
        const repo = result.code === 0 ? result.stdout.trim() : "";
        if (!repo || mount !== sidebarMount) {
          body.textContent = "Open a terminal in a repository to use this view.";
          return null;
        }
        return registration.mount(body, { host, repo });
      }).then((cleanup) => {
        if (!cleanup) {
          return;
        }
        if (mount === sidebarMount) {
          sidebarUnmount = cleanup;
        } else {
          cleanup();
        }
      }).catch((error) => {
        if (mount === sidebarMount) {
          body.textContent = String(error instanceof Error ? error.message : error);
        }
      });
    } else {
      body.textContent = "Open a terminal in a repository to use this view.";
    }
  unmountView();
  body.replaceChildren();
  const registered = VIEW_REGISTRY[view];
  if (registered) {
    unmountView = registered.mount(body, host);
    return;
  }
  if (view !== "chat") {
    body.textContent = `${ACTIVITY_VIEWS.find((entry) => entry.id === view)?.title ?? "This view"} is not in the web version yet.`;
async function mountView(id, target, extra = {}) {
  const view = viewById(id);
  if (!view) { return; }
  const version = ++renderVersion;
  const mount = (node) => {
    if (version !== renderVersion) { return; }
    target.replaceChildren(node);
  };
  await view.render({ host, shell, el, mount, terminalElement, terminalList, status, openView, showPanel, toggleSidebar: () => update(toggleSidebar(shell)), togglePanel: () => update(togglePanel(shell)), command, ...extra });
}

function openView(id) {
  if (id === "scm") {
    location.assign("/scm/");
    return;
  }
  update({ ...shell, view: id, sidebar: true });
}

function showPanel(view) {
  update(showPanelView(shell, view));
}

async function command(action) {
  if (action === "newterm") { return newTerminal(); }
  if (action === "goto" || action === "projects") { return openView(action === "goto" ? "search" : "projects"); }
  if (action === "untitled") { status = "Untitled files are not available in the web version."; await render(); }
}

function renderActivity() {
  $("activitybar").replaceChildren(...views.filter((view) => !["status", "titlebar", "panel", "icons", "empty"].includes(view.id)).map((view) => {
    const button = el("button", shell.sidebar && shell.view === view.id ? "active" : "", view.icon);
    button.title = view.title;
    button.setAttribute("aria-label", view.title);
    button.onclick = () => update(clickActivity(shell, view.id));
    return button;
  }));
  const empty = el("button", shell.view === "empty" ? "active" : "", "□");
  empty.title = "Welcome";
  empty.onclick = () => openView("empty");
  $("activitybar").append(empty);
}

async function render() {
  renderActivity();
  $("sidebar").classList.toggle("hidden", !shell.sidebar);
  $("sidebar-title").textContent = viewById(shell.view)?.title ?? "";
  await mountView(shell.view, $("sidebar-body"));
  $("panel").classList.toggle("hidden", !shell.panel);
  if (shell.panel) { await mountView("panel", $("panel-host")); }
  $("tabs").replaceChildren(el("div", "tab active", "Welcome"));
  await mountView("titlebar", $("editor-body"));
  await mountView("status", $("statusbar"));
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

function renderTerminalList() {
  $("terminal-list").replaceChildren(...terminals.map((terminal) => {
    const item = el("li", terminal.address === active ? "active" : "", `${terminal.name ?? terminal.address}${terminal.cwd ? ` · ${terminal.cwd.split("/").pop()}` : ""}`);
    item.onclick = () => select(terminal.address);
    return item;
  }));
}

function select(address) {
  active = address;
  line = emptyLine();
  lastScreen = null;
  term.reset();
  renderTerminalList();
  void render();
  if (address) { void pollScreen(); term.focus(); }
}

async function refreshList() {
  try {
    terminals = (await rpc("terminals.list")).filter((terminal) => terminal.live);
    status = "";
    if (active && !terminals.some((terminal) => terminal.address === active)) { select(null); }
    renderTerminalList();
    if (shell.view === "chat") {
      renderSidebar(shell.view);
    }
  } catch (error) {
    setStatus(String(error instanceof Error ? error.message : error));
  }
    const view = viewById(shell.view);
    if (view && shell.view !== "panel") { await mountView(shell.view, $("sidebar-body")); }
  } catch (error) { status = String(error instanceof Error ? error.message : error); await mountView("status", $("statusbar")); }
}

async function pollScreen() {
  const address = active;
  if (!address || !shell.panel || shell.panelView !== "terminal") { return; }
  try {
    const screen = await rpc("terminals.read", { address });
    if (shell.view === "agents") { $("editor-body").textContent = sessionHistory(screen).join("\n"); }
    const frame = address === active ? screenFrame(lastScreen, screen) : null;
    if (frame !== null) { lastScreen = screen; term.write(frame + line.line); }
  } catch (error) { status = String(error instanceof Error ? error.message : error); await mountView("status", $("statusbar")); }
}

async function newTerminal() {
  try {
    const terminal = await rpc("terminals.open", {});
    showPanel("terminal");
    await refreshList();
    select(terminal.address);
    status = "";
  } catch (error) { status = String(error instanceof Error ? error.message : error); }
}

async function killTerminal() {
  if (!active) { return; }
  const address = active;
  await rpc("terminals.kill", { address });
  terminals = terminals.filter((terminal) => terminal.address !== address);
  select(null);
  await refreshList();
}

term.onData((data) => {
  if (!active) { return; }
  const result = applyInput(line, data);
  line = result.state;
  if (result.echo) { term.write(result.echo); }
  if (!result.ops.length) { return; }
  const address = active;
  inputChain = inputChain.then(() => rpc("terminals.input", { address, ops: result.ops })).then(() => pollScreen()).catch((error) => { status = String(error instanceof Error ? error.message : error); });
});

const commands = {
  "workbench.action.toggleSidebarVisibility": () => update(toggleSidebar(shell)),
  "workbench.action.togglePanel": () => update(togglePanel(shell)),
  "workbench.action.terminal.toggleTerminal": () => update(toggleTerminal(shell)),
  "workbench.action.terminal.new": () => void newTerminal(),
  "workbench.action.terminal.kill": () => void killTerminal(),
  "workbench.action.quickOpen": () => {
    const body = $("sidebar-body");
    disposeSidebar?.();
    shell = { ...shell, sidebar: true };
    $("sidebar-title").textContent = webViews.quickOpen.title;
    disposeSidebar = mountWebView("quickOpen", body, viewContext);
  },
};

window.addEventListener(
  "keydown",
  (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "p") {
      event.preventDefault();
      event.stopPropagation();
      commands["workbench.action.quickOpen"]();
      return;
    }
    const command = commandForKey(event, mac);
    if (command) {
      event.preventDefault();
      event.stopPropagation();
      commands[command]();
    }
  },
  true,
);
window.addEventListener("keydown", (event) => {
  const action = commandForKey(event, mac);
  if (action) { event.preventDefault(); event.stopPropagation(); commands[action](); }
}, true);
$("term-new").onclick = commands["workbench.action.terminal.new"];
$("term-kill").onclick = commands["workbench.action.terminal.kill"];
$("panel-close").onclick = commands["workbench.action.togglePanel"];
$("editor-body").ondblclick = () => { if (shell.view === "agents") { void openAgent(); } };
$("statusbar").onclick = (event) => {
  const action = event.target instanceof HTMLElement ? event.target.dataset.command : null;
  if (action === "model" || action === "sessions" || action === "tools" || action === "review") { void agentCommand(action); }
};
await refreshList();
await render();
setInterval(() => void pollScreen(), POLL_SCREEN_MS);
setInterval(() => void refreshList(), POLL_LIST_MS);
