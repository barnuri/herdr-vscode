// The bottom panel's terminal list when terminals live in the panel (terminal.inPanel): which
// tabs are terminal tabs (hidden from the editor tab bar), the terminals the panel lists, and
// the editor tab to show again when a terminal tab gets selected.

const TITLE_PREFIX = /^[A-Z]{1,4} \| /;
const SHELL_TITLE = /^Current Folder:/;

/**
 * @typedef {{ tab?: string, terminal?: string, address?: string, focused?: boolean, title?: string, app?: string, agent?: string,
 *   cwd?: string, status?: string, program?: { name?: string, agent?: boolean } | null, labels?: Record<string, string> }} TermPane
 */

// Agent titles look like "OC | session title"; shells set "Current Folder: ~/x".
/** @param {unknown} title @param {unknown} label */
export function displayTitle(title, label) {
  const clean = String(title ?? "").trim().replace(TITLE_PREFIX, "");
  if (!clean || SHELL_TITLE.test(clean) || clean.toLowerCase() === String(label).toLowerCase()) {
    return "";
  }
  return clean;
}

// A tab with terminals and no mod pane. Mixed tabs (a terminal beside a file) stay editor tabs.
/** @param {string} tabId @param {TermPane[] | null | undefined} panes */
export function isTerminalTab(tabId, panes) {
  const inTab = (panes ?? []).filter((pane) => pane.tab === tabId);
  return inTab.some((pane) => pane.terminal) && !inTab.some((pane) => !pane.terminal);
}

/** @param {{ tabs?: { id: string }[] } | null | undefined} space @param {TermPane[]} panes */
export function editorTabs(space, panes) {
  return (space?.tabs ?? []).filter((tab) => !isTerminalTab(tab.id, panes));
}

// The editor tab to show in place of a terminal tab: the most recent one, else the first.
/** @param {{ tabs?: { id: string }[] } | null | undefined} space @param {TermPane[]} panes @param {string[]} [mru] */
export function fallbackTab(space, panes, mru = []) {
  const editors = editorTabs(space, panes);
  const ids = new Set(editors.map((tab) => tab.id));
  return mru.find((id) => ids.has(id)) ?? editors[0]?.id ?? null;
}

// The terminal a selected terminal tab stands for: its focused pane, else its agent, else its first.
/** @param {string} tabId @param {TermPane[] | null | undefined} panes */
export function leadTerminal(tabId, panes) {
  const inTab = (panes ?? []).filter((pane) => pane.tab === tabId && pane.terminal);
  return (inTab.find((pane) => pane.focused) ?? inTab.find((pane) => pane.program?.agent) ?? inTab[0])?.terminal ?? null;
}

/** @param {TermPane} source @param {object} extra */
function entryOf(source, extra) {
  const label = source.program?.name ?? source.app ?? source.agent ?? "zsh";
  return {
    address: source.terminal ?? source.address,
    label,
    title: displayTitle(source.title, label),
    program: source.program ?? null,
    cwd: source.cwd ?? null,
    status: source.status ?? null,
    ...extra,
  };
}

// Every terminal the panel lists, in Herdr's order (spaces, tabs, panes), then the panel's own
// shells in the order they were started.
// spaces: spaces(); panes: panes(); owned: the panel's paneless shells (terminals() entries,
// `labels[spaceLabel]` names their space; none: every space); order: their addresses in start order;
// scope: "space" (spaceId's terminals) or "all"; inPanel false: only the panel's own shells.
/**
 * @param {{ spaces?: { id: string, tabs?: { id: string }[] }[], panes?: TermPane[], owned?: TermPane[], order?: string[],
 *   scope?: string, spaceId?: string | null, inPanel?: boolean, spaceLabel?: string }} args
 */
export function panelTerminals({ spaces = [], panes = [], owned = [], order = [], scope = "space", spaceId = null, inPanel = true, spaceLabel = "" }) {
  /** @param {string | null | undefined} id */
  const inScope = (id) => scope === "all" || !id || id === spaceId;
  const tabSpace = new Map(spaces.flatMap((space) => (space.tabs ?? []).map((tab) => [tab.id, space.id])));
  const fromTabs = inPanel
    ? panes.filter((pane) => pane.terminal && isTerminalTab(pane.tab, panes) && inScope(tabSpace.get(pane.tab)))
      .map((pane) => entryOf(pane, { tab: pane.tab, space: tabSpace.get(pane.tab) ?? null, owned: false }))
    : [];
  /** @param {string | undefined} address */
  const rank = (address) => {
    const index = order.indexOf(address);
    return index < 0 ? order.length : index;
  };
  const own = owned.filter((terminal) => inScope(terminal.labels?.[spaceLabel]))
    .sort((a, b) => rank(a.address) - rank(b.address))
    .map((terminal) => entryOf(terminal, { tab: null, space: terminal.labels?.[spaceLabel] ?? null, owned: true }));
  // One row per terminal: the same address twice (a tab's pane and an owned shell, or a synced pane) gives two rows with one id, and only one answers clicks.
  const seen = new Set();
  return [...fromTabs, ...own].filter((entry) => !seen.has(entry.address) && seen.add(entry.address));
}

// The terminal to keep showing: the current one while listed, else the last listed.
/** @param {string | null | undefined} current @param {{ address?: string }[]} entries */
export function pickShown(current, entries) {
  return entries.some((entry) => entry.address === current) ? current : entries[entries.length - 1]?.address ?? null;
}

// EX-05 Open Editors: the active space's tabs in tab order, without put-away ones and, when
// terminals live in the panel, without terminal tabs (the editor tab bar shows the same set).
/**
 * @template {{ id: string, settled?: boolean, index?: number }} T
 * @param {{ tabs?: T[] } | null | undefined} space
 * @param {TermPane[] | null | undefined} panes @param {boolean} hideTerminals
 * @returns {T[]}
 */
export function openEditorTabs(space, panes, hideTerminals) {
  return (space?.tabs ?? [])
    .filter((tab) => !tab.settled && !(hideTerminals && isTerminalTab(tab.id, panes)))
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
}

// POSIX single-quote a path for a shell command line ("a b's" -> 'a b'\''s').
/** @param {string} text */
export const shellQuote = (text) => (/^[\w@%+=:,./-]+$/.test(text) ? text : `'${String(text).replace(/'/g, "'\\''")}'`);

// Terminal: Run Active File In Active Terminal (TM-10): the line VS Code sends, the file's path.
/** @param {{ root: string, rel: string } | null | undefined} file */
export const runFileLine = (file) => (file?.root && file.rel ? shellQuote(`${file.root}/${file.rel}`) : null);

// Terminal: Run Recent Command / Go to Recent Directory (TM-12): a zsh or bash history file ->
// { commands, dirs }, newest first, no repeats. zsh's ": <time>:<secs>;" prefix and "\" line
// continuations are handled; `cd <dir>` lines name the directories.
/** @param {string} entry @param {string} home */
function historyDirectory(entry, home) {
  const word = /^cd[ \t]+([^\n]+)$/.exec(entry)?.[1];
  if (!word) {
    return null;
  }
  const single = /^'([^']+)'$/.exec(word)?.[1];
  const double = /^"([^"$`\\!]+)"$/.exec(word)?.[1];
  const literal = single ?? double;
  if (literal?.startsWith("/")) {
    return literal;
  }
  const quotedHome = /^"(\$(?:HOME|\{HOME\})(?:\/[^"$`\\!]*)?)"$/.exec(word)?.[1];
  const absolute = (quotedHome ?? word).replace(/^\$\{HOME\}(?=\/|$)/, "$HOME");
  const fromHome = quotedHome ? /^\$HOME(\/.*)?$/.exec(absolute) : /^(?:~|\$HOME)(\/[-\w@%+=:,./]*)?$/.exec(absolute);
  if (!literal && fromHome && home.startsWith("/")) {
    return `${home.replace(/\/$/, "")}${fromHome[1] ?? ""}` || "/";
  }
  return /^\/[-\w@%+=:,./]*$/.test(word) ? word : null;
}

/** @param {unknown} text @param {number} [max] @param {string} [home] @returns {{ commands: string[], dirs: string[] }} */
export function parseShellHistory(text, max = 20, home = "") {
  /** @type {string[]} */
  const entries = [];
  let pending = "";
  for (const raw of String(text ?? "").split("\n")) {
    const line = pending ? raw : raw.replace(/^: \d+:\d+;/, "");
    if (line.endsWith("\\")) {
      pending += `${line.slice(0, -1)}\n`;
      continue;
    }
    entries.push(`${pending}${line}`.trim());
    pending = "";
  }
  /** @param {string[]} list */
  const newestUnique = (list) => [...new Set(list.reverse())].slice(0, max);
  const commands = entries.filter((entry) => entry && !/^(cd|ls|clear|exit)\b\s*$/.test(entry));
  const dirs = entries.map((entry) => historyDirectory(entry, home)).filter((dir) => dir !== null);
  return { commands: newestUnique(commands), dirs: newestUnique(dirs) };
}

// Where a new panel terminal starts (TM-13): a split starts in the shown terminal's folder (VS Code's
// terminal.integrated.splitCwd "inherited"); a new one in the context repo, else its folder, else home.
/** @param {{ split?: boolean, shownCwd?: string | null, rootPath?: string | null, contextCwd?: string | null, home: string }} args */
export function newTerminalCwd({ split = false, shownCwd = null, rootPath = null, contextCwd = null, home }) {
  if (split && shownCwd) {
    return shownCwd;
  }
  return rootPath ?? contextCwd ?? home;
}

/** @type {Map<string, {name:string, args?:Record<string, unknown>}>} */
const TERMINAL_KEY_COMMANDS = new Map([
  ["terminal.selectAll", { name: "terminal.select_all" }],
  ["terminal.copy", { name: "terminal.copy" }],
  ["terminal.clearSelection", { name: "terminal.clear_selection" }],
  ["terminal.rightClickProgram", { name: "terminal.right_click", args: { to: "program" } }],
  ["terminal.rightClickMenu", { name: "terminal.right_click", args: { to: "menu" } }],
  ["terminal.scrollTop", { name: "terminal.scroll", args: { to: "top" } }],
  ["terminal.scrollBottom", { name: "terminal.scroll", args: { to: "bottom" } }],
  ["terminal.scrollUp", { name: "terminal.scroll", args: { lines: -1 } }],
  ["terminal.scrollDown", { name: "terminal.scroll", args: { lines: 1 } }],
  ["terminal.scrollPageUp", { name: "terminal.scroll", args: { pages: -1 } }],
  ["terminal.scrollPageDown", { name: "terminal.scroll", args: { pages: 1 } }],
]);

/** @param {string|null|undefined} address */
export function terminalMouseCommands(address) {
  if (!address) {
    return [];
  }
  return [
    { id: "selectAll", label: "Select All", icon: "select-all", command: terminalKeyCommand("terminal.selectAll", address) },
    { id: "copy", label: "Copy", icon: "copy", command: terminalKeyCommand("terminal.copy", address) },
    { id: "scrollTop", label: "Scroll to Top", icon: "chevron-up", command: terminalKeyCommand("terminal.scrollTop", address) },
    { id: "scrollBottom", label: "Scroll to Bottom", icon: "chevron-down", command: terminalKeyCommand("terminal.scrollBottom", address) },
    { id: "rightClickProgram", label: "Right-click: Program", icon: "mouse-pointer", command: terminalKeyCommand("terminal.rightClickProgram", address) },
    { id: "rightClickMenu", label: "Right-click: Menu", icon: "menu", command: terminalKeyCommand("terminal.rightClickMenu", address) },
  ].filter((entry) => entry.command);
}

/** @param {string} id @param {string|null|undefined} address @returns {{name:string,args?:Record<string,unknown>}|null} */
export function terminalKeyCommand(id, address) {
  const command = TERMINAL_KEY_COMMANDS.get(id);
  if (!command || !address) {
    return null;
  }
  return command.name === "terminal.copy" ? { name: command.name } : { name: command.name, args: { ...command.args, terminal: address } };
}

export const TERMINAL_ACTION_KEY = "herdr-vscode.panel.action";
export const EDITOR_RUN_SELECTION_KEY = "herdr-vscode.editor.runSelection";
export const EDITOR_RUN_SELECTION_MAX_AGE_MS = 1500;

/** @param {string|null} pane @param {string|null} address @param {{pane:string,mod?:string|null}[]} panes
 * @param {(key:string,value:unknown)=>unknown} publish @param {(title:string)=>unknown} warn */
export function requestEditorSelection(pane, address, panes, publish, warn) {
  if (!pane || !panes.some((entry) => entry.pane === pane && entry.mod === "herdr-vscode-files")) {
    return warn("Focus the file editor with the selection first");
  }
  if (!address) {
    return warn("No terminal selected");
  }
  return publish(EDITOR_RUN_SELECTION_KEY, { pane, address, at: Date.now() });
}

/** @param {string} address @param {boolean} hasSelection @param {string} direction */
export function selectionCommands(address, hasSelection, direction) {
  const adjust = { name: "terminal.adjust_selection", args: { terminal: address, direction } };
  return hasSelection ? [adjust] : [{ name: "terminal.select", args: { terminal: address, at: "cursor" } }, adjust];
}

/** @param {string} address @param {string|null|undefined} focusedAddress @param {boolean} hasSelection @param {boolean} clear @returns {{name:string,args?:Record<string,unknown>}[]} */
export function copySelectionCommands(address, focusedAddress, hasSelection, clear) {
  if (!hasSelection || address !== focusedAddress) {
    return [];
  }
  const copy = { name: "terminal.copy" };
  return clear ? [copy, { name: "terminal.clear_selection", args: { terminal: address } }] : [copy];
}

/** @param {string} pane @param {string|undefined} owner @param {{value:()=>string,selected_range:()=>{start:number,end:number}}|null|undefined} editor */
export function explicitSelection(pane, owner, editor) {
  if (!editor || pane !== owner) {
    return null;
  }
  const { start, end } = editor.selected_range();
  const text = editor.value().slice(start, end);
  return text.trim() ? text : "";
}

/** @param {any} terminal @returns {string[]|null} */
export function reusableShellArgv(terminal) {
  const argv = terminal?.argv;
  if (!Array.isArray(argv) || !/^\/(?:[\w.-]+\/)*(?:zsh|bash|fish)$/.test(argv[0] ?? "") ||
      argv.slice(1).some((arg) => !["-l", "--login", "-i", "--interactive"].includes(arg)) ||
      !terminal.pid || terminal.foreground?.pid !== terminal.pid || terminal.address?.includes("/")) {
    return null;
  }
  return argv;
}

/** @param {{harness?:string|null, model?:string|null}} args */
export function agentArgs({ harness = "opencode", model = "" } = {}) {
  const name = String(harness || "opencode").trim();
  const args = [name];
  const selected = String(model).trim();
  if (selected && ["opencode", "claude", "codex"].includes(name)) {
    args.push("--model", selected);
  }
  return args;
}
