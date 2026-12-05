import { grepArgs, parseGrep } from "./search-core.js";
import { buildPattern, replaceAll } from "./find-core.js";
import { FIND_FILES_SCRIPT, parseFindFiles, rankFiles } from "./quickopen-core.js";
import { normalizeEncoding } from "./encoding-core.js";
import { AUTOSAVE_AFTER_DELAY, AUTOSAVE_DELAY_MS, AUTOSAVE_ON_FOCUS_CHANGE, autoSaveMode } from "./fileops-core.js";
import { parseJsonc } from "./jsonc.js";
import { applyDefaultEol, saveTransform } from "./text-core.js";
import { editFolders, folderEntry, parentOf, rootsFromWorkspace, stringifyWorkspace, workspaceName } from "./ws-core.js";
import { SETTINGS } from "./settings-schema.js";
import { cachedExcludeMatcher, ignoredPath, sortTreeEntries, visibleTreeEntries } from "./tree-core.js";

const WORKSPACE_KEY = "herdr-vscode.workspace";
const WORKSPACE_FILE = /\.code-workspace$/;
const UNTITLED_WORKSPACE = "Untitled (Workspace)";
const ACTIVE_KEY = "herdr-vscode.active";
export const TABS_KEY = "herdr-vscode.web.tabs";
const MAX_RESULTS = 300;
const MAX_IGNORED = 5000;

const SETTING_DEFAULTS = new Map(SETTINGS.map((spec) => [`${spec.section}.${spec.key}`, spec.default]));

/**
 * A user setting as the web reads it: the host value, else the default in shared/settings-schema.js.
 * @param {{ settings: { get: (section: string, key: string, fallback?: unknown) => unknown } }} host
 * @param {string} section
 * @param {string} key
 */
export function settingValue(host, section, key) {
  return host.settings.get(section, key, SETTING_DEFAULTS.get(`${section}.${key}`));
}

function joinPath(root, rel = "") {
  return rel ? `${root.replace(/\/$/, "")}/${rel.replace(/^\//, "")}` : root;
}

function rootName(path) {
  return path.split("/").filter(Boolean).pop() || path;
}

function rootsFromHost(host) {
  const workspace = host.shared.get(WORKSPACE_KEY);
  if (workspace?.roots?.length) {
    return workspace.roots;
  }
  const active = host.shared.get(ACTIVE_KEY);
  if (active?.root) {
    return [{ name: active.name || rootName(active.root), path: active.root, on: active.on ?? null }];
  }
  const cwd = host.app?.cwd || host.terminals.list().find((terminal) => terminal.live && terminal.cwd)?.cwd;
  return cwd ? [{ name: rootName(cwd), path: cwd, on: null }] : [];
}

function emit(state, listeners) {
  for (const listener of listeners) {
    listener(state);
  }
}

function createModel(initialState) {
  const listeners = new Set();
  let state = initialState;
  const model = {
    subscribe(listener) {
      listeners.add(listener);
      listener(state);
      return () => listeners.delete(listener);
    },
    set(patch) {
      state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) };
      emit(state, listeners);
    },
  };
  Object.defineProperty(model, "state", { get: () => state, enumerable: true });
  return model;
}

/** @param {unknown} value @param {string} what */
function absolutePath(value, what) {
  const path = String(value ?? "").trim().replace(/(?<=.)\/+$/, "");
  if (!path.startsWith("/")) {
    throw new Error(`${what} needs an absolute path (starting with /).`);
  }
  return path;
}

/** @param {unknown} value */
function workspaceFilePath(value) {
  const file = absolutePath(value, "A workspace file");
  if (!WORKSPACE_FILE.test(file)) {
    throw new Error(`${file} is not a .code-workspace file.`);
  }
  return file;
}

export function createWorkspaceVm(host) {
  const model = createModel({ roots: rootsFromHost(host), entries: new Map(), expanded: new Set(), selected: null, error: "", ignored: new Map() });
  let gitIgnoreOn = null;

  async function load(root, rel = "") {
    const absolute = joinPath(root.path, rel);
    const entries = await host.fs.list(absolute, { on: root.on ?? null });
    model.set((state) => ({ entries: new Map(state.entries).set(`${root.path}:${rel}`, entries) }));
    return entries;
  }

  // The paths git ignores under a local root, relative to it (directories end in "/" and are collapsed).
  async function readIgnored(root) {
    if (root.on) {
      return new Set();
    }
    const result = await host.exec("git", ["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"], { cwd: root.path }).catch(() => null);
    if (!result || result.code !== 0) {
      return new Set();
    }
    return new Set(result.stdout.split("\0").filter(Boolean).slice(0, MAX_IGNORED).map((path) => path.replace(/\/$/, "")));
  }

  // explorer.excludeGitIgnore: ignored paths are loaded for every root when the setting is on.
  async function syncIgnored() {
    const on = settingValue(host, "explorer", "excludeGitIgnore") === true;
    gitIgnoreOn = on;
    const ignored = new Map();
    if (on) {
      const roots = model.state.roots;
      await Promise.all(roots.map(async (root) => ignored.set(root.path, await readIgnored(root))));
    }
    model.set({ ignored });
  }

  async function refresh() {
    const roots = rootsFromHost(host);
    model.set({ roots, error: "", entries: new Map(), selected: null });
    await Promise.all(roots.map((root) => load(root).catch((error) => model.set({ error: String(error?.message || error) }))));
    await syncIgnored();
  }

  // The entries an Explorer folder shows: explorer.showHidden, files.exclude, explorer.excludeGitIgnore
  // and explorer.sortOrder applied to the listing.
  function visibleEntries(state, root, rel) {
    const entries = state.entries.get(`${root.path}:${rel}`) || [];
    const matches = cachedExcludeMatcher(settingValue(host, "files", "exclude") || {});
    const showHidden = settingValue(host, "explorer", "showHidden") !== false;
    const ignored = state.ignored.get(root.path);
    const hide = ignored?.size ? (path) => ignoredPath(ignored, path) : null;
    const visible = visibleTreeEntries(matches, rel, entries, showHidden, hide);
    return sortTreeEntries(visible, String(settingValue(host, "explorer", "sortOrder") ?? "default"));
  }

  // Called on a host settings change: reloads the git-ignore set when its setting flips, then re-renders.
  async function settingsChanged() {
    if (settingValue(host, "explorer", "excludeGitIgnore") === true || gitIgnoreOn) {
      await syncIgnored();
    } else {
      model.set({});
    }
  }

  // explorer.autoReveal: expands the folders above `path` (a file inside a root) and selects it.
  async function reveal(path, dir = false) {
    const root = rootsFromHost(host).filter((candidate) => path.startsWith(`${candidate.path}/`)).sort((a, b) => b.path.length - a.path.length)[0];
    if (!root) {
      return false;
    }
    const rel = path.slice(root.path.length + 1);
    const parts = rel.split("/");
    for (let i = 1; i < parts.length; i++) {
      const folder = parts.slice(0, i).join("/");
      if (!model.state.entries.has(`${root.path}:${folder}`)) {
        await load(root, folder).catch(() => {});
      }
    }
    const expanded = new Set(model.state.expanded);
    for (let i = 1; i < parts.length; i++) {
      expanded.add(`${root.path}:${parts.slice(0, i).join("/")}`);
    }
    model.set({ expanded });
    select(root, rel, dir);
    return true;
  }

  async function toggle(root, rel) {
    const id = `${root.path}:${rel}`;
    const expanded = new Set(model.state.expanded);
    if (expanded.has(id)) {
      expanded.delete(id);
      model.set({ expanded });
      return;
    }
    await load(root, rel);
    expanded.add(id);
    model.set({ expanded });
  }

  function select(root, rel, dir) {
    const file = { root, rel, path: joinPath(root.path, rel), dir };
    model.set({ selected: file });
    return file;
  }

  /** @param {string} file @returns {Promise<{ text: string, json: any }>} */
  async function readWorkspaceFile(file) {
    const text = await host.fs.read(file);
    if (text === null) {
      throw new Error(`${file} was not found.`);
    }
    try {
      return { text, json: parseJsonc(text) };
    } catch {
      throw new Error(`${file} is not valid JSON.`);
    }
  }

  async function publish(workspace) {
    host.shared.set(WORKSPACE_KEY, workspace);
    await refresh();
    return workspace;
  }

  // Opens a .code-workspace file: its folders become the Explorer roots.
  async function openWorkspace(fileInput) {
    const file = workspaceFilePath(fileInput);
    const { json } = await readWorkspaceFile(file);
    const roots = rootsFromWorkspace(file, json);
    if (!roots.length) {
      throw new Error(`${file} has no folders.`);
    }
    return publish({ file, name: workspaceName(file), roots });
  }

  // Adds a folder to the open workspace. With a workspace file, the file is edited (only the
  // folders list changes); without one, the roots stay in the Explorer until Save As.
  async function addFolder(folderInput) {
    const folder = absolutePath(folderInput, "A folder");
    await host.fs.list(folder).catch(() => {
      throw new Error(`${folder} is not a folder.`);
    });
    const current = host.shared.get(WORKSPACE_KEY);
    const roots = rootsFromHost(host);
    if (roots.some((root) => root.path === folder)) {
      throw new Error(`${folder} is already in the workspace.`);
    }
    if (current?.file) {
      const { text, json } = await readWorkspaceFile(current.file);
      const next = editFolders(json, parentOf(current.file), { type: "add", paths: [folder] });
      await host.fs.write(current.file, stringifyWorkspace(next), text);
      return publish({ file: current.file, name: workspaceName(current.file), roots: rootsFromWorkspace(current.file, next) });
    }
    const name = current?.name ?? UNTITLED_WORKSPACE;
    return publish({ file: null, name, roots: [...roots, { name: rootName(folder), path: folder, on: null }] });
  }

  // Writes the current roots to a .code-workspace file and makes it the open workspace.
  // An existing file is replaced only with { overwrite: true }; the result then has `exists`.
  async function saveWorkspaceAs(fileInput, { overwrite = false } = {}) {
    const file = workspaceFilePath(fileInput);
    const roots = rootsFromHost(host);
    if (!roots.length) {
      throw new Error("There are no folders to save.");
    }
    const previous = await host.fs.read(file);
    if (previous !== null && !overwrite) {
      return { exists: true, file };
    }
    const dir = parentOf(file);
    const json = { folders: roots.map((root) => folderEntry(dir, root.path, root.name)), settings: {} };
    await host.fs.write(file, stringifyWorkspace(json), previous);
    const workspace = await publish({ file, name: workspaceName(file), roots: rootsFromWorkspace(file, json) });
    return { exists: false, file, workspace };
  }

  return Object.assign(model, { refresh, load, toggle, select, openWorkspace, addFolder, saveWorkspaceAs, visibleEntries, reveal, settingsChanged });
}

// The file view rebuilds its DOM only when this key changes. A key press changes
// text and dirty, never the key, so the textarea keeps focus and caret.
export function fileViewKey(state) {
  if (!state.file) {
    return "empty";
  }
  const blocked = Boolean(state.error) && !state.text;
  return `${state.file.path}|${state.loading ? "loading" : "ready"}|${blocked ? "blocked" : "ok"}|${state.line}:${state.column}`;
}

export function fileEditorText(state) {
  return state.loading ? "Loading…" : state.text;
}

const IMAGE_MIME = Object.freeze({ png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml" });

/**
 * MIME type of a file the web file view shows as an image, or null for every other file.
 * @param {unknown} path
 */
export function imageMimeType(path) {
  const match = /\.([A-Za-z0-9]+)$/.exec(String(path ?? ""));
  const ext = match ? match[1].toLowerCase() : "";
  return Object.hasOwn(IMAGE_MIME, ext) ? IMAGE_MIME[ext] : null;
}

/**
 * Delay in ms before the web Auto Save timer writes an edit, or null when the mode does not save on a timer.
 * @param {unknown} mode files.autoSave
 * @param {unknown} delay files.autoSaveDelay
 */
export function autoSaveTimerDelay(mode, delay) {
  if (autoSaveMode(mode) !== AUTOSAVE_AFTER_DELAY) {
    return null;
  }
  return typeof delay === "number" && Number.isFinite(delay) && delay >= 0 ? delay : AUTOSAVE_DELAY_MS;
}

/** @param {unknown} mode files.autoSave */
export function autoSaveOnBlur(mode) {
  return autoSaveMode(mode) === AUTOSAVE_ON_FOCUS_CHANGE;
}

/**
 * The text written to disk: the files.eol default for a file without line breaks, then the Save transforms
 * (files.trimTrailingWhitespace, insertFinalNewline, trimFinalNewlines). The same order as the app's save (preview.js).
 * @param {{ settings: { get: (section: string, key: string, fallback: unknown) => unknown } }} host
 * @param {string} text
 * @param {string} saved the text on disk before this save
 * @param {number | undefined} activeLine the line the transforms leave alone (undefined: every line)
 */
export function transformedSaveText(host, text, saved, activeLine) {
  const eol = host.settings.get("files", "eol", "auto");
  const options = {
    trimTrailingWhitespace: Boolean(host.settings.get("files", "trimTrailingWhitespace", false)),
    insertFinalNewline: Boolean(host.settings.get("files", "insertFinalNewline", false)),
    trimFinalNewlines: Boolean(host.settings.get("files", "trimFinalNewlines", false)),
  };
  return saveTransform(applyDefaultEol(text, saved, eol), { ...options, activeLine, defaultEol: eol });
}

export function createFilesVm(host) {
  const model = createModel({ file: null, text: "", savedText: "", line: 1, column: 1, error: "", loading: false, saving: false, dirty: false, encoding: normalizeEncoding(null) });
  let generation = 0;

  // A draft ({ text, savedText, encoding }) is the unsaved buffer of this file kept by the tabs vm.
  // It restores the edit and skips the disk read.
  async function open(file, draft = null, encoding = normalizeEncoding(draft?.encoding ?? host.settings.get("files", "encoding", "utf8"))) {
    const current = ++generation;
    const rel = file.rel || file.path;
    // An untitled buffer has no file on disk: it starts empty or from its draft and is named by its tab.
    if (file.untitled) {
      const text = draft?.text ?? "";
      const savedText = draft?.savedText ?? "";
      model.set({ loading: false, saving: false, dirty: text !== savedText, error: "", text, savedText, encoding, file: { ...file, rel, path: rel }, line: 1, column: 1 });
      return;
    }
    const root = file.root || { name: rootName(file.path || ""), path: file.path ? file.path.replace(/\/[^/]+$/, "") || "/" : "", on: file.on ?? null };
    const path = file.path || joinPath(root.path, rel);
    if (draft) {
      model.set({ loading: false, saving: false, dirty: draft.text !== draft.savedText, error: "", text: draft.text, savedText: draft.savedText, encoding, file: { ...file, root, rel, path }, line: file.line || 1, column: file.column || 1 });
      return;
    }
    // Images are shown from their bytes by the view, never read as text.
    if (imageMimeType(path)) {
      model.set({ loading: false, saving: false, dirty: false, error: "", text: "", savedText: "", encoding, file: { ...file, root, rel, path }, line: 1, column: 1 });
      return;
    }
    model.set({ loading: true, saving: false, dirty: false, error: "", text: "", savedText: "", encoding, file: { ...file, root, rel, path }, line: file.line || 1, column: file.column || 1 });
    try {
      const text = await host.fs.read(path, { on: root.on ?? null, encoding });
      if (current !== generation) {
        return;
      }
      if (text === null) {
        model.set({ error: `File not found: ${path}`, loading: false });
        return;
      }
      model.set({ text, savedText: text, loading: false });
    } catch (error) {
      if (current === generation) {
        model.set({ error: String(error?.message || error), loading: false });
      }
    }
  }

  function edit(text) {
    model.set({ text, dirty: text !== model.state.savedText, error: "" });
  }

  // Reopen with Encoding: reads the file again in `encoding`. Unsaved edits would be lost, so it refuses them.
  async function reopen(encoding) {
    const { file, dirty, saving } = model.state;
    if (!file || saving || imageMimeType(file.path)) {
      return false;
    }
    if (dirty) {
      model.set({ error: "Save or discard your edits before you reopen the file with another encoding." });
      return false;
    }
    await open(file, null, normalizeEncoding(encoding));
    return !model.state.error;
  }

  // `encoding` (Save with Encoding) writes the file in that encoding even when the text is unchanged.
  // `activeLine` (a delayed Auto Save passes the cursor line) keeps that line's trailing whitespace, as preview.js does.
  async function save({ encoding = null, activeLine = undefined } = {}) {
    const target = normalizeEncoding(encoding ?? model.state.encoding);
    if (!model.state.file || (!model.state.dirty && target === model.state.encoding) || model.state.saving) {
      return false;
    }
    const { file, savedText, text, encoding: current } = model.state;
    model.set({ saving: true, error: "" });
    try {
      const written = transformedSaveText(host, text, savedText, activeLine);
      await host.fs.write(file.path, written, savedText, { encoding: target, expectedEncoding: current });
      // The editor shows the written text, unless the user typed while the write ran.
      const shown = model.state.text === text ? written : model.state.text;
      model.set({ text: shown, savedText: written, dirty: shown !== written, saving: false, encoding: target });
      return true;
    } catch (error) {
      model.set({ error: String(error?.message || error), saving: false });
      return false;
    }
  }

  // Save As: writes the buffer to a new `target` ({ path, dir, name }) and never overwrites an existing file.
  // Returns the file to open ({ root, rel, path }) or null when it failed (the error is in the state).
  async function saveAs(target) {
    const { file, text, encoding, saving } = model.state;
    if (!file || saving || imageMimeType(file.path)) {
      return null;
    }
    model.set({ saving: true, error: "" });
    try {
      if ((await host.fs.read(target.path, { on: null })) !== null) {
        model.set({ error: `${target.path} already exists`, saving: false });
        return null;
      }
      const written = transformedSaveText(host, text, "", undefined);
      await host.fs.write(target.path, written, null, { encoding, expectedEncoding: encoding });
      const shown = model.state.text === text ? written : model.state.text;
      model.set({ text: shown, savedText: written, dirty: shown !== written, saving: false });
      return { root: { name: rootName(target.dir), path: target.dir, on: null }, rel: target.name, path: target.path };
    } catch (error) {
      model.set({ error: String(error?.message || error), saving: false });
      return null;
    }
  }

  return Object.assign(model, { open, edit, save, saveAs, reopen });
}

// The lines a replacement changes: [{ line, before, after }] (1-based). Equal line counts list each
// changed line. A replacement that adds or removes lines is one hunk from the first to the last change.
export function replacementLines(before, after) {
  const old = String(before).split("\n");
  const next = String(after).split("\n");
  if (old.length === next.length) {
    return old.flatMap((text, index) => (text === next[index] ? [] : [{ line: index + 1, before: text, after: next[index] }]));
  }
  let head = 0;
  while (head < old.length && head < next.length && old[head] === next[head]) head++;
  let tail = 0;
  while (tail < old.length - head && tail < next.length - head && old[old.length - 1 - tail] === next[next.length - 1 - tail]) tail++;
  return [{ line: head + 1, before: old.slice(head, old.length - tail).join("\n"), after: next.slice(head, next.length - tail).join("\n") }];
}

const fileKey = (file) => `${file.root.path}\0${file.rel}`;

export function createSearchVm(host) {
  const model = createModel({ query: "", results: [], files: [], busy: false, error: "", options: {}, replacement: "", preview: null, applied: null });
  let generation = 0;

  async function search(query, options = {}) {
    const current = ++generation;
    model.set({ query, options, busy: true, error: "", preview: null, applied: null });
    if (!String(query).trim()) {
      model.set({ results: [], files: [], busy: false });
      return;
    }
    const roots = rootsFromHost(host);
    try {
      const groups = await Promise.all(roots.map(async (root) => {
        const result = await host.exec("git", grepArgs(query, options), { cwd: root.path, on: root.on ?? null, timeout: 15_000 });
        // git grep exits 1 for no match; a higher code is a failed search, shown as an error.
        if (result.code > 1) {
          throw new Error(result.stderr || `git grep failed with code ${result.code}`);
        }
        return parseGrep(result.stdout, { maxMatches: MAX_RESULTS }).files.map((file) => ({ ...file, root }));
      }));
      if (current !== generation) {
        return;
      }
      const files = groups.flat().slice(0, MAX_RESULTS);
      const results = files.flatMap((file) => file.matches.map((match) => ({ ...match, path: file.rel, root: file.root })));
      model.set({ results, files, busy: false });
    } catch (error) {
      if (current === generation) {
        model.set({ error: String(error?.message || error), busy: false });
      }
    }
  }

  // Reads every result file and lists what replacing the query with `replacement` would change.
  // Nothing is written. Every file starts checked.
  async function previewReplace(replacement) {
    const { query, options, files } = model.state;
    const { pattern, error } = buildPattern(query, options);
    if (!pattern) {
      model.set({ replacement, preview: null, error: error ?? "" });
      return;
    }
    const current = ++generation;
    model.set({ replacement, busy: true, error: "", applied: null });
    try {
      const entries = (await Promise.all(files.map(async (file) => {
        const path = joinPath(file.root.path, file.rel);
        const text = await host.fs.read(path, { on: file.root.on ?? null });
        if (typeof text !== "string") return null;
        const done = replaceAll(text, pattern, replacement, Boolean(options.regex));
        return done.count ? { key: fileKey(file), root: file.root, rel: file.rel, path, text, next: done.text, count: done.count, lines: replacementLines(text, done.text), checked: true } : null;
      }))).filter(Boolean);
      if (current === generation) model.set({ preview: { entries }, busy: false });
    } catch (failure) {
      if (current === generation) model.set({ error: String(failure?.message || failure), busy: false });
    }
  }

  function toggleFile(key, checked) {
    const { preview } = model.state;
    if (!preview) return;
    model.set({ preview: { entries: preview.entries.map((entry) => (entry.key === key ? { ...entry, checked: checked ?? !entry.checked } : entry)) } });
  }

  function cancelReplace() {
    model.set({ preview: null });
  }

  // Writes only the checked files. A file changed on disk since the preview is skipped and reported.
  async function applyReplace() {
    const { preview } = model.state;
    if (!preview) return null;
    const written = [];
    const failed = [];
    let count = 0;
    for (const entry of preview.entries.filter((candidate) => candidate.checked)) {
      try {
        await host.fs.write(entry.path, entry.next, entry.text);
        written.push(entry.rel);
        count += entry.count;
      } catch (error) {
        failed.push(`${entry.rel}: ${String(error?.message || error)}`);
      }
    }
    const applied = { written, failed, count };
    model.set({ preview: null, applied, error: failed.join("\n") });
    return applied;
  }

  return Object.assign(model, { search, previewReplace, toggleFile, cancelReplace, applyReplace });
}

export function createQuickOpenVm(host) {
  const model = createModel({ query: "", files: [], results: [], loading: false, error: "" });

  async function load() {
    model.set({ loading: true, error: "" });
    const roots = rootsFromHost(host);
    try {
      const lists = await Promise.all(roots.map(async (root) => {
        const result = await host.exec("sh", ["-c", FIND_FILES_SCRIPT, "herdr-vscode-web", root.path], { on: root.on ?? null });
        return result.code === 0 ? parseFindFiles(result.stdout).map((rel) => ({ root, rel, path: joinPath(root.path, rel) })) : [];
      }));
      const files = lists.flat();
      model.set({ files, loading: false, results: rankFiles(files, model.state.query, MAX_RESULTS) });
    } catch (error) {
      model.set({ loading: false, error: String(error?.message || error) });
    }
  }

  function search(query) {
    model.set({ query, results: rankFiles(model.state.files, query, MAX_RESULTS) });
  }

  return Object.assign(model, { load, search });
}

// Editor tab for the diff of one Source Control change. One tab per repo, path and side.
export function diffTab({ repo, path, staged = false }) {
  return {
    id: `diff:${repo}:${staged ? "index" : "worktree"}:${path}`,
    kind: "diff",
    repo,
    rel: path,
    path: joinPath(repo, path),
    staged,
    title: `${path.split("/").pop()} (${staged ? "Index" : "Working Tree"})`,
  };
}

export function createTabsVm(host, key = TABS_KEY) {
  const stored = host.shared.get(key);
  const model = createModel({ tabs: Array.isArray(stored?.tabs) ? stored.tabs : [], active: stored?.active || null, dirty: {} });
  // Unsaved buffers live here, not in the DOM, so a tab switch or remount keeps them.
  // They are not persisted: only the dirty flag per tab id is state, so a keystroke does not redraw the tab bar.
  const drafts = new Map();

  function persist(patch) {
    model.set(patch);
    host.shared.set(key, { tabs: model.state.tabs, active: model.state.active });
  }

  // `file.preview === true` opens a preview tab: it reuses the slot of the current preview tab (the one that is not
  // pinned or dirty). An open tab keeps its slot, and `preview: false` makes it permanent.
  function open(file) {
    const id = file.id || `${file.root?.path || ""}:${file.rel || file.path}`;
    const previous = model.state.tabs.find((candidate) => candidate.id === id);
    const tab = {
      ...previous,
      ...file,
      id,
      path: file.path || previous?.path || (file.root ? joinPath(file.root.path, file.rel) : undefined),
      title: file.title || previous?.title || file.rel?.split("/").pop() || rootName(file.path || ""),
      line: file.line || previous?.line || 1,
      column: file.column || previous?.column || 1,
      preview: previous ? Boolean(previous.preview) && file.preview !== false : file.preview === true,
    };
    if (!tab.preview) {
      delete tab.preview;
    }
    if (previous) {
      persist({ tabs: model.state.tabs.map((candidate) => (candidate.id === id ? tab : candidate)), active: id });
      return tab;
    }
    const slot = tab.preview ? model.state.tabs.findIndex((candidate) => candidate.preview && !candidate.pinned && !drafts.has(candidate.id)) : -1;
    const tabs = [...model.state.tabs];
    if (slot >= 0) {
      tabs[slot] = tab;
    } else {
      tabs.push(tab);
    }
    persist({ tabs, active: id });
    return tab;
  }

  // Makes a preview tab permanent.
  function keepOpen(id) {
    const tab = model.state.tabs.find((candidate) => candidate.id === id);
    if (tab?.preview) {
      const { preview: _preview, ...kept } = tab;
      persist({ tabs: model.state.tabs.map((candidate) => (candidate.id === id ? kept : candidate)) });
    }
  }

  // Pinned tabs form the first group of the strip. Pinning also makes a preview tab permanent.
  function setPinned(id, pinned) {
    const tab = model.state.tabs.find((candidate) => candidate.id === id);
    if (!tab || Boolean(tab.pinned) === pinned) {
      return;
    }
    const { preview: _preview, pinned: _pinned, ...rest } = tab;
    const next = pinned ? { ...rest, pinned: true } : rest;
    const others = model.state.tabs.filter((candidate) => candidate.id !== id);
    const count = others.filter((candidate) => candidate.pinned).length;
    others.splice(count, 0, next);
    persist({ tabs: others });
  }

  // Moves a tab to `index` inside its own group (pinned or not). Returns false when nothing moved.
  function move(id, index) {
    const from = model.state.tabs.findIndex((candidate) => candidate.id === id);
    if (from < 0 || !Number.isInteger(index)) {
      return false;
    }
    const count = model.state.tabs.filter((candidate) => candidate.pinned).length;
    const [low, high] = model.state.tabs[from].pinned ? [0, count - 1] : [count, model.state.tabs.length - 1];
    const to = Math.min(Math.max(index, low), high);
    if (to === from) {
      return false;
    }
    const tabs = [...model.state.tabs];
    const [tab] = tabs.splice(from, 1);
    tabs.splice(to, 0, tab);
    persist({ tabs });
    return true;
  }

  function setDraft(id, buffer) {
    const dirty = Boolean(buffer) && buffer.text !== buffer.savedText;
    if (dirty && model.state.tabs.some((tab) => tab.id === id)) {
      drafts.set(id, { text: buffer.text, savedText: buffer.savedText });
    } else {
      drafts.delete(id);
    }
    if (drafts.has(id)) {
      keepOpen(id);
    }
    if (Boolean(model.state.dirty[id]) !== drafts.has(id)) {
      const next = { ...model.state.dirty };
      if (drafts.has(id)) {
        next[id] = true;
      } else {
        delete next[id];
      }
      model.set({ dirty: next });
    }
  }

  function draft(id) {
    return drafts.get(id) ?? null;
  }

  function isDirty(id) {
    return drafts.has(id);
  }

  function close(id) {
    setDraft(id, null);
    const tabs = model.state.tabs.filter((tab) => tab.id !== id);
    const active = model.state.active === id ? tabs.at(-1)?.id || null : model.state.active;
    persist({ tabs, active });
    // The tab that is active after the close, or null when no tab is left.
    return tabs.find((tab) => tab.id === active) ?? null;
  }

  function activate(id) {
    if (model.state.tabs.some((tab) => tab.id === id)) {
      persist({ active: id });
    }
  }

  return Object.assign(model, { open, keepOpen, setPinned, move, close, activate, setDraft, draft, isDirty });
}

const MAX_EDITOR_GROUPS = 2;

/**
 * Up to two editor groups side by side. Each group is a tabs vm with its own tabs and active tab,
 * and the vm tracks which group has the focus. A file is open in at most one group, so a buffer never has two editors.
 * Group 0 keeps the single-group tabs key, so tabs saved before the split still load.
 * @param {ReturnType<typeof import("./host.js").createSharedHub> | any} host
 * @param {string} [key]
 */
export function createEditorGroupsVm(host, key = TABS_KEY) {
  const groups = [createTabsVm(host, key), createTabsVm(host, `${key}.group2`)];
  const layoutKey = `${key}.groups`;
  const stored = host.shared.get(layoutKey);
  const model = createModel({ count: stored?.count === MAX_EDITOR_GROUPS ? MAX_EDITOR_GROUPS : 1, focused: stored?.focused === 1 && stored?.count === MAX_EDITOR_GROUPS ? 1 : 0 });

  function persist(patch) {
    model.set(patch);
    host.shared.set(layoutKey, { count: model.state.count, focused: model.state.focused });
  }

  const visible = () => groups.slice(0, model.state.count);
  const owner = (id) => visible().findIndex((group) => group.state.tabs.some((tab) => tab.id === id));

  // Moves a tab with its unsaved buffer. Returns false when the tab is not in `from`.
  function transfer(id, from, to) {
    const tab = groups[from].state.tabs.find((candidate) => candidate.id === id);
    if (!tab) {
      return false;
    }
    const buffer = groups[from].draft(id);
    groups[from].close(id);
    groups[to].open(tab);
    if (buffer) {
      groups[to].setDraft(id, buffer);
    }
    return true;
  }

  // Merges the right group into the left one and leaves one group.
  function unsplit() {
    if (model.state.count === 1) {
      return false;
    }
    for (const tab of groups[1].state.tabs) {
      transfer(tab.id, 1, 0);
    }
    persist({ count: 1, focused: 0 });
    return true;
  }

  function focus(index) {
    if (!Number.isInteger(index) || index < 0 || index >= model.state.count || index === model.state.focused) {
      return false;
    }
    persist({ focused: index });
    return true;
  }

  // Opens the file in the group that already holds it, else in the focused group. That group gets the focus.
  function open(file) {
    const id = file.id || `${file.root?.path || ""}:${file.rel || file.path}`;
    const found = owner(id);
    const index = found >= 0 ? found : model.state.focused;
    const tab = groups[index].open(file);
    focus(index);
    return tab;
  }

  // Split Editor Right: the active tab moves into a new right group, which gets the focus.
  // A group with one tab keeps it, and the new group starts empty.
  function split() {
    if (model.state.count === MAX_EDITOR_GROUPS) {
      return false;
    }
    persist({ count: MAX_EDITOR_GROUPS, focused: 1 });
    const id = groups[0].state.active;
    if (id && groups[0].state.tabs.length > 1) {
      transfer(id, 0, 1);
    }
    return true;
  }

  // Moves a tab to the other group and focuses that group. A group left without tabs closes (see closeTab).
  function moveToGroup(id, to) {
    const from = owner(id);
    if (from < 0 || to === from || to < 0 || to >= model.state.count) {
      return false;
    }
    transfer(id, from, to);
    persist({ focused: to });
    collapseEmpty();
    return true;
  }

  // A group with no tab closes while the other one has tabs.
  function collapseEmpty() {
    if (model.state.count === MAX_EDITOR_GROUPS && (!groups[0].state.tabs.length || !groups[1].state.tabs.length)) {
      if (!groups[0].state.tabs.length) {
        for (const tab of groups[1].state.tabs) {
          transfer(tab.id, 1, 0);
        }
      }
      persist({ count: 1, focused: 0 });
    }
  }

  // Closes a tab in its group. A group left without tabs closes. Returns false when no group holds the tab.
  function closeTab(id) {
    const index = owner(id);
    if (index < 0) {
      return false;
    }
    groups[index].close(id);
    collapseEmpty();
    return true;
  }

  return Object.assign(model, { groups, visible, owner, focus, open, split, unsplit, moveToGroup, closeTab, focusedGroup: () => groups[model.state.focused] });
}

