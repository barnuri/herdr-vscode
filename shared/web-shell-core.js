// Pure layout state of the web workbench shell (activity bar, side bar, panel), mirroring VS Code's
// behavior: clicking the active activity icon hides the side bar, ⌘B toggles it, ⌘J toggles the
// panel, ⌃` toggles the terminal, ⌃⇧` opens a new terminal. No DOM, so node tests cover it.

/** @typedef {{ id: string, title: string, icon: string }} ActivityView */
/** @typedef {{ view: string, sidebar: boolean, panel: boolean, panelView: string }} ShellState */

// Run and Debug and Extensions are not listed: both are Blocked in the roadmap (DB-01, XT-02) and the web has no view for them.
/** @type {readonly ActivityView[]} */
export const ACTIVITY_VIEWS = Object.freeze([
  { id: "explorer", title: "Explorer", icon: "📄" },
  { id: "search", title: "Search", icon: "🔍" },
  { id: "scm", title: "Source Control", icon: "⑂" },
  { id: "graph", title: "Git History", icon: "⎇" },
  { id: "ci", title: "CI / CD", icon: "◉" },
  { id: "browser", title: "Browser", icon: "◎" },
  { id: "chat", title: "Chat", icon: "✦" },
  { id: "running", title: "Running", icon: "▶" },
  { id: "scripts", title: "NPM Scripts", icon: "npm" },
  { id: "projects", title: "Projects", icon: "P" },
  { id: "pending", title: "Pending Repos", icon: "!" },
  { id: "updates", title: "Updates", icon: "↑" },
]);

// The activity bar buttons of the web shell, in order. "changes" is the Source Control button (see activityButtonOf).
// Every ACTIVITY_VIEWS entry has a button here: tests/web-shell.test.mjs checks it.
/** @type {readonly string[]} */
export const WEB_ACTIVITY_BAR = Object.freeze(["explorer", "search", "changes", "graph", "ci", "browser", "chat", "running", "scripts", "projects", "pending", "updates"]);

/** @type {readonly { id: string, title: string }[]} */
export const PANEL_VIEWS = Object.freeze([
  { id: "problems", title: "Problems" },
  { id: "output", title: "Output" },
  { id: "terminal", title: "Terminal" },
  { id: "ports", title: "Ports" },
]);

// A compact (phone) screen starts with the side bar hidden: the side bar covers the whole editor there, tab strip included.
/** @param {boolean} [compact] @returns {ShellState} */
export const initialShell = (compact = false) => ({ view: "explorer", sidebar: !compact, panel: true, panelView: "terminal" });

// Several view ids open the same view as one activity bar button (Source Control, Git History, Explorer).
const ACTIVITY_BUTTON_OF_VIEW = Object.freeze({ scm: "changes", history: "graph", workspace: "explorer" });

/** The activity bar button that marks `view` as open. @param {string} view @returns {string} */
export const activityButtonOf = (view) => ACTIVITY_BUTTON_OF_VIEW[view] ?? view;

// VS Code: the active icon hides the side bar; another icon shows the side bar with that view.
/** @param {ShellState} state @param {string} view @returns {ShellState} */
export function clickActivity(state, view) {
  if (state.view === view) {
    return { ...state, sidebar: !state.sidebar };
  }
  return { ...state, view, sidebar: true };
}

/** @param {ShellState} state @param {string} view @returns {ShellState} */
export function restoreActivity(state, view) {
  return { ...state, view, sidebar: true };
}

/** @param {ShellState} state @returns {ShellState} */
export const toggleSidebar = (state) => ({ ...state, sidebar: !state.sidebar });

// A desktop sidebar cannot stay open over a phone-sized main surface after the viewport narrows.
/** @param {ShellState} state @param {boolean} wasCompact @param {boolean} compact @returns {ShellState} */
export const resizeShell = (state, wasCompact, compact) => (!wasCompact && compact && state.sidebar ? { ...state, sidebar: false } : state);

/** @param {ShellState} state @returns {ShellState} */
export const togglePanel = (state) => ({ ...state, panel: !state.panel });

// workbench.action.terminal.toggleTerminal: hides the panel only when it already shows the terminal.
/** @param {ShellState} state @returns {ShellState} */
export function toggleTerminal(state) {
  if (state.panel && state.panelView === "terminal") {
    return { ...state, panel: false };
  }
  return { ...state, panel: true, panelView: "terminal" };
}

/** @param {ShellState} state @param {string} panelView @param {boolean} [compact] @returns {ShellState} */
export const showPanelView = (state, panelView, compact = false) => ({ ...state, panel: true, panelView, sidebar: compact ? false : state.sidebar });

// Opening a file on a compact (phone) screen hides the side bar so the editor is visible.
/** @param {ShellState} state @param {boolean} [compact] @returns {ShellState} */
export const showFile = (state, compact = false) => (compact ? { ...state, sidebar: false } : state);

/** @typedef {{ key: string, ctrlKey?: boolean, metaKey?: boolean, shiftKey?: boolean, altKey?: boolean, code?: string }} KeyLike */

// The VS Code command bound to a key event, or null. `mac` picks ⌘ over Ctrl for ⌘B, ⌘J and ⌘⇧E/F/G/R.
// ⌘⇧E explorer, ⌘⇧F search, ⌘⇧G source control, ⌘⇧R running (the titles in shared/web-mods-core.js).
const SHIFT_VIEW_KEYS = Object.freeze({ e: "explorer", f: "search", g: "scm", r: "running" });
/** @param {KeyLike} event @param {boolean} mac @returns {string | null} */
export function commandForKey(event, mac) {
  const primary = mac ? event.metaKey : event.ctrlKey;
  const backquote = event.code === "Backquote" || event.key === "`" || event.key === "~";
  if (event.ctrlKey && backquote && !event.altKey) {
    return event.shiftKey ? "workbench.action.terminal.new" : "workbench.action.terminal.toggleTerminal";
  }
  if (primary && !event.shiftKey && !event.altKey) {
    const key = event.key.toLowerCase();
    if (key === "b") {
      return "workbench.action.toggleSidebarVisibility";
    }
    if (key === "j") {
      return "workbench.action.togglePanel";
    }
    if (key === "p") {
      return "workbench.action.quickOpen";
    }
    if (key === ",") {
      return "workbench.action.openSettings";
    }
  }
  if (event.key === "F1" && !primary && !event.shiftKey && !event.altKey) {
    return "workbench.action.showCommands";
  }
  if (primary && event.shiftKey && !event.altKey) {
    if (event.key.toLowerCase() === "p") {
      return "workbench.action.showCommands";
    }
    const view = SHIFT_VIEW_KEYS[/** @type {keyof typeof SHIFT_VIEW_KEYS} */ (event.key.toLowerCase())];
    if (view) {
      return `workbench.view.${view}`;
    }
  }
  return null;
}

/** @typedef {{ id: string, title: string, keys: string }} WebCommand */

// Every command the web workbench runs, in palette order. `keys` is "" for a command without a key.
// "mod" is ⌘ on a Mac and Ctrl elsewhere. The key rows must match commandForKey above.
/** @type {readonly WebCommand[]} */
export const WEB_COMMANDS = Object.freeze([
  { id: "workbench.action.showCommands", title: "Show All Commands", keys: "mod+shift+P" },
  { id: "workbench.action.quickOpen", title: "Go to File...", keys: "mod+P" },
  { id: "workbench.action.openSettings", title: "Preferences: Open Settings", keys: "mod+," },
  { id: "workbench.action.openGlobalKeybindings", title: "Preferences: Open Keyboard Shortcuts", keys: "" },
  { id: "workbench.action.toggleSidebarVisibility", title: "View: Toggle Primary Side Bar Visibility", keys: "mod+B" },
  { id: "workbench.action.togglePanel", title: "View: Toggle Panel Visibility", keys: "mod+J" },
  { id: "workbench.view.explorer", title: "View: Show Explorer", keys: "mod+shift+E" },
  { id: "workbench.view.search", title: "View: Show Search", keys: "mod+shift+F" },
  { id: "workbench.view.scm", title: "View: Show Source Control", keys: "mod+shift+G" },
  { id: "workbench.view.running", title: "View: Show Running", keys: "mod+shift+R" },
  { id: "workbench.view.graph", title: "View: Show Git History", keys: "" },
  { id: "workbench.view.ci", title: "View: Show CI / CD", keys: "" },
  { id: "workbench.view.scripts", title: "View: Show NPM Scripts", keys: "" },
  { id: "workbench.view.projects", title: "View: Show Projects", keys: "" },
  { id: "workbench.view.pending", title: "View: Show Pending Repos", keys: "" },
  { id: "workbench.view.updates", title: "View: Show Updates", keys: "" },
  { id: "workbench.action.terminal.toggleTerminal", title: "View: Toggle Terminal", keys: "ctrl+`" },
  { id: "workbench.action.terminal.new", title: "Terminal: Create New Terminal", keys: "ctrl+shift+`" },
  { id: "workbench.action.terminal.kill", title: "Terminal: Kill the Active Terminal Instance", keys: "" },
]);

const MAC_KEY_SYMBOLS = Object.freeze({ mod: "⌘", ctrl: "⌃", shift: "⇧", alt: "⌥" });
const KEY_NAMES = Object.freeze({ mod: "Ctrl", ctrl: "Ctrl", shift: "Shift", alt: "Alt" });

// "mod+shift+P" -> "⇧⌘P" on a Mac (VS Code order ⌃⌥⇧⌘), "Ctrl+Shift+P" elsewhere. "" stays "".
/** @param {string} keys @param {boolean} mac @returns {string} */
export function keyLabel(keys, mac) {
  if (!keys) { return ""; }
  const parts = keys.split("+");
  const key = /** @type {string} */ (parts.pop());
  const names = parts.map((part) => (part === "mod" && !mac ? "ctrl" : part));
  if (!mac) { return [...names.map((name) => KEY_NAMES[/** @type {keyof typeof KEY_NAMES} */ (name)]), key].join("+"); }
  const order = ["ctrl", "alt", "shift", "mod"];
  const symbols = order.filter((name) => names.includes(name)).map((name) => MAC_KEY_SYMBOLS[/** @type {keyof typeof MAC_KEY_SYMBOLS} */ (name)]);
  return symbols.join("") + key;
}

// Command palette filter: every word of the query appears in the title. Titles that start with the
// query come first. The order of the list is kept otherwise.
/** @param {string} query @param {readonly WebCommand[]} [commands] @returns {WebCommand[]} */
export function filterCommands(query, commands = WEB_COMMANDS) {
  const words = String(query ?? "").toLowerCase().split(/\s+/u).filter(Boolean);
  const hits = commands.filter((command) => {
    const title = command.title.toLowerCase();
    return words.every((word) => title.includes(word));
  });
  const first = String(query ?? "").trim().toLowerCase();
  const starts = (/** @type {WebCommand} */ command) => (first && command.title.toLowerCase().startsWith(first) ? 0 : 1);
  return hits.map((command, index) => ({ command, index })).sort((a, b) => starts(a.command) - starts(b.command) || a.index - b.index).map((entry) => entry.command);
}

// Rows of the Keyboard Shortcuts view: one per command, with the key label for `mac`. A query matches
// the title, the command id or the key label.
/** @param {boolean} mac @param {string} [query] @returns {{ id: string, title: string, keys: string }[]} */
export function shortcutRows(mac, query = "") {
  const words = String(query ?? "").toLowerCase().split(/\s+/u).filter(Boolean);
  return WEB_COMMANDS
    .map((command) => ({ id: command.id, title: command.title, keys: keyLabel(command.keys, mac) }))
    .filter((row) => {
      const text = `${row.title} ${row.id} ${row.keys}`.toLowerCase();
      return words.every((word) => text.includes(word));
    });
}
