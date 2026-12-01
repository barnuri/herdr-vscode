// INTERIM stand-in for shared/vm/scm.js (owned by the w0-scm node). Delete after that merge and point
// web/client/scm/boot.js at the real vm. Shape follows roadmap section 4.2:
// createVm(host, { repo }) -> { state, actions, rows(state), subscribe(fn) }.
import { READ, NO_HELPERS, parseStatus, diffRows, splitRows } from "../../shared/git-core.js";

const LETTER = { M: "modified", A: "added", D: "deleted", R: "renamed", "?": "untracked", U: "conflict" };

/** @param {string} path */
function splitPath(path) {
  const slash = path.lastIndexOf("/");
  return { name: path.slice(slash + 1), dir: slash < 0 ? "" : path.slice(0, slash) };
}

/** @param {import("../../shared/host.js").Host} host @param {{ repo: string }} options */
export function createVm(host, { repo }) {
  /** @type {Set<() => void>} */
  const listeners = new Set();
  const state = { repo, status: /** @type {any} */ (null), message: "", busy: false, error: /** @type {string | null} */ (null),
    diff: /** @type {any} */ (null), layout: /** @type {"split" | "inline"} */ ("inline") };

  const changed = () => listeners.forEach((listener) => listener());

  /** @param {string[]} args @param {boolean} [read] */
  async function git(args, read = false) {
    const result = await host.exec("git", read ? [...READ, ...args] : args, { cwd: repo });
    if (result.code !== 0) {
      throw new Error((result.stderr || result.stdout || `git ${args[0]} failed`).trim());
    }
    return result.stdout;
  }

  /** @param {() => Promise<unknown>} work */
  async function step(work) {
    state.busy = true;
    state.error = null;
    changed();
    try {
      await work();
    } catch (error) {
      state.error = error instanceof Error ? error.message : String(error);
    }
    await refresh();
  }

  async function refresh() {
    try {
      state.status = parseStatus(await git(["status", "--porcelain=v1", "-z", "-b", "--no-renames", "--untracked-files=all"], true));
      if (state.diff) {
        await loadDiff(state.diff.path, state.diff.staged);
      }
    } catch (error) {
      state.error = error instanceof Error ? error.message : String(error);
    }
    state.busy = false;
    changed();
  }

  /** @param {string} path @param {boolean} staged */
  async function loadDiff(path, staged) {
    const file = state.status?.files.find((/** @type {any} */ entry) => entry.path === path);
    const args = file?.untracked && !staged
      ? ["diff", ...NO_HELPERS, "--no-index", "--", "/dev/null", path]
      : ["diff", ...NO_HELPERS, ...(staged ? ["--cached"] : []), "--", path];
    const result = await host.exec("git", [...READ, ...args], { cwd: repo });
    const lines = result.stdout.split("\n");
    const body = lines.slice(Math.max(0, lines.findIndex((line) => line.startsWith("@@"))));
    const rows = diffRows(body);
    state.diff = { path, staged, binary: /^Binary files /m.test(result.stdout), rows, pairs: splitRows(rows) };
  }

  const actions = {
    refresh: () => step(async () => {}),
    /** @param {string} text */
    setMessage: (text) => { state.message = text; },
    /** @param {string} path */
    stage: (path) => step(() => git(["add", "--", path])),
    /** @param {string} path */
    unstage: (path) => step(() => git(state.status?.noCommits ? ["rm", "--cached", "-q", "--", path] : ["restore", "--staged", "--", path])),
    stageAll: () => step(() => git(["add", "-A"])),
    unstageAll: () => step(() => git(state.status?.noCommits ? ["rm", "--cached", "-r", "-q", "."] : ["reset", "-q"])),
    commit: () => step(async () => {
      if (!state.message.trim()) {
        throw new Error("Type a commit message first.");
      }
      if (!state.status?.staged) {
        await git(["add", "-A"]);
      }
      await git(["commit", "-m", state.message]);
      state.message = "";
    }),
    push: () => step(() => git(state.status?.upstream ? ["push"] : ["push", "-u", "origin", "HEAD"])),
    pull: () => step(() => git(["pull"])),
    /** @param {string} path @param {boolean} staged */
    openDiff: (path, staged) => step(() => loadDiff(path, staged)),
    closeDiff: () => { state.diff = null; changed(); },
    /** @param {"split" | "inline"} layout */
    setDiffLayout: (layout) => { state.layout = layout; changed(); },
  };

  /** @param {typeof state} current */
  function rows(current) {
    const status = current.status;
    const files = status?.files ?? [];
    /** @param {boolean} staged */
    const fileRows = (staged) => files.filter((/** @type {any} */ file) => (staged ? file.staged : file.unstaged || file.untracked)).map((/** @type {any} */ file) => {
      const code = file.untracked ? "?" : file.conflict ? "U" : (staged ? file.x : file.y) || "M";
      return {
        path: file.path, ...splitPath(file.path), letter: code === "?" ? "U" : code, color: LETTER[/** @type {keyof LETTER} */ (code)] ?? "modified",
        actions: [
          { id: "openDiff", title: "Open Changes", args: [file.path, staged] },
          staged ? { id: "unstage", title: "Unstage Changes", icon: "−", args: [file.path] } : { id: "stage", title: "Stage Changes", icon: "+", args: [file.path] },
        ],
      };
    });
    const unpushed = Boolean(status && (status.ahead || (!status.upstream && !status.noCommits)));
    const primary = files.length
      ? { action: "commit", label: "✓ Commit" }
      : unpushed ? { action: "push", label: status?.upstream ? `Sync Changes ↑${status.ahead}` : "Publish Branch" } : null;
    return {
      repo: current.repo.split("/").pop(), branch: status?.branch ?? null, ahead: status?.ahead ?? 0, behind: status?.behind ?? 0,
      busy: current.busy, error: current.error, message: current.message, primary,
      groups: [
        { id: "index", label: "Staged Changes", actions: [{ id: "unstageAll", title: "Unstage All Changes", icon: "−" }], files: fileRows(true) },
        { id: "workingTree", label: "Changes", actions: [{ id: "stageAll", title: "Stage All Changes", icon: "+" }], files: fileRows(false) },
      ],
      diff: current.diff && { ...current.diff, layout: current.layout },
    };
  }

  return {
    state, actions, rows, refresh,
    /** @param {() => void} listener */
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
  };
}
