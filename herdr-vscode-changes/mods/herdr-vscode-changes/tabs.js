// Files owns its resource and requests per pane. Other viewers keep one reusable tab per space.
import { exec, focused, panes, spaces, run, shared, setShared } from "herdr";
import { randomUUID } from "crypto";
import { editorTarget, keepEditor, matchingPaneIds, resourceKey } from "./editor-tabs-core.js";
import { getSetting } from "./settings.js";
import { fileSettingsContext } from "./settings-core.js";
import { logError } from "./log.js";
import { NAV_KEY, NAV_LINE_KEY, navFileKey, restoredLine, visitLocation } from "./nav-core.js";
import { DIRTY_EDITORS_KEY } from "./untitled-core.js";
import { fileLocation } from "./text-core.js";

const PENDING_MS = 2000;
const CREATE_TIMEOUT_MS = 5000;
const MAX_RECENT_FILES = 50;
const KEPT_TABS_KEY = "herdr-vscode.tabs.kept";
const RECENT_FILES_KEY = "herdr-vscode.goto.recent";
const FILES_MOD = "herdr-vscode-files";
const PREVIEW_MODS = [FILES_MOD, "herdr-vscode-changes"];
const EDITORS_KEY = "herdr-vscode.files.panes";
const PENDING_EDITORS_KEY = "herdr-vscode.files.opening";

/** @param {string} mod */
const viewKey = (mod) => `${mod}.view`;

// Tabs you kept (double-click a preview in herdr-vscode-tabs) hold their own file and are never reused.
// shared("herdr-vscode.tabs.kept") = { [tabId]: { mod, value } }.
/** @returns {Record<string, {mod: string, value: any}>} */
export const keptTabs = () => /** @type {Record<string, {mod: string, value: any}>} */ (shared(KEPT_TABS_KEY) ?? {});

export const fileEditors = () => /** @type {Record<string, any>} */ (shared(EDITORS_KEY) ?? {});

/** @param {string} pane @param {Record<string, any>} fields */
export function updateFileEditor(pane, fields) {
  const editors = fileEditors();
  const editor = { ...editors[pane], ...fields, pane };
  setShared(EDITORS_KEY, { ...editors, [pane]: editor });
  return editor;
}

export function pruneFileEditors() {
  const editors = fileEditors();
  const live = new Set(panes().map((pane) => pane.pane));
  const next = Object.fromEntries(Object.entries(editors).filter(([id]) => live.has(id)));
  if (Object.keys(next).length !== Object.keys(editors).length) {
    setShared(EDITORS_KEY, next);
  }
}

/** @param {string} tab @param {string | null} [pane] */
export function tabFileEditor(tab, pane = focused()?.pane ?? null) {
  const editors = fileEditors();
  const inTab = panes().filter((candidate) => candidate.tab === tab);
  return inTab.map((candidate) => editors[candidate.pane]).filter(Boolean)
    .reduce((first, editor) => editor.pane === pane ? editor : first ?? editor, null);
}

/** @param {string} space @param {import('./nav-core.js').Location} location @param {boolean} [jump] */
export function recordEditorLocation(space, location, jump = false) {
  const all = /** @type {Record<string, any>} */ (shared(NAV_KEY) ?? {});
  const history = all[space] ?? { list: [], at: -1 };
  const next = visitLocation(history, location, jump);
  if (history !== next) {
    setShared(NAV_KEY, { ...all, [space]: next });
  }
}

/** @param {any} editor */
export function editorLine(editor) {
  const lines = /** @type {Record<string, any>} */ (shared(NAV_LINE_KEY) ?? {});
  return editor?.value?.rel ? restoredLine(lines[editor.pane], navFileKey(editor.value)) : null;
}

/** @param {any} props @param {string|null} preferred */
export async function filePaneIdentity(props, preferred) {
  const live = panes().filter((pane) => pane.mod === FILES_MOD);
  const registered = Object.values(fileEditors()).find((editor) => editor.token && editor.token === props.editorToken);
  if (registered) {
    return live.find((pane) => pane.pane === registered.pane) ?? null;
  }
  if (props.editorToken) {
    // CLI-created panes register from its reply. A restored pane can fall back to its token.
    const opening = Object.values(/** @type {Record<string, any>} */ (shared(PENDING_EDITORS_KEY) ?? {}));
    if (props.managed && opening.some((entry) => entry.token === props.editorToken && Date.now() - entry.at <= CREATE_TIMEOUT_MS)) {
      return null;
    }
  }
  const editors = fileEditors();
  const candidates = live.filter((pane) => !editors[pane.pane] && (!preferred || pane.pane === preferred));
  const tabs = new Set(candidates.map((pane) => pane.tab));
  const owners = spaces().filter((space) => space.tabs.some((tab) => tabs.has(tab.id)));
  const ids = await Promise.all([...new Set(owners.map((space) => space.machine ?? null))].map(async (on) => {
    const request = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "doc.get", params: { name: "herdr-app", on } });
    const result = await exec("sh", ["-c", 'printf "%s\\n" "$1" | hc connect', "herdr-vscode-editor", request], { timeout: PENDING_MS });
    const document = JSON.parse(result.stdout).result?.value;
    const liveIds = new Set(candidates.map((pane) => pane.pane));
    return (document?.spaces ?? []).flatMap((/** @type {any} */ space) => space.tabs.flatMap((/** @type {any} */ tab) => matchingPaneIds(tab.root, liveIds, props)));
  })).catch(/** @returns {string[][]} */ () => []);
  const matches = ids.flat();
  return matches.length === 1 && !fileEditors()[matches[0]] ? candidates.find((pane) => pane.pane === matches[0]) ?? null : null;
}

/** @param {"tab.new" | "pane.split"} command @param {any} args @param {any} props @param {any} [editor] */
export async function createFileEditor(command, args, props, editor = {}) {
  const token = editor.request?.id ?? randomUUID();
  const request = { ...args, mod: FILES_MOD, props: { mode: "view", ...props, editorToken: token } };
  const location = fileLocation(props.line ?? props.file?.line, props.col ?? props.file?.col);
  const jump = location ? { id: token, ...location, value: props.file, name: args.name } : null;
  try {
    const result = await exec("herdr-app", ["do", command, JSON.stringify(request)], { timeout: CREATE_TIMEOUT_MS });
    const created = JSON.parse(result.stdout);
    if (result.code || !created.pane) {
      throw new Error(created.error ?? result.stderr.trim());
    }
    const existing = fileEditors()[created.pane];
    return updateFileEditor(created.pane, { preview: false, isolated: Boolean(props.isolated || props.history || props.file?.virtual), request: jump, ...existing, ...editor, token, value: editor.value ?? existing?.value ?? props.file ?? null });
  } catch (error) {
    void logError(FILES_MOD, "Could not open editor", String(error));
    return null;
  }
}

/**
 * @param {string} mod
 * @param {string} spaceId
 */
export function viewerTab(mod, spaceId) {
  const space = spaces().find((/** @type {any} */ candidate) => candidate.id === spaceId);
  if (mod === FILES_MOD) {
    return spaceEditors(space).find((editor) => editor.preview)?.tab ?? null;
  }
  const kept = keptTabs();
  const tabIds = new Set((space?.tabs ?? []).filter((tab) => !kept[tab.id]).map((tab) => tab.id));
  return panes().find((/** @type {any} */ pane) => pane.mod === mod && tabIds.has(pane.tab))?.tab ?? null;
}

/**
 * @param {string} tabId
 * @param {string} mod
 */
export function isPreviewTab(tabId, mod) {
  if (!PREVIEW_MODS.includes(mod) || keptTabs()[tabId]) {
    return false;
  }
  if (mod !== FILES_MOD) {
    return true;
  }
  return panes().filter((pane) => pane.tab === tabId).length === 1 && tabFileEditor(tabId)?.preview === true;
}

/** @param {any} space */
function spaceEditors(space) {
  const tabs = new Set((space?.tabs ?? []).map((/** @type {any} */ tab) => tab.id));
  const all = fileEditors();
  const dirty = /** @type {Record<string, string>} */ (shared(DIRTY_EDITORS_KEY) ?? {});
  const live = panes();
  return live.filter((pane) => pane.mod === FILES_MOD && tabs.has(pane.tab) && all[pane.pane]).map((pane) => ({
    ...all[pane.pane], tab: pane.tab, dirty: Boolean(dirty[pane.pane]),
    preview: all[pane.pane].preview && !live.some((other) => other.tab === pane.tab && other.pane !== pane.pane),
  }));
}

/** @param {any} space @param {any} value */
function shareFileOpen(space, value) {
  const key = viewKey(FILES_MOD);
  setShared(key, { .../** @type {any} */ (shared(key)), [space.id]: { ...value, at: Date.now() } });
}

/** @param {any} editor @param {any} request @param {boolean} keep */
export function routeFileOpen(editor, request, keep) {
  const same = resourceKey(editor.value) === resourceKey(request.value);
  const value = same ? editor.value : request.value;
  updateFileEditor(editor.pane, { value, preview: !keep && editor.preview, request: { ...request, value } });
  if (!same && editor.tab) {
    run("tab.rename", { id: editor.tab, name: request.name });
  }
  run("pane.focus", { pane: editor.pane });
}

/** @param {any} space @param {any} value @param {string} name @param {{keep?: boolean, quickOpen?: boolean, history?: boolean}} options */
async function openFile(space, value, name, options) {
  const context = fileSettingsContext(value);
  const keep = Boolean(!resourceKey(value) || keepEditor(getSetting("tabs", "preview", true, context), getSetting("tabs", "previewFromQuickOpen", false, context), options));
  const request = { id: randomUUID(), value, name, ...fileLocation(value.line, value.col), edit: value.edit, history: options.history };
  const editor = editorTarget(spaceEditors(space), value, keep, focused()?.pane ?? null);
  shareFileOpen(space, value);
  if (editor) {
    routeFileOpen(editor, request, keep);
    return true;
  }
  const pending = /** @type {Record<string, any>} */ (shared(PENDING_EDITORS_KEY) ?? {});
  const key = JSON.stringify([space.id, resourceKey(value) ?? request.id]);
  const previous = pending[key];
  const opening = previous && Date.now() - previous.at <= CREATE_TIMEOUT_MS ? previous : null;
  setShared(PENDING_EDITORS_KEY, { ...pending, [key]: { request, keep: keep || opening?.keep, at: opening?.at ?? Date.now(), token: opening?.token ?? request.id } });
  if (opening) {
    return true;
  }
  const created = await createFileEditor("tab.new", { space: space.id, name }, { space: space.id, file: value, fixed: keep, managed: true }, { value, preview: !keep, request });
  const latest = /** @type {Record<string, any>} */ (shared(PENDING_EDITORS_KEY) ?? {});
  const next = latest[key];
  if (next?.token !== request.id) {
    return Boolean(created);
  }
  delete latest[key];
  setShared(PENDING_EDITORS_KEY, latest);
  if (created && next && next.request.id !== request.id) {
    routeFileOpen({ ...created, tab: panes().find((pane) => pane.pane === created.pane)?.tab }, next.request, next.keep);
  }
  return Boolean(created);
}

// Quick Open's "recently opened": every local file previewed, from anywhere.
/** @param {{ root: string, rel: string }} value */
function rememberRecentFile(value) {
  const rest = /** @type {Array<{root: {name?: string, path: string}, rel: string}>} */ (shared(RECENT_FILES_KEY) ?? []);
  const filtered = rest.filter((recent) => !(recent?.root?.path === value.root && recent.rel === value.rel));
  const entry = { root: { name: value.root.split("/").pop(), path: value.root }, rel: value.rel };
  setShared(RECENT_FILES_KEY, [entry, ...filtered].slice(0, MAX_RECENT_FILES));
}

/**
 * @param {string} mod
 * @param {any} value
 * @param {string} name
 * @param {{keep?: boolean, quickOpen?: boolean, space?: string, history?: boolean}} [options]
 */
export function showInViewer(mod, value, name, options = {}) {
  const space = spaces().find((candidate) => options.space ? candidate.id === options.space : candidate.active);
  if (!space) {
    return;
  }
  if (mod === FILES_MOD && value?.root && value.rel && !value.on) {
    if (resourceKey(value)) {
      rememberRecentFile(value);
    }
  }
  if (mod === FILES_MOD) {
    return openFile(space, value, name, options);
  }
  const key = viewKey(mod);
  const all = /** @type {Record<string, any>} */ (/** @type {Record<string, any>} */ (shared(key) ?? {}));
  const previous = all[space.id];
  setShared(key, { ...all, [space.id]: { ...value, at: Date.now(), opening: previous?.opening ?? 0 } });
  const tab = viewerTab(mod, space.id);
  if (tab) {
    run("tab.rename", { id: tab, name });
    run("tab.select", { id: tab });
    return;
  }
  // A tab asked for a moment ago may not be listed yet: don't open a second one.
  if (previous?.opening && Date.now() - previous.opening < PENDING_MS) {
    return;
  }
  const now = /** @type {Record<string, any>} */ (shared(key) ?? {});
  setShared(key, { ...now, [space.id]: { ...now[space.id], opening: Date.now() } });
  run("tab.new", { space: space.id, name, mod, props: { mode: "view", space: space.id } });
}

/**
 * @param {string} mod
 * @param {string} spaceId
 */
export const viewerValue = (mod, spaceId) => /** @type {Record<string, any>} */ (shared(viewKey(mod)) ?? {})[spaceId] ?? null;
