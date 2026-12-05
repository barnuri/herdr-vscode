import { READ, NO_HELPERS, parseStatus, diffRows, splitRows } from "./git-core.js";
import { discardPlan, hunkPatch, splitHunks } from "./scm-core.js";
import { discardDetail, discardSteps, loadBranches, loadStashes, stashArgs } from "./vm-scm.js";
import { APPLY } from "./vm-diff.js";

const LETTER = { M: "modified", A: "added", D: "deleted", R: "renamed", "?": "untracked", U: "conflict" };

/** @param {string} filePath */
function splitPath(filePath) {
  const slash = filePath.lastIndexOf("/");
  return { name: filePath.slice(slash + 1), dir: slash < 0 ? "" : filePath.slice(0, slash) };
}

// `sh -c APPLY` arguments that apply one hunk patch: to the index (stage, or unstage when reversed) or,
// with `worktree`, reversed to the working tree (discard).
/** @param {string} patch @param {{ reverse?: boolean, worktree?: boolean }} mode */
export function hunkApplyArgs(patch, { reverse = false, worktree = false }) {
  return ["-c", APPLY, "herdr-vscode-apply", patch, ...READ, "apply", ...(worktree ? [] : ["--cached"]), "--whitespace=nowarn", ...(reverse ? ["--reverse"] : [])];
}

// The actions each hunk header of a diff offers.
/** @param {{ staged: boolean, untracked: boolean }} diff */
export function hunkActionsOf({ staged, untracked }) {
  if (untracked) {
    return [];
  }
  return staged
    ? [{ id: "unstageHunk", title: "Unstage Hunk", icon: "−" }]
    : [{ id: "stageHunk", title: "Stage Hunk", icon: "+" }, { id: "discardHunk", title: "Discard Hunk", icon: "↶" }];
}

/** @param {import("./host.js").Host} host @param {{ repo: string }} options */
export function createVm(host, { repo }) {
  const listeners = new Set();
  const state = { repo, status: /** @type {any} */ (null), message: "", busy: false, error: /** @type {string | null} */ (null), diff: /** @type {any} */ (null), layout: /** @type {"split" | "inline"} */ ("inline"), confirmCommit: false, pending: /** @type {{ text: string, label: string, run: () => Promise<unknown> } | null} */ (null), stashes: /** @type {any[]} */ ([]), showBranches: false, branches: /** @type {any[]} */ ([]), branchName: "" };
  const changed = () => listeners.forEach((listener) => listener());

  /** @param {string[]} args @param {boolean} [read] */
  async function git(args, read = false) {
    const result = await host.exec("git", read ? [...READ, ...args] : args, { cwd: repo });
    if (result.code !== 0) {
      throw new Error((result.stderr || result.stdout || `git ${args[0]} failed`).trim());
    }
    return result.stdout;
  }

  /** @param {string} command @param {string[]} args */
  async function run(command, args) {
    const result = await host.exec(command, args, { cwd: repo });
    if (result.code !== 0) {
      throw new Error((result.stderr || result.stdout || `${command} failed`).trim());
    }
    return result.stdout;
  }

  const runRead = (/** @type {string[]} */ args) => host.exec("git", [...READ, ...args], { cwd: repo });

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
      state.stashes = await loadStashes(runRead).catch(() => []);
      state.branches = state.showBranches ? await loadBranches(runRead).catch(() => []) : [];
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
    state.diff = { path: filePath, staged, untracked: Boolean(file?.untracked && !staged), hunks: splitHunks(lines), binary: /^Binary files /mu.test(result.stdout), rows: diffRows(body), pairs: splitRows(diffRows(body)) };
  }

  /** @param {string[]} restore @param {string[]} trash @param {string | null} single */
  function askDiscard(restore, trash, single) {
    if (!restore.length && !trash.length) {
      return;
    }
    state.pending = {
      text: `Discard changes? ${discardDetail(restore, trash, single)}`, label: "Discard",
      run: async () => {
        for (const { cmd, args } of discardSteps(restore, trash)) {
          await run(cmd, args);
        }
      },
    };
    changed();
  }

  /** @param {number} index @param {{ reverse?: boolean, worktree?: boolean }} mode */
  function applyHunk(index, mode) {
    const { head, hunks } = state.diff?.hunks ?? { head: [], hunks: [] };
    if (!hunks[index]) {
      throw new Error("That hunk is gone. Refresh the diff.");
    }
    return run("sh", hunkApplyArgs(hunkPatch(head, hunks[index]), mode));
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
    cancelCommit: () => { state.confirmCommit = false; state.pending = null; changed(); },
    confirmPending: () => step(async () => {
      const pending = state.pending;
      state.pending = null;
      await pending?.run();
    }),
    discard: (filePath) => {
      const file = state.status?.files.find((entry) => entry.path === filePath);
      const plan = discardPlan(file ? [file] : []);
      askDiscard(plan.restore, plan.trash, filePath);
    },
    discardAll: () => {
      const plan = discardPlan(state.status?.files ?? []);
      askDiscard(plan.restore, plan.trash, null);
    },
    amend: () => step(async () => {
      await git(["commit", "--amend", ...(state.message.trim() ? ["-m", state.message] : ["--no-edit"])]);
      state.message = "";
    }),
    stash: () => step(() => git(stashArgs({ untracked: true, value: state.message.trim() || undefined }))),
    stashPop: (ref) => step(() => git(["stash", "pop", ref])),
    stashDrop: (ref) => {
      state.pending = { text: `Drop ${ref}? The stash is deleted.`, label: "Drop Stash", run: () => git(["stash", "drop", ref]) };
      changed();
    },
    push: () => step(() => git(state.status?.upstream ? ["push"] : ["push", "-u", "origin", "HEAD"])),
    pull: () => step(() => git(["pull"])),
    sync: () => step(async () => {
      if (state.status?.upstream) {
        await git(["pull"]);
      }
      await git(state.status?.upstream ? ["push"] : ["push", "-u", "origin", "HEAD"]);
    }),
    toggleBranches: () => { state.showBranches = !state.showBranches; return step(async () => {}); },
    setBranchName: (text) => { state.branchName = text; },
    checkout: (name) => step(() => git(["switch", name])),
    createBranch: () => step(async () => {
      const name = state.branchName.trim();
      if (!name) {
        throw new Error("Type a branch name first.");
      }
      await git(["switch", "-c", name]);
      state.branchName = "";
    }),
    stageHunk: (_path, index) => step(() => applyHunk(index, {})),
    unstageHunk: (_path, index) => step(() => applyHunk(index, { reverse: true })),
    discardHunk: (_path, index) => {
      state.pending = { text: "Discard this hunk? It goes back to the last staged version.", label: "Discard", run: () => applyHunk(index, { reverse: true, worktree: true }) };
      changed();
    },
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
          ...(staged || file.conflict ? [] : [{ id: "discard", title: "Discard Changes", icon: "↶", args: [file.path] }]),
          staged ? { id: "unstage", title: "Unstage Changes", icon: "−", args: [file.path] } : { id: "stage", title: "Stage Changes", icon: "+", args: [file.path] },
        ],
      };
    });
    const unpushed = Boolean(status && (status.ahead || (!status.upstream && !status.noCommits)));
    const primary = files.length ? { action: "commit", label: "✓ Commit" } : unpushed ? { action: status?.upstream ? "sync" : "push", label: status?.upstream ? `Sync Changes ↑${status.ahead}` : "Publish Branch" } : null;
    const stashRows = current.stashes.map((stash) => ({
      path: stash.ref, name: stash.subject, dir: stash.ref, letter: "S", color: "modified",
      actions: [{ id: "stashPop", title: "Pop Stash", icon: "↑", args: [stash.ref] }, { id: "stashDrop", title: "Drop Stash", icon: "×", args: [stash.ref] }],
    }));
    return {
      repo: current.repo.split("/").pop(), branch: status?.branch ?? null, ahead: status?.ahead ?? 0, behind: status?.behind ?? 0,
      busy: current.busy, error: current.error, message: current.message, primary,
      tools: [
        { id: "amend", title: current.message.trim() ? "Amend the last commit with this message" : "Amend the last commit, keep its message", icon: "Amend" },
        { id: "stash", title: "Stash all changes, untracked included", icon: "Stash" },
        ...(status?.upstream ? [{ id: "sync", title: "Pull, then push", icon: "Sync" }] : []),
        { id: "toggleBranches", title: "Show or hide branches", icon: current.showBranches ? "Hide Branches" : "Branches" },
      ],
      branches: current.showBranches ? current.branches.map((branch) => ({ name: branch.name, current: branch.current, sub: branch.subject, actions: branch.current ? [] : [{ id: "checkout", title: "Switch to this branch", icon: "Switch", args: [branch.name] }] })) : null,
      branchName: current.branchName,
      confirm: current.pending ? { text: current.pending.text, ok: { action: "confirmPending", label: current.pending.label }, cancel: { action: "cancelCommit", label: "Cancel" } } : current.confirmCommit ? { text: "No changes are staged. Stage all changes and commit?", ok: { action: "confirmStageAllCommit", label: "Stage All and Commit" }, cancel: { action: "cancelCommit", label: "Cancel" } } : null,
      groups: [
        { id: "index", label: "Staged Changes", actions: [{ id: "unstageAll", title: "Unstage All Changes", icon: "−" }], files: fileRows(true) },
        { id: "workingTree", label: "Changes", actions: [{ id: "discardAll", title: "Discard All Changes", icon: "↶" }, { id: "stageAll", title: "Stage All Changes", icon: "+" }], files: fileRows(false) },
        { id: "stashes", label: "Stashes", actions: [], files: stashRows },
      ],
      diff: current.diff && { ...current.diff, layout: current.layout, hunkActions: hunkActionsOf(current.diff) },
    };
  }

  return { state, actions, rows, refresh, subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); } };
}
