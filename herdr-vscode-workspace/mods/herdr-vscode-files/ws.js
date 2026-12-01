// The workspace context every herdr-vscode mod shares (the Herdr side; the rules are in ws-core.js).
//   shared("herdr-vscode.workspace") = { file, name, roots: [{ name, path }] }   written by herdr-vscode-workspace only
//   shared("herdr-vscode.active")    = { root, on, name, by, at }                 the repo picked in Workspace
//   shared("herdr-vscode.changed")   = { root, at }                                someone changed a repo: reread
import { spaces, panes, focused, shared, setShared, exec, readTextFile, watchFolder } from "herdr";
import {
  chooseContext, contextKey, rootsFromWorkspace, workspaceName, rootFor, rootTarget, baseName, editFolders, stringifyWorkspace, parentOf,
} from "./ws-core.js";
import { parseJsonc, stripJsonc } from "./jsonc.js";
import { READ } from "./git-core.js";
import { isGitStatePath, snapshotKey, isFreshSnapshot, pruneEntries, capEntries } from "./perf-core.js";
import { featureEnabled } from "./settings.js";

export { contextKey, rootFor, baseName };

const WORKSPACE_KEY = "herdr-vscode.workspace";
const ACTIVE_KEY = "herdr-vscode.active";
const CHANGED_KEY = "herdr-vscode.changed";
const SCRIPT_NAME = "herdr-vscode-ws";
const FIND_WORKSPACE_SCRIPT = 'd="$1"; while :; do for f in "$d"/*.code-workspace; do [ -f "$f" ] && { printf "%s" "$f"; exit 0; }; done; [ "$d" = "$HOME" ] || [ "$d" = "/" ] || [ -z "$d" ] && exit 1; d=$(dirname "$d"); done';
const GIT_CHILDREN_SCRIPT = 'for d in "$1"/*/; do [ -e "${d}.git" ] && printf "%s\\n" "${d%/}"; done; exit 0';
// The text goes as an argument, never into the script; temp file then rename keeps the write atomic.
const WRITE_SCRIPT = 'tmp="$1.herdr-vscode-tmp" && printf "%s" "$2" > "$tmp" && mv -f -- "$tmp" "$1"';

/** @param {string} terminal @returns {string | null} */
const machineOfTerminal = (terminal) => (terminal.includes("/") ? terminal.split("/")[0] : null);

// What has focus: a terminal (pane or layout block) with its folder and branch, or a mod pane.
export function focusInfo() {
  const focus = focused();
  const space = spaces().find((/** @type {any} */ candidate) => candidate.id === focus?.space) ?? spaces().find((/** @type {any} */ candidate) => candidate.active) ?? null;
  const machine = space?.machine ?? null;
  if (focus && focus.pane === null && focus.terminal) {
    return { cwd: focus.cwd ?? null, branch: null, on: machineOfTerminal(focus.terminal), terminal: focus.terminal, pane: null, space };
  }
  const pane = focus?.pane ? panes().find((/** @type {any} */ candidate) => candidate.pane === focus.pane) ?? null : null;
  if (!pane || pane.mod || !pane.terminal) {
    return { cwd: null, branch: null, on: machine, terminal: null, pane, space };
  }
  return { cwd: pane.cwd ?? null, branch: pane.branch ?? null, on: machine, terminal: pane.terminal, pane, space };
}

/** @typedef {{ file?: string, name?: string, roots: { name: string, path: string, on?: string|null }[] }} Workspace */
/** @typedef {{ root: string, on?: string|null, name: string, by: string, at: number }} Active */
export const workspace = () => /** @type {Workspace|null} */ (shared(WORKSPACE_KEY) ?? null);
export const active = () => /** @type {Active|null} */ (shared(ACTIVE_KEY) ?? null);

// The folder this mod shows, why ("root" | "repo" | "active" | "focus" | "space"), and the focus.
export function ctx() {
  const focus = focusInfo();
  return {
    ...chooseContext({ focus, roots: workspace()?.roots ?? [], active: active(), spaceFolder: focus.space?.folder ?? null }),
    focus,
  };
}

// The active space's folder only (the name in the top bar and the status bar), whatever file or terminal has focus.
export function spaceCtx() {
  const focus = focusInfo();
  return { cwd: focus.space?.folder ?? null, on: focus.space?.machine ?? null, source: "space", root: /** @type {any} */ (null), focus };
}

// by "pick": you chose it (wins over the focused terminal until focus moves); "focus": followed.
/** @param {any} root @param {string} [by] */
export function setActive(root, by = "pick") {
  const current = /** @type {Active|null} */ (active());
  if (current?.root === root.path && current?.by === by) {
    return;
  }
  setShared(ACTIVE_KEY, { root: root.path, on: root.on ?? null, name: root.name, by, at: Date.now() });
}

// Tell every herdr-vscode mod that a repo changed (after stage, commit, pull...).
/** @param {string | null} [root] */
export const bump = (root) => setShared(CHANGED_KEY, { root: root ?? null, at: Date.now() });
export const changedAt = () => /** @type {{ root: string|null, at: number }|null} */ (shared(CHANGED_KEY))?.at ?? 0;

const STATUS_KEY = "herdr-vscode.gitstatus";
const WATCHED_KEY = "herdr-vscode.gitwatch";
const STATUS_MAX_AGE_MS = 5000;
const STATUS_MAX_ENTRIES = 32;

// One `git status` per repo and argument set for all mods: a result younger than `maxAgeMs` and
// newer than the last bump() is reused from shared(), so Changes, Status, Workspace and Files do
// not each start their own process for the same repo.
/** @param {string} root @param {string[]} args @param {{ on?: string | null, maxAgeMs?: number, timeout?: number }} [options] */
export async function gitStatus(root, args, { on = null, maxAgeMs = STATUS_MAX_AGE_MS, timeout } = {}) {
  const key = snapshotKey(on, root, args);
  const entries = /** @type {Record<string, { at: number, code: number, stdout: string }>} */ (shared(STATUS_KEY) ?? {});
  if (isFreshSnapshot(entries[key], Date.now(), maxAgeMs, changedAt())) {
    return { code: entries[key].code, stdout: entries[key].stdout, stderr: "" };
  }
  const at = Date.now();
  const result = await git(args, { cwd: root, on, timeout });
  const latest = /** @type {Record<string, any>} */ (shared(STATUS_KEY) ?? {});
  setShared(STATUS_KEY, capEntries({ ...latest, [key]: { at, code: result.code, stdout: result.stdout } }, STATUS_MAX_ENTRIES));
  return result;
}

// Drops the entries of a shared map whose id is not in `liveIds`; writes only when one was dropped.
/** @param {string} key @param {Iterable<string>} liveIds @param {(key: string) => string} [idOf] */
export function pruneShared(key, liveIds, idOf) {
  const kept = pruneEntries(/** @type {Record<string, unknown> | null} */ (shared(key)), liveIds, idOf);
  if (kept) {
    setShared(key, kept);
  }
}

// The repo whose <gitdir> is watched, or null: its mods can poll slowly.
/** @param {string | null | undefined} root */
export const isGitWatched = (root) => Boolean(root) && /** @type {any} */ (shared(WATCHED_KEY))?.root === root;

// Watches <gitdir> (HEAD, index, refs) of a local repo and calls bump(root) when it moves, so a
// commit in a terminal shows at once. Returns a stop function. Remote repos are not watched.
/** @param {string} root @param {any} cx @param {{ on?: string | null }} [options] */
export function watchGitDir(root, cx, { on = null } = {}) {
  if (!featureEnabled("sourceControl")) {
    return () => {};
  }
  let stopped = false;
  /** @type {any} */
  let watcher = null;
  if (on) {
    return () => {};
  }
  cx.spawn(async () => {
    const result = await git(["rev-parse", "--absolute-git-dir"], { cwd: root }).catch(() => /** @type {any} */ (null));
    const gitdir = result?.code === 0 ? result.stdout.trim() : "";
    if (!gitdir || stopped) {
      return;
    }
    setShared(WATCHED_KEY, { root, at: Date.now() });
    while (!stopped && featureEnabled("sourceControl")) {
      let paths;
      try {
        watcher = watchFolder(gitdir);
        paths = await watcher;
      } catch {
        break;
      }
      if (stopped) {
        return;
      }
      if (paths.some((/** @type {string} */ path) => isGitStatePath(path, gitdir))) {
        bump(root);
      }
    }
    if (isGitWatched(root)) {
      setShared(WATCHED_KEY, null);
    }
  });
  return () => {
    stopped = true;
    watcher?.cancel?.();
    if (isGitWatched(root)) {
      setShared(WATCHED_KEY, null);
    }
  };
}

/** @param {string[]} args @param {{ cwd?: string, on?: string | null, timeout?: number }} [options] */
export const git = (args, { cwd, on = null, timeout } = {}) =>
  exec("git", [...READ, ...args], { cwd, on, ...(timeout ? { timeout } : {}) });

// Runs a command in a workspace root on the machine that holds it (rules: rootTarget in ws-core.js),
// so a caller never drops `on` for a remote root. `root` is a path or a { path, on } root.
/** @param {string | { path?: string | null, on?: string | null }} root @param {string} cmd @param {string[]} args @param {{ timeout?: number }} [options] */
export function rootExec(root, cmd, args, { timeout } = {}) {
  const target = rootTarget(root, workspace()?.roots ?? [], active());
  if (!target) {
    return Promise.reject(new Error("rootExec: no root path"));
  }
  return exec(cmd, args, { cwd: target.cwd, on: target.on, ...(timeout ? { timeout } : {}) });
}

// The same for read-only git (READ flags as in git()).
/** @param {string | { path?: string | null, on?: string | null }} root @param {string[]} args @param {{ timeout?: number }} [options] */
export const rootGit = (root, args, options = {}) => rootExec(root, "git", [...READ, ...args], options);

// The machine of a root (null: this Mac), for views that open its files.
/** @param {string | { path?: string | null, on?: string | null }} root @returns {string | null} */
export const rootOn = (root) => rootTarget(root, workspace()?.roots ?? [], active())?.on ?? null;

// The repository top for a folder, or null. Cached per copy (pass the copy's own Map).
/** @param {Map<string, string | null>} cache @param {string} cwd @param {string | null} [on] @returns {Promise<string | null>} */
export async function repoTop(cache, cwd, on) {
  const key = `${on ?? ""}|${cwd}`;
  if (cache.has(key)) {
    return cache.get(key);
  }
  const result = await git(["rev-parse", "--show-toplevel"], { cwd, on }).catch(() => /** @type {any} */ (null));
  const top = result?.code === 0 ? result.stdout.trim() : null;
  cache.set(key, top);
  return top;
}

// The nearest *.code-workspace at or above `dir` (stopping at home), or null.
/** @param {string} dir */
export async function findWorkspaceFile(dir) {
  if (!dir) {
    return null;
  }
  const result = await exec("sh", ["-c", FIND_WORKSPACE_SCRIPT, SCRIPT_NAME, dir]).catch(() => /** @type {any} */ (null));
  return result?.code === 0 && result.stdout ? result.stdout : null;
}

// A folder with no workspace file: its immediate subfolders that are git repos.
/** @param {string} dir */
export async function folderRoots(dir) {
  const result = await exec("sh", ["-c", GIT_CHILDREN_SCRIPT, SCRIPT_NAME, dir]).catch(() => /** @type {any} */ (null));
  return (result?.stdout ?? "").split("\n").filter(Boolean).map((/** @type {string} */ path) => ({ name: baseName(path), path }));
}

/** @param {string} file @returns {Promise<string>} */
async function readWorkspaceText(file) {
  const text = await readTextFile(file);
  if (text === null) {
    throw new Error(`${file} is gone`);
  }
  return text;
}

/** @param {string} file */
export async function loadWorkspace(file) {
  const text = await readWorkspaceText(file);
  return { file, name: workspaceName(file), roots: rootsFromWorkspace(file, parseJsonc(text)) };
}

/** @param {string} path @param {string} text @param {string | null} [on] */
export async function writeText(path, text, on = null) {
  const result = await exec("sh", ["-c", WRITE_SCRIPT, "herdr-vscode-write", path, text], { on });
  if (result.code !== 0) {
    throw new Error(result.stderr.trim() || `Couldn't write ${path}`);
  }
}

// Reads the file again right before writing, so whatever VS Code saved meanwhile is kept and
// only this one edit (see ws-core editFolders) is applied on top.
/** @param {string} file @param {any} op */
export async function editWorkspaceFile(file, op) {
  const text = await readWorkspaceText(file);
  const next = editFolders(parseJsonc(text), parentOf(file), op);
  const lostComments = stripJsonc(text).replace(/\s/g, "") !== text.replace(/\s/g, "");
  await writeText(file, stringifyWorkspace(next));
  return { ws: { file, name: workspaceName(file), roots: rootsFromWorkspace(file, next) }, lostComments };
}
