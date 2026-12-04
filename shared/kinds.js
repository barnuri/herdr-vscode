// What a tab is, for drawing it: its kind, icon, label, a faint context (repo · branch, or the
// file's folder) and a repo colour.
import { svg, image } from "gpui-kit";
import { panes, theme } from "herdr";
import { workspace, rootFor, baseName } from "./ws.js";
import { viewerValue, keptTabs, tabFileEditor, isPreviewTab } from "./tabs.js";
import { colorSlot } from "./colors-core.js";
import { FileIcon, Icon } from "./ui.js";
import { isUntitledName } from "./untitled-core.js";

const GRAPH_MOD = "herdr-vscode-graph";
const CHANGES_MOD = "herdr-vscode-changes";
const VIEWERS = new Set(["herdr-vscode-files", CHANGES_MOD, GRAPH_MOD]);
const DEFAULT_ICON_SIZE = 14;
// An Untitled-N buffer in this mod describes itself, not the space's file preview.
const UNTITLED_MOD = "herdr-vscode-files";

// A status glyph or "[ ! ]" prefix an agent puts in its title, dropped.
/** @param {string | null | undefined} title */
const cleanTitle = (title) => (title ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();

/** @typedef {Record<string, any>} Pane */

/** @param {string} live @param {Pane} lead @param {string | undefined} programName */
function isUsefulTitle(live, lead, programName) {
  const looksLikePath = /^[~/]/.test((lead.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  return Boolean(live) && live !== lead.terminal && live !== programName && !looksLikePath
    && !live.includes("@") && live.toLowerCase() !== lead.program.key;
}

// A tab nobody named follows its agent's live title; a name you gave stays.
/** @param {{ named?: boolean, name: string }} tab @param {Pane | undefined} lead */
function liveLabel(tab, lead) {
  const programName = lead?.program?.name;
  const base = tab.named ? tab.name : programName ?? "Terminal";
  if (!lead?.program?.agent) {
    return base;
  }
  const live = cleanTitle(lead.title);
  const followsAgent = tab.name === programName || !tab.named;
  return followsAgent && isUsefulTitle(live, lead, programName) ? live : base;
}

/** @param {string} mod */
function viewerKind(mod) {
  if (mod === GRAPH_MOD) {
    return "graph";
  }
  return mod === CHANGES_MOD ? "diff" : "preview";
}

/** @param {{ named?: boolean, name: string }} tab @param {string | null} rel */
function viewerLabel(tab, rel) {
  if (tab.named) {
    return tab.name;
  }
  return rel ? baseName(rel) : tab.name;
}

/** @param {string | null} rel @param {string | null} root */
function viewerContext(rel, root) {
  if (rel && rel.includes("/")) {
    return rel.slice(0, rel.lastIndexOf("/"));
  }
  return root ? baseName(root) : "";
}

/** @param {{ named?: boolean, name: string }} tab @param {string} spaceId @param {string} mod @param {Record<string, any> | undefined} kept @param {any} editor */
function describeViewer(tab, spaceId, mod, kept, editor = null) {
  const value = mod === UNTITLED_MOD ? editor?.value ?? null : kept?.value ?? (mod === GRAPH_MOD ? null : viewerValue(mod, spaceId));
  const rel = value?.rel ?? value?.path ?? null;
  const root = value?.root ?? null;
  return {
    kind: viewerKind(mod),
    mod,
    preview: mod === UNTITLED_MOD ? Boolean(editor?.preview) : !kept && mod !== GRAPH_MOD,
    value,
    label: viewerLabel(tab, rel),
    context: viewerContext(rel, root),
    repo: root ? (rootFor(root, workspace()?.roots)?.name ?? baseName(root)) : null,
    file: rel,
  };
}

/** @param {Pane | undefined} lead */
function terminalKind(lead) {
  if (lead?.program?.agent) {
    return "agent";
  }
  return lead?.terminal ? "terminal" : "mod";
}

/** @param {{ id: string, name: string, named?: boolean }} tab @param {string} spaceId @returns {Record<string, any>} */
export function describeTab(tab, spaceId) {
  const inTab = panes().filter((/** @type {Pane} */ pane) => pane.tab === tab.id);
  const lead = inTab.find((/** @type {Pane} */ pane) => pane.program?.agent) ?? inTab.find((/** @type {Pane} */ pane) => pane.terminal) ?? inTab[0];
  const modPane = inTab.find((/** @type {Pane} */ pane) => pane.mod && VIEWERS.has(pane.mod));
  if (modPane?.mod === UNTITLED_MOD && isUntitledName(tab.name) && !tabFileEditor(tab.id)) {
    return { kind: "preview", lead: modPane, label: tab.name, context: "", repo: null, file: null, preview: false, value: null };
  }
  if (modPane && !inTab.some((/** @type {Pane} */ pane) => pane.terminal)) {
    const editor = modPane.mod === UNTITLED_MOD ? tabFileEditor(tab.id) : null;
    return describeViewer(tab, spaceId, modPane.mod, keptTabs()[tab.id], editor && { ...editor, preview: isPreviewTab(tab.id, modPane.mod) });
  }
  const cwd = lead?.cwd ?? null;
  const root = cwd ? rootFor(cwd, workspace()?.roots) : null;
  const repo = root?.name ?? (cwd && lead?.branch ? baseName(cwd) : null);
  return {
    kind: terminalKind(lead),
    lead,
    label: liveLabel(tab, lead),
    context: [repo, lead?.branch].filter(Boolean).join(" · "),
    repo,
  };
}

/** @param {Record<string, any>} description @param {unknown} icons @param {number} [size] */
export function tabIcon(description, icons, size = DEFAULT_ICON_SIZE) {
  const t = theme();
  if (description.kind === "preview" || description.kind === "diff") {
    return description.file ? FileIcon(icons, description.file, { size }) : Icon("file", size).text_color(/** @type {`#${string}`} */ (/** @type {unknown} */ (t.muted)));
  }
  if (description.kind === "graph") {
    return Icon("git-commit", size).text_color(/** @type {`#${string}`} */ (/** @type {unknown} */ (t.accent)));
  }
  const program = description.lead?.program;
  if (!program?.icon) {
    return Icon("terminal", size).text_color(/** @type {`#${string}`} */ (/** @type {unknown} */ (t.muted)));
  }
  return program.tint ? svg(program.icon).size(size).flex_none().text_color(/** @type {`#${string}`} */ (/** @type {unknown} */ (t.muted))) : image(program.icon).size(size).flex_none();
}

/** @param {string | null} repo @param {Record<string, any>} [t] */
export const repoColor = (repo, t = theme()) => (repo ? t[colorSlot(repo)] ?? t.accent : null);
