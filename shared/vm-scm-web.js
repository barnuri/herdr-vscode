import { READ, NO_HELPERS, parseStatus, diffRows, splitRows } from "./git-core.js";

const LETTER = { M: "modified", A: "added", D: "deleted", R: "renamed", "?": "untracked", U: "conflict" };

/** @param {string} filePath */
function splitPath(filePath) {
  const slash = filePath.lastIndexOf("/");
  return { name: filePath.slice(slash + 1), dir: slash < 0 ? "" : filePath.slice(0, slash) };
}

/** @param {import("./host.js").Host} host @param {{ repo: string }} options */
export function createVm(host, { repo }) {
  const listeners = new Set();
  const state = { repo, status: /** @type {any} */ (null), message: "", busy: false, error: /** @type {string | null} */ (null), diff: /** @type {any} */ (null), layout: /** @type {"split" | "inline"} */ ("inline"), confirmCommit: false };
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

  /** @param {string} filePath @param {boolean} staged */
  async function loadDiff(filePath, staged) {
    const file = state.status?.files.find((entry) => entry.path === filePath);
    const args = file?.untracked && !staged
      ? ["diff", ...NO_HELPERS, "--no-index", "--", "/dev/null", filePath]
      : ["diff", ...NO_HELPERS, ...(staged ? ["--cached"] : []), "--", filePath];
    const result = await host.exec("git", [...READ, ...args], { cwd: repo });
    const lines = result.stdout.split("\n");
    const body = lines.slice(Math.max(0, lines.findIndex((line) => line.startsWith("@@"))));
    state.diff = { path: filePath, staged, binary: /^Binary files /mu.test(result.stdout), rows: diffRows(body), pairs: splitRows(diffRows(body)) };
  }

  const actions = {
    refresh: () => step(async () => {}),
    setMessage: (text) => { state.message = text; },
    stage: (filePath) => step(() => git(["add", "--", filePath])),
    unstage: (filePath) => step(() => git(state.status?.noCommits ? ["rm", "--cached", "-q", "--", filePath] : ["restore", "--staged", "--", filePath])),
    stageAll: () => step(() => git(["add", "-A"])),
    unstageAll: () => step(() => git(state.status?.noCommits ? ["rm", "--cached", "-r", "-q", "."] : ["reset", "-q"])),
    commit: () => step(async () => {
      if (!state.message.trim()) {
        throw new Error("Type a commit message first.");
      }
      if (!state.status?.staged) {
        state.confirmCommit = true;
        return;
      }
      await git(["commit", "-m", state.message]);
      state.message = "";
    }),
    confirmStageAllCommit: () => step(async () => {
      state.confirmCommit = false;
      await git(["add", "-A"]);
      await git(["commit", "-m", state.message]);
      state.message = "";
    }),
    cancelCommit: () => { state.confirmCommit = false; changed(); },
    push: () => step(() => git(state.status?.upstream ? ["push"] : ["push", "-u", "origin", "HEAD"])),
    pull: () => step(() => git(["pull"])),
    openDiff: (filePath, staged) => step(() => loadDiff(filePath, staged)),
    closeDiff: () => { state.diff = null; changed(); },
    setDiffLayout: (layout) => { state.layout = layout; changed(); },
  };

  function rows(current) {
    const status = current.status;
    const files = status?.files ?? [];
    const fileRows = (staged) => files.filter((file) => (staged ? file.staged : file.unstaged || file.untracked)).map((file) => {
      const code = file.untracked ? "?" : file.conflict ? "U" : (staged ? file.x : file.y) || "M";
      return {
        path: file.path, ...splitPath(file.path), letter: code === "?" ? "U" : code, color: LETTER[code] ?? "modified",
        actions: [
          { id: "openDiff", title: "Open Changes", args: [file.path, staged] },
          staged ? { id: "unstage", title: "Unstage Changes", icon: "−", args: [file.path] } : { id: "stage", title: "Stage Changes", icon: "+", args: [file.path] },
        ],
      };
    });
    const unpushed = Boolean(status && (status.ahead || (!status.upstream && !status.noCommits)));
    const primary = files.length ? { action: "commit", label: "✓ Commit" } : unpushed ? { action: "push", label: status?.upstream ? `Sync Changes ↑${status.ahead}` : "Publish Branch" } : null;
    return {
      repo: current.repo.split("/").pop(), branch: status?.branch ?? null, ahead: status?.ahead ?? 0, behind: status?.behind ?? 0,
      busy: current.busy, error: current.error, message: current.message, primary,
      confirm: current.confirmCommit ? { text: "No changes are staged. Stage all changes and commit?", ok: { action: "confirmStageAllCommit", label: "Stage All and Commit" }, cancel: { action: "cancelCommit", label: "Cancel" } } : null,
      groups: [
        { id: "index", label: "Staged Changes", actions: [{ id: "unstageAll", title: "Unstage All Changes", icon: "−" }], files: fileRows(true) },
        { id: "workingTree", label: "Changes", actions: [{ id: "stageAll", title: "Stage All Changes", icon: "+" }], files: fileRows(false) },
      ],
      diff: current.diff && { ...current.diff, layout: current.layout },
    };
  }

  return { state, actions, rows, refresh, subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); } };
}
