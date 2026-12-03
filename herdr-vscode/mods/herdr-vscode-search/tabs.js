// One reusable centre tab per space for a mod's viewer (a file preview, a diff): opening again only
// updates shared(`${mod}.view`)[spaceId], renames the tab and selects it, so browsing never piles up tabs.
import { panes, spaces, run, shared, setShared } from "herdr";

const PENDING_MS = 2000;
const MAX_RECENT_FILES = 50;
const KEPT_TABS_KEY = "herdr-vscode.tabs.kept";
const RECENT_FILES_KEY = "herdr-vscode.goto.recent";
const FILES_MOD = "herdr-vscode-files";
const PREVIEW_MODS = [FILES_MOD, "herdr-vscode-changes"];
export const UNTITLED_PENDING_KEY = "herdr-vscode.untitled.pending";

/** @param {string} mod */
const viewKey = (mod) => `${mod}.view`;

// Tabs you kept (double-click a preview in herdr-vscode-tabs) hold their own file and are never reused.
// shared("herdr-vscode.tabs.kept") = { [tabId]: { mod, value } }.
/** @returns {Record<string, {mod: string, value: any}>} */
export const keptTabs = () => /** @type {Record<string, {mod: string, value: any}>} */ (shared(KEPT_TABS_KEY) ?? {});

/**
 * @param {string} mod
 * @param {string} spaceId
 */
export function viewerTab(mod, spaceId) {
  const space = spaces().find((/** @type {any} */ candidate) => candidate.id === spaceId);
  const kept = keptTabs();
  const pending = mod === FILES_MOD ? shared(UNTITLED_PENDING_KEY) : null;
  const tabIds = new Set((space?.tabs ?? []).filter((tab) => !kept[tab.id] && !pendingUntitled(pending, spaceId, tab.name)).map((tab) => tab.id));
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
  const pending = shared(UNTITLED_PENDING_KEY);
  return !spaces().some((space) => space.tabs.some((tab) => tab.id === tabId && pendingUntitled(pending, space.id, tab.name)));
}

/** @param {any} pending @param {string} space @param {string} name */
const pendingUntitled = (pending, space, name) => pending?.space === space && pending.name === name && Date.now() - pending.at < PENDING_MS;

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
 */
export function showInViewer(mod, value, name) {
  const space = spaces().find((/** @type {any} */ candidate) => candidate.active);
  if (!space) {
    return;
  }
  if (mod === FILES_MOD && value?.root && value.rel && !value.on) {
    rememberRecentFile(value);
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
