// Pure layout state of the web workbench shell (activity bar, side bar, panel), mirroring VS Code's
// behavior: clicking the active activity icon hides the side bar, ⌘B toggles it, ⌘J toggles the
// panel, ⌃` toggles the terminal, ⌃⇧` opens a new terminal. No DOM, so node tests cover it.

/** @typedef {{ id: string, title: string, icon: string }} ActivityView */
/** @typedef {{ view: string, sidebar: boolean, panel: boolean, panelView: string }} ShellState */

/** @type {readonly ActivityView[]} */
export const ACTIVITY_VIEWS = Object.freeze([
  { id: "explorer", title: "Explorer", icon: "📄" },
  { id: "search", title: "Search", icon: "🔍" },
  { id: "scm", title: "Source Control", icon: "⑂" },
  { id: "graph", title: "Git History", icon: "⎇" },
  { id: "ci", title: "CI / CD", icon: "◉" },
  { id: "debug", title: "Run and Debug", icon: "▷" },
  { id: "browser", title: "Browser", icon: "◎" },
  { id: "chat", title: "Chat", icon: "✦" },
  { id: "running", title: "Running", icon: "▶" },
  { id: "scripts", title: "NPM Scripts", icon: "npm" },
  { id: "projects", title: "Projects", icon: "P" },
  { id: "pending", title: "Pending Repos", icon: "!" },
  { id: "updates", title: "Updates", icon: "↑" },
  { id: "extensions", title: "Extensions", icon: "⊞" },
]);

/** @type {readonly { id: string, title: string }[]} */
export const PANEL_VIEWS = Object.freeze([
  { id: "problems", title: "Problems" },
  { id: "output", title: "Output" },
  { id: "terminal", title: "Terminal" },
  { id: "ports", title: "Ports" },
]);

/** @returns {ShellState} */
export const initialShell = () => ({ view: "explorer", sidebar: true, panel: true, panelView: "terminal" });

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
  }
  if (primary && event.shiftKey && !event.altKey) {
    const view = SHIFT_VIEW_KEYS[/** @type {keyof typeof SHIFT_VIEW_KEYS} */ (event.key.toLowerCase())];
    if (view) {
      return `workbench.view.${view}`;
    }
  }
  return null;
}
