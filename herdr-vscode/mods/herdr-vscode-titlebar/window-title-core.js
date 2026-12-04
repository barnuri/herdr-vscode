import { baseName, parentOf, resolvePath, rootFor, workspaceName } from "./ws-core.js";
import { untitledDirtyKey } from "./untitled-core.js";

const APP_NAME = "Herdr";
const DIRTY_MARKER = "● ";

/** @typedef {{ path: string, name: string, on?: string|null }} TitleFolder */
/** @typedef {{ file?: string|null, dir?: string, name?: string, roots: TitleFolder[] }} TitleWorkspace */
/** @typedef {{ root?: string, rel?: string, on?: string|null, untitled?: boolean, bufferId?: string, virtual?: boolean }} TitleFile */

/** @param {string} path @param {TitleFolder|null} folder @param {boolean} multiRoot */
function relativeLabel(path, folder, multiRoot) {
  if (!folder || !path) {
    return path;
  }
  const relative = path.slice(folder.path.length).replace(/^\//, "");
  if (!multiRoot) {
    return relative;
  }
  return relative ? `${folder.name} • ${relative}` : folder.name;
}

/** @param {TitleWorkspace|null} workspace @param {TitleFile|null} file @param {string|undefined} dirtyKey */
function titleVariables(workspace, file, dirtyKey) {
  const editor = file?.virtual ? null : file;
  const path = editor?.rel && !editor.untitled && editor.root?.startsWith("/")
    ? resolvePath(editor.root, editor.rel) : "";
  const editorName = path ? baseName(path) : editor?.untitled ? editor.rel ?? "" : "";
  const parent = path ? parentOf(path) : "";
  const workspacePath = workspace?.file ?? workspace?.dir ?? "";
  const workspaceLabel = workspace?.name || (workspacePath ? (workspace?.file ? workspaceName(workspacePath) : baseName(workspacePath)) : "");
  const singleFolder = !workspace?.file && workspace?.dir
    ? workspace.roots.find((root) => root.path === workspace.dir) ?? { path: workspace.dir, name: workspaceLabel } : null;
  const roots = singleFolder ? [singleFolder] : workspace?.roots ?? [];
  const candidates = roots.filter((folder) => (folder.on ?? null) === (editor?.on ?? null));
  const resourceRoot = rootFor(path, candidates);
  const parentRoot = rootFor(parent, candidates);
  const folder = singleFolder ?? resourceRoot;
  const editorKey = editor?.untitled && editor.bufferId ? untitledDirtyKey(editor.bufferId)
    : path && `${editor?.root}/${editor?.rel}`;
  return {
    appName: APP_NAME,
    dirty: editorKey && dirtyKey === editorKey ? DIRTY_MARKER : "",
    activeEditorShort: editorName,
    activeEditorMedium: path ? relativeLabel(path, resourceRoot, roots.length > 1) : editorName,
    activeEditorLong: path || editorName,
    activeFolderShort: parent ? baseName(parent) : "",
    activeFolderMedium: relativeLabel(parent, parentRoot, roots.length > 1),
    activeFolderLong: parent,
    rootName: workspace?.file && workspaceLabel ? `${workspaceLabel} (Workspace)` : workspaceLabel,
    rootNameShort: workspaceLabel,
    rootPath: workspacePath,
    folderName: folder?.name ?? "",
    folderPath: folder?.path ?? "",
  };
}

/** @param {unknown} value @param {string|null|undefined} [platform] */
export function windowTitleSeparator(value, platform) {
  return typeof value === "string" ? value : platform === "macos" ? " — " : " - ";
}

/** @param {unknown} template @param {{ workspace?: TitleWorkspace|null, file?: TitleFile|null, dirtyKey?: string, separator: string }} context */
export function resolveWindowTitle(template, { workspace = null, file = null, dirtyKey, separator }) {
  if (typeof template !== "string" || !template.trim()) {
    return null;
  }
  const variables = /** @type {Record<string, string>} */ (titleVariables(workspace, file, dirtyKey));
  const title = template.split("${separator}")
    .map((segment) => segment.replace(/\$\{([^{}]+)\}/g, (_match, name) => Object.hasOwn(variables, name) ? variables[name] : ""))
    .filter((segment) => segment.trim())
    .join(separator).replace(/[^\S ]/g, " ");
  return title.trim() ? title : null;
}
