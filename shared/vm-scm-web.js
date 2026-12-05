import { READ, NO_HELPERS, parseStatus, diffRows, splitRows } from "./git-core.js";
import { discardPlan, hunkPatch, splitHunks } from "./scm-core.js";
import { discardDetail, discardSteps, loadBranches, loadStashes, stashArgs } from "./vm-scm.js";
import { APPLY } from "./vm-diff.js";
import { applySmartCommit, autofetchDue, commitArgs, fetchArgs, postCommitThen, prefixedBranchName, pullArgs, pushArgs, readGitSettings } from "./git-settings-core.js";
import { diffOptionArgs } from "./text-core.js";

const SPLIT_RATIO_MIN = 0.15;
const SPLIT_RATIO_MAX = 0.85;
const SPLIT_RATIO_DEFAULT = 0.5;
// The settings the view follows: [state key, section, key, normalizer].
const VIEW_SETTINGS = /** @type {const} */ ([
  ["view", "scm", "view", (/** @type {unknown} */ value) => (value === "tree" ? "tree" : "flat")],
  ["layout", "scm", "diffLayout", (/** @type {unknown} */ value) => (value === "split" ? "split" : "inline")],
  ["splitRatio", "scm", "splitRatio", (/** @type {unknown} */ value) => {
    const ratio = Number(value);
    return Number.isFinite(ratio) ? Math.min(SPLIT_RATIO_MAX, Math.max(SPLIT_RATIO_MIN, ratio)) : SPLIT_RATIO_DEFAULT;
  }],
  ["ignoreTrimWhitespace", "diffEditor", "ignoreTrimWhitespace", (/** @type {unknown} */ value) => value === true],
]);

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
/** @param {{ staged: boolean, untracked: boolean, ignoreTrimWhitespace?: boolean }} diff */
export function hunkActionsOf({ staged, untracked, ignoreTrimWhitespace = false }) {
  // Hunks of a whitespace-trimmed diff do not apply to the index, so they are not offered.
  if (untracked || ignoreTrimWhitespace) {
    return [];
  }
  return staged
    ? [{ id: "unstageHunk", title: "Unstage Hunk", icon: "−" }]
    : [{ id: "stageHunk", title: "Stage Hunk", icon: "+" }, { id: "discardHunk", title: "Discard Hunk", icon: "↶" }];
}

/** @param {import("./host.js").Host} host @param {{ repo: string }} options */
export function createVm(host, { repo }) {
  const listeners = new Set();
  const state = { repo, status: /** @type {any} */ (null), message: "", busy: false, error: /** @type {string | null} */ (null), diff: /** @type {any} */ (null), layout: /** @type {"split" | "inline"} */ ("inline"), view: /** @type {"flat" | "tree"} */ ("flat"), splitRatio: SPLIT_RATIO_DEFAULT, ignoreTrimWhitespace: false, confirmCommit: false, pending: /** @type {{ text: string, label: string, run: () => Promise<unknown> } | null} */ (null), stashes: /** @type {any[]} */ ([]), showBranches: false, branches: /** @type {any[]} */ ([]), branchName: "" };
  const changed = () => listeners.forEach((listener) => listener());
  const gitSettings = () => readGitSettings((section, key, fallback) => host.settings?.get(section, key, fallback) ?? fallback);
  let lastFetchAt = /** @type {number | null} */ (null);

  // Take a view setting from the settings cache when the value there changed since the last look
  // (the file loaded, or another window edited it). A value this vm just set stays until the cache catches up.
  const seen = /** @type {Record<string, unknown>} */ ({});
  function syncSettings() {
    let moved = false;
    for (const [field, section, key, normalize] of VIEW_SETTINGS) {
      const raw = host.settings?.get(section, key, undefined);
      if (raw !== seen[field] || !(field in seen)) {
        seen[field] = raw;
        const value = normalize(raw);
        if (state[field] !== value) {
          state[field] = value;
          moved = true;
        }
      }
    }
    return moved;
  }
  /** @param {string} section @param {string} key @param {unknown} value */
  const persist = (section, key, value) => { void Promise.resolve(host.settings?.set(section, key, value)).catch(() => {}); };
  syncSettings();
  void Promise.resolve(host.settings?.whenReady?.()).then(() => { if (syncSettings()) { changed(); } }, () => {});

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
    syncSettings();
    try {
      await autofetch();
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

  // Source Control refreshes are the clock: the first one starts the period, a later one fetches when it passed.
  async function autofetch() {
    const settings = gitSettings();
    const now = Date.now();
    lastFetchAt ??= now;
    if (autofetchDue({ enabled: settings.autofetch, periodSeconds: settings.autofetchPeriod, lastAt: lastFetchAt, now })) {
      lastFetchAt = now;
      await runRead(fetchArgs({ prune: settings.pruneOnFetch })).catch(() => {});
    }
  }

  /** @param {string} filePath @param {boolean} staged */
  async function loadDiff(filePath, staged) {
    const file = state.status?.files.find((entry) => entry.path === filePath);
    const args = file?.untracked && !staged
      ? ["diff", ...NO_HELPERS, "--no-index", "--", "/dev/null", filePath]
      : ["diff", ...NO_HELPERS, ...diffOptionArgs({ ignoreTrimWhitespace: state.ignoreTrimWhitespace }), ...(staged ? ["--cached"] : []), "--", filePath];
    const result = await host.exec("git", [...READ, ...args], { cwd: repo });
    const lines = result.stdout.split("\n");
    const body = lines.slice(Math.max(0, lines.findIndex((line) => line.startsWith("@@"))));
    state.diff = { path: filePath, staged, untracked: Boolean(file?.untracked && !staged), ignoreTrimWhitespace: state.ignoreTrimWhitespace, hunks: splitHunks(lines), binary: /^Binary files /mu.test(result.stdout), rows: diffRows(body), pairs: splitRows(diffRows(body)) };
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

  // Push the branch (publish it when it has no upstream), with the git.* push rules.
  function pushStep({ force = false } = {}) {
    const { followTagsWhenSync, useForcePushWithLease } = gitSettings();
    const [push, ...flags] = pushArgs({ followTags: followTagsWhenSync, force, withLease: useForcePushWithLease });
    return git([push, ...flags, ...(state.status?.upstream ? [] : ["-u", "origin", "HEAD"])]);
  }
  const pullStep = () => git(pullArgs({ autoStash: gitSettings().autoStash }));
  async function syncStep() {
    if (state.status?.upstream) {
      await pullStep();
    }
    await pushStep();
  }
  // git.postCommitCommand: what runs after a commit (not an amend).
  async function afterCommit() {
    const then = postCommitThen(gitSettings().postCommitCommand);
    if (then === "push") {
      await pushStep();
    } else if (then === "sync") {
      await syncStep();
    }
  }
  const commitStep = () => git(commitArgs({ signOff: gitSettings().alwaysSignOff, message: state.message }));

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
        if (!gitSettings().enableSmartCommit) {
          throw new Error("Nothing staged. Stage files first (Smart Commit is off).");
        }
        state.confirmCommit = true;
        return;
      }
      await commitStep();
      state.message = "";
      await afterCommit();
    }),
    confirmStageAllCommit: () => step(async () => {
      state.confirmCommit = false;
      await git(["add", "-A"]);
      await commitStep();
      state.message = "";
      await afterCommit();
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
      const { alwaysSignOff } = gitSettings();
      await git(state.message.trim() ? commitArgs({ amend: true, signOff: alwaysSignOff, message: state.message }) : ["commit", "--amend", ...(alwaysSignOff ? ["--signoff"] : []), "--no-edit"]);
      state.message = "";
    }),
    stash: () => step(() => git(stashArgs({ untracked: true, value: state.message.trim() || undefined }))),
    stashPop: (ref) => step(() => git(["stash", "pop", ref])),
    stashDrop: (ref) => {
      state.pending = { text: `Drop ${ref}? The stash is deleted.`, label: "Drop Stash", run: () => git(["stash", "drop", ref]) };
      changed();
    },
    push: () => step(() => pushStep()),
    pushForce: () => {
      state.pending = { text: "Force push? Commits on the remote branch that you do not have can be lost.", label: "Force Push", run: () => pushStep({ force: true }) };
      changed();
    },
    pull: () => step(pullStep),
    fetch: () => step(() => git(fetchArgs({ prune: gitSettings().pruneOnFetch }))),
    sync: () => step(syncStep),
    toggleBranches: () => { state.showBranches = !state.showBranches; return step(async () => {}); },
    setBranchName: (text) => { state.branchName = text; },
    checkout: (name) => step(() => git(["switch", name])),
    createBranch: () => step(async () => {
      const name = state.branchName.trim();
      if (!name) {
        throw new Error("Type a branch name first.");
      }
      await git(["switch", "-c", prefixedBranchName(gitSettings().branchPrefix, name)]);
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
    setDiffLayout: (layout) => { state.layout = layout === "split" ? "split" : "inline"; persist("scm", "diffLayout", state.layout); changed(); },
    setView: (view) => { state.view = view === "tree" ? "tree" : "flat"; persist("scm", "view", state.view); changed(); },
    setSplitRatio: (ratio) => {
      const [, , , normalize] = VIEW_SETTINGS[2];
      state.splitRatio = normalize(ratio);
      persist("scm", "splitRatio", state.splitRatio);
      changed();
    },
    toggleIgnoreTrimWhitespace: () => {
      state.ignoreTrimWhitespace = !state.ignoreTrimWhitespace;
      persist("diffEditor", "ignoreTrimWhitespace", state.ignoreTrimWhitespace);
      return step(async () => { if (state.diff) { await loadDiff(state.diff.path, state.diff.staged); } });
    },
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
    const smart = applySmartCommit({ kind: files.length && !status?.staged ? "commitAll" : "commit", enabled: true, label: "✓ Commit", tip: "" }, gitSettings().enableSmartCommit);
    const commitPrimary = smart.enabled ? { action: "commit", label: "✓ Commit" } : { action: "commit", label: "✓ Commit", disabled: true, tip: smart.tip };
    const unpushed = Boolean(status && (status.ahead || (!status.upstream && !status.noCommits)));
    const primary = files.length ? commitPrimary : unpushed ? { action: status?.upstream ? "sync" : "push", label: status?.upstream ? `Sync Changes ↑${status.ahead}` : "Publish Branch" } : null;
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
      branchName: current.branchName, view: current.view, splitRatio: current.splitRatio,
      confirm: current.pending ? { text: current.pending.text, ok: { action: "confirmPending", label: current.pending.label }, cancel: { action: "cancelCommit", label: "Cancel" } } : current.confirmCommit ? { text: "No changes are staged. Stage all changes and commit?", ok: { action: "confirmStageAllCommit", label: "Stage All and Commit" }, cancel: { action: "cancelCommit", label: "Cancel" } } : null,
      groups: [
        { id: "index", label: "Staged Changes", actions: [{ id: "unstageAll", title: "Unstage All Changes", icon: "−" }], files: fileRows(true) },
        { id: "workingTree", label: "Changes", actions: [{ id: "discardAll", title: "Discard All Changes", icon: "↶" }, { id: "stageAll", title: "Stage All Changes", icon: "+" }], files: fileRows(false) },
        { id: "stashes", label: "Stashes", actions: [], files: stashRows },
      ],
      diff: current.diff && { ...current.diff, layout: current.layout, splitRatio: current.splitRatio, hunkActions: hunkActionsOf(current.diff) },
    };
  }

  return { state, actions, rows, refresh, subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); } };
}
