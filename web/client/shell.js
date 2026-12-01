// Web workbench shell: activity bar, side bar, editor tabs area, panel with an xterm.js terminal
// attached to hc terminals (hc read polling, hc send / hc keys input). Logic lives in
// shared/web-shell-core.js and shared/web-terminal-core.js; this file only renders and wires.
import { ACTIVITY_VIEWS, PANEL_VIEWS, initialShell, clickActivity, toggleSidebar, togglePanel, toggleTerminal, showPanelView, commandForKey } from "/shared/web-shell-core.js";
import { applyInput, emptyLine, screenFrame } from "/shared/web-terminal-core.js";
import { agentSessions, agentLaunchArgs, agentSlashCommand, aiReviewPrompt, sessionHistory } from "/shared/ai-core.js";
import { connectWsHost } from "./host-ws.js";
import { renderView } from "./views/index.js";
import { createTabsVm } from "/shared/web-views-core.js";
import { mountWebView, webViews } from "./views/index.js";
import { views } from "./views/index.js";
import * as registeredViews from "./views/index.js";

const VIEW_REGISTRY = Object.fromEntries(Object.values(registeredViews).map((view) => [view.id, view]));
let unmountView = () => {};
const POLL_SCREEN_MS = 400;
const POLL_LIST_MS = 2000;
const mac = /Mac/u.test(navigator.platform);
const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));

const host = await connectWsHost(`ws://${location.host}/rpc`, { notify: (note) => console.log(note) });

// Calls the server's web terminal methods (`webterm.*`, web/server/terminal-service.mjs).
/** @param {string} method @param {Record<string, unknown>} [params] */
const rpc = (method, params = {}) => host.call(method.replace(/^terminals\./u, "webterm."), params);

let shell = initialShell();
/** @type {{ address: string, name: string | null, cwd: string | null, live: boolean }[]} */
let terminals = [];
/** @type {string | null} */
let active = null;
let line = emptyLine();
/** @type {string | null} */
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

// @ts-ignore -- xterm.js loads as a global from the CDN script tag
const term = new window.Terminal({ convertEol: false, fontSize: 13, cursorBlink: true, theme: { background: "#1f1f1f" } });
term.open($("terminal-host"));

function setStatus(/** @type {string} */ text) {
  status = text;
  renderStatus();
}

function renderStatus() {
  const bar = $("statusbar");
  bar.replaceChildren();
  const where = document.createElement("span");
  where.textContent = active ? `Terminal ${active}` : "No terminal";
  bar.append(where);
  if (shell.view === "chat") {
    for (const [command, label] of [["model", "Model"], ["sessions", "Sessions"], ["tools", "Tools / MCP"], ["review", "Review edits"]]) {
      const action = document.createElement("button");
      action.dataset.command = command;
      action.textContent = label;
      bar.append(action);
    }
  }
  if (status) {
    const error = document.createElement("span");
    error.className = "error";
    error.textContent = status;
    bar.append(error);
  }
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
    return;
  }
  const sessions = agentSessions(terminals);
  for (const session of sessions) {
    const row = document.createElement("button");
    row.className = `chat-session${session.address === active ? " active" : ""}`;
    row.textContent = session.title;
    row.onclick = () => select(session.address);
    body.append(row);
  }
  if (!sessions.length) {
    const empty = document.createElement("p");
    empty.textContent = "No agent sessions.";
    body.append(empty);
  }
}

async function openAgent() {
  const terminal = await rpc("terminals.open", {
    argv: agentLaunchArgs({
      harness: host.settings.get("ai", "harness", "opencode"),
      model: host.settings.get("ai", "model", ""),
    }),
  });
  update(showPanelView(shell, "terminal"));
  await refreshList();
  select(terminal.address);
}

/** @param {"model" | "sessions" | "tools" | "review"} command */
async function agentCommand(command) {
  const session = agentSessions(terminals).find((entry) => entry.address === active);
  if (!session) {
    return;
  }
  const text = command === "review"
    ? aiReviewPrompt({ root: session.cwd ?? "" })
    : agentSlashCommand({ harness: session.harness, command });
  await rpc("terminals.input", { address: session.address, ops: [{ type: "send", text }] });
}

function renderTerminalList() {
  $("terminal-list").replaceChildren(
    ...terminals.map((terminal) => {
      const item = document.createElement("li");
      item.textContent = `${terminal.name ?? terminal.address}${terminal.cwd ? ` · ${terminal.cwd.split("/").pop()}` : ""}`;
      item.title = `${terminal.address} ${terminal.cwd ?? ""}`;
      item.className = terminal.address === active ? "active" : "";
      item.onclick = () => select(terminal.address);
      return item;
    }),
  );
}

/** @param {ReturnType<typeof initialShell>} next */
function update(next) {
  shell = next;
  renderLayout();
  if (shell.panel && shell.panelView === "terminal" && active) {
    term.focus();
  }
}

/** @param {string | null} address */
function select(address) {
  active = address;
  line = emptyLine();
  lastScreen = null;
  term.reset();
  renderTerminalList();
  renderLayout();
  renderStatus();
  if (address) {
    void pollScreen();
    term.focus();
  }
}

async function refreshList() {
  try {
    terminals = (await rpc("terminals.list")).filter((/** @type {{ live: boolean }} */ terminal) => terminal.live);
    if (active && !terminals.some((terminal) => terminal.address === active)) {
      select(null);
    }
    renderTerminalList();
    if (shell.view === "chat") {
      renderSidebar(shell.view);
    }
  } catch (error) {
    setStatus(String(error instanceof Error ? error.message : error));
  }
}

async function pollScreen() {
  const address = active;
  if (!address || !shell.panel || shell.panelView !== "terminal") {
    return;
  }
  try {
    const screen = await rpc("terminals.read", { address });
    if (shell.view === "chat") {
      $("editor-body").textContent = sessionHistory(screen).join("\n");
    }
    const frame = address === active ? screenFrame(lastScreen, screen) : null;
    if (frame !== null) {
      lastScreen = screen;
      term.write(frame + line.line);
    }
  } catch (error) {
    setStatus(String(error instanceof Error ? error.message : error));
  }
}

async function newTerminal() {
  try {
    const terminal = await rpc("terminals.open", {});
    update(showPanelView(shell, "terminal"));
    await refreshList();
    select(terminal.address);
    setStatus("");
  } catch (error) {
    setStatus(String(error instanceof Error ? error.message : error));
  }
}

async function killTerminal() {
  if (!active) {
    return;
  }
  const address = active;
  try {
    await rpc("terminals.kill", { address });
    terminals = terminals.filter((terminal) => terminal.address !== address);
    select(null);
    await refreshList();
  } catch (error) {
    setStatus(String(error instanceof Error ? error.message : error));
  }
}

term.onData((/** @type {string} */ data) => {
  if (!active) {
    return;
  }
  const result = applyInput(line, data);
  line = result.state;
  if (result.echo) {
    term.write(result.echo);
  }
  if (!result.ops.length) {
    return;
  }
  const address = active;
  inputChain = inputChain
    .then(() => rpc("terminals.input", { address, ops: result.ops }))
    .then(() => pollScreen())
    .catch((error) => setStatus(String(error instanceof Error ? error.message : error)));
});

/** @type {Record<string, () => void>} */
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
$("term-new").onclick = commands["workbench.action.terminal.new"];
$("term-kill").onclick = commands["workbench.action.terminal.kill"];
$("panel-close").onclick = commands["workbench.action.togglePanel"];
$("editor-body").ondblclick = () => {
  if (shell.view === "chat") {
    void openAgent();
  }
};
$("statusbar").onclick = (event) => {
  if (shell.view !== "chat" || !(event.target instanceof HTMLElement)) {
    return;
  }
  const command = event.target.dataset.command;
  if (command === "model" || command === "sessions" || command === "tools" || command === "review") {
    void agentCommand(command);
  }
};

renderLayout();
renderStatus();
// No terminal is picked at start: typing must never land in an agent terminal by accident.
await refreshList();
setInterval(() => void pollScreen(), POLL_SCREEN_MS);
setInterval(() => void refreshList(), POLL_LIST_MS);
