// Untitled buffers (VS Code's "Untitled-N"): their names and where Save As writes them. Pure.
export const UNTITLED_PREFIX = "Untitled-";
export const SAVE_AS_KEY = "herdr-vscode.untitled.saveas";
export const UNTITLED_COUNTER_KEY = "herdr-vscode.untitled.next";
export const CLOSE_EDITOR_KEY = "herdr-vscode.editor.close";
export const CLOSE_READY_KEY = "herdr-vscode.editor.closeReady";
export const DIRTY_EDITORS_KEY = "herdr-vscode.editor.dirtyPanes";
const UNTITLED_NAME = /^Untitled-(\d+)$/;
const FOLDER_ONLY = new Set(["~", ".", ".."]);

/** @param {unknown} name */
export const isUntitledName = (name) => UNTITLED_NAME.test(String(name ?? ""));

// The dirty marker an untitled buffer shares in shared("herdr-vscode.dirty").
/** @param {string} id */
export const untitledDirtyKey = (id) => `untitled:${id}`;

/** @param {{id: string, name: string, folder: string}} spec */
export const untitledFile = ({ id, name, folder }) => ({ root: folder, rel: name, untitled: true, bufferId: id });

/** @param {{bufferId?: string, untitled?: boolean}} file @param {string} id */
export const matchesUntitledBuffer = (file, id) => Boolean(id && file?.bufferId === id);

/** @param {string} captured @param {string} current @param {string} written */
export function finishSaveAs(captured, current, written) {
  const replace = captured === current && current !== written;
  return { replace, dirty: (replace ? written : current) !== written };
}

/** @param {string} action @param {boolean} succeeded @param {boolean} dirty */
export const canFinishClose = (action, succeeded, dirty) => succeeded && (action === "discard" || (action === "save" && !dirty));

// The next free number: past the window's counter and every Untitled-N tab still open.
/**
 * @param {unknown[]} tabNames
 * @param {number} [counter]
 */
export function nextUntitledNumber(tabNames, counter = 0) {
  const open = tabNames.map((name) => Number(UNTITLED_NAME.exec(String(name ?? ""))?.[1] ?? 0));
  return Math.max(counter, ...open, 0) + 1;
}

/** @param {string} path */
function normalize(path) {
  /** @type {string[]} */
  const parts = [];
  for (const part of path.split("/")) {
    if (part === "..") {
      parts.pop();
    } else if (part && part !== ".") {
      parts.push(part);
    }
  }
  return `/${parts.join("/")}`;
}

// The Save As answer as { path, dir, name }, or { error }. "~/x" is in home; a relative path is in
// `folder` (the active repo); "." and ".." are resolved.
/**
 * @param {unknown} answer
 * @param {string | null | undefined} folder
 * @param {string} home
 */
export function resolveSaveAs(answer, folder, home) {
  const text = String(answer ?? "").trim();
  if (!text) {
    return { error: "Type a file name." };
  }
  if (text.endsWith("/") || FOLDER_ONLY.has(text.split("/").pop() ?? "")) {
    return { error: "That is a folder: add a file name." };
  }
  let absolute = text;
  if (text === "~" || text.startsWith("~/")) {
    absolute = `${home}${text.slice(1)}`;
  } else if (!text.startsWith("/")) {
    absolute = `${folder || home}/${text}`;
  }
  const path = normalize(absolute);
  const cut = path.lastIndexOf("/");
  const name = path.slice(cut + 1);
  if (!name) {
    return { error: "That is a folder: add a file name." };
  }
  return { path, dir: path.slice(0, cut) || "/", name };
}

// The empty editor's tab: its only pane is the empty-editor mod, never a terminal.
/**
 * @typedef {{ id?: string, tab?: string, mod?: string, terminal?: boolean }} PaneInfo
 * @param {string} tabId
 * @param {PaneInfo[]} allPanes
 * @param {string} emptyMod
 */
export function isEmptyEditorTab(tabId, allPanes, emptyMod) {
  const own = allPanes.filter((pane) => pane.tab === tabId);
  return own.length === 1 && own[0].mod === emptyMod && !own[0].terminal;
}

// What a tab.close log line needs: the tab and every pane in it, terminals marked.
/**
 * @param {{ id: string, name?: string }} tab
 * @param {PaneInfo[]} allPanes
 * @param {string} reason
 */
export function closeDetail(tab, allPanes, reason) {
  const own = allPanes.filter((pane) => pane.tab === tab.id);
  return { reason, tab: tab.id, name: tab.name, panes: own.map((pane) => pane.id), terminals: own.filter((pane) => pane.terminal).map((pane) => pane.id) };
}
