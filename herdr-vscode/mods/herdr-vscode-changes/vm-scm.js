// Source Control's logic without UI: git status and section loaders, file groups, trees, index
// arguments and confirm texts. The desktop renderer (mods/herdr-vscode-changes/panel.js, sections.js)
// and a web renderer share it. createVm(host) runs git through a Host (shared/host.js).
import { READ, parseStatus, parseNumstat } from "./git-core.js";

export const STAGE = "stage";
export const UNSTAGE = "unstage";
export const MERGE = "merge";
export const INDEX_BATCH = 200;
export const STATUS_ARGS = ["status", "--porcelain=v1", "-z", "-b", "--no-renames", "--untracked-files=all"];
export const NUMSTAT_ARGS = ["--numstat", "-z", "--no-renames", "--no-ext-diff", "--no-textconv"];
// Prints the git operation in progress (merge, rebase, cherry-pick, revert), or nothing. `git am` counts as none.
export const OPERATION_SCRIPT = [
  'g=$(git rev-parse --git-dir 2>/dev/null) || exit 0',
  '[ -e "$g/MERGE_HEAD" ] && { printf merge; exit 0; }',
  '[ -d "$g/rebase-merge" ] && { printf rebase; exit 0; }',
  '[ -d "$g/rebase-apply" ] && [ ! -e "$g/rebase-apply/applying" ] && { printf rebase; exit 0; }',
  '[ -e "$g/CHERRY_PICK_HEAD" ] && { printf cherry-pick; exit 0; }',
  '[ -e "$g/REVERT_HEAD" ] && printf revert',
  'exit 0',
].join("\n");
const NO_EDITOR = ["-c", "core.editor=true"];
/** @type {Record<string, {label: string, abort: string[], resume?: string[]}>} */
export const OPERATIONS = {
  merge: { label: "Merge", abort: ["merge", "--abort"] },
  rebase: { label: "Rebase", abort: ["rebase", "--abort"], resume: [...NO_EDITOR, "rebase", "--continue"] },
  "cherry-pick": { label: "Cherry-Pick", abort: ["cherry-pick", "--abort"], resume: [...NO_EDITOR, "cherry-pick", "--continue"] },
  revert: { label: "Revert", abort: ["revert", "--abort"], resume: [...NO_EDITOR, "revert", "--continue"] },
};
const TAG_LIMIT = 60;
const BRANCH_FORMAT = "--format=%(refname:short)%00%(upstream:short)%00%(upstream:track,nobracket)%00%(committerdate:unix)%00%(HEAD)%00%(subject)";
const REF_FORMAT = "%(refname:short)%00%(committerdate:unix)%00%(subject)";
const TAG_FORMAT = "--format=%(refname:short)%00%(creatordate:unix)%00%(subject)";
const REF_RANK = { head: 0, branch: 1, tag: 2, remote: 3 };

/** @typedef {{path: string, conflict?: boolean, conflictKind?: string, x?: string, y?: string, untracked?: boolean, staged?: boolean, unstaged?: boolean}} FileEntry */
/** @typedef {{name: string, upstream?: string, at: number, current?: boolean, subject?: string, gone?: boolean, ahead?: number, behind?: number}} Branch */
/** @typedef {{name: string, at: number, subject: string}} RefInfo */
/** @typedef {{ref: string, subject: string, at: number}} Stash */
/** @typedef {(args: string[]) => Promise<{code: number, stdout: string, stderr: string}>} RunGit */

/** @param {number} count @param {string} word */
export const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** @param {FileEntry} file */
export function stagedLetter(file) {
  if (file.x === "A" || file.x === "D") {
    return file.x;
  }
  return "M";
}

/** @param {FileEntry} file */
export function unstagedLetter(file) {
  if (file.untracked) {
    return "U";
  }
  if (file.conflict) {
    return "!";
  }
  return file.y === "D" ? "D" : "M";
}

/** @param {number} behind @param {number} ahead @param {boolean} afterCommit */
export function syncDetail(behind, ahead, afterCommit) {
  const pulls = behind ? `Pulls ${plural(behind, "commit")}${ahead ? ", replaying your unpushed commits on top" : ""}` : "Pulls anything new";
  const pushes = ahead ? `, then pushes ${afterCommit ? "your commits" : plural(ahead, "commit")}. Other people will see them.` : ".";
  return `${pulls}${pushes}`;
}

/** @param {string[]} restore @param {string[]} trash @param {string | null} single */
export function discardDetail(restore, trash, single) {
  const restoreText = single ? "It goes" : `${plural(restore.length, "edited file")} go`;
  const trashText = single ? "This new file goes" : `${plural(trash.length, "new file")} go`;
  return [
    restore.length ? `${restoreText} back to the last staged or committed version.` : "",
    trash.length ? `${trashText} to the Trash.` : "",
    "Staged changes stay.",
  ].filter(Boolean).join(" ");
}

// The steps of a discard: restore edited files with git, move new files to the Trash.
/** @param {string[]} restore @param {string[]} trash */
export function discardSteps(restore, trash) {
  const steps = [];
  if (restore.length) {
    steps.push({ cmd: "git", args: ["--literal-pathspecs", "restore", "--worktree", "--", ...restore] });
  }
  if (trash.length) {
    steps.push({ cmd: "trash", args: trash });
  }
  return steps;
}

// Files by folder: { dirs: Map<name, node>, files }.
/** @template {{path: string}} T @param {T[]} files @returns {{dirs: Map<string, any>, files: T[]}} */
export function buildTree(files) {
  const root = { dirs: new Map(), files: /** @type {T[]} */ ([]) };
  for (const file of files) {
    const parts = file.path.split("/");
    parts.pop();
    let node = root;
    for (const part of parts) {
      if (!node.dirs.has(part)) {
        node.dirs.set(part, { dirs: new Map(), files: [] });
      }
      node = node.dirs.get(part);
    }
    node.files.push(file);
  }
  return root;
}

/** @param {any} node @returns {any[]} */
export function filesUnder(node) {
  return [...node.files, ...[...node.dirs.values()].flatMap(filesUnder)];
}

// Folds a chain of single-child folders into one label.
/** @param {string} name @param {any} node */
export function foldSingleChildren(name, node) {
  let label = name;
  let current = node;
  while (current.files.length === 0 && current.dirs.size === 1) {
    const [[childName, child]] = [...current.dirs];
    label += `/${childName}`;
    current = child;
  }
  return { label, node: current };
}

/** @param {FileEntry[]} files */
export function groupsOf(files) {
  return {
    conflicts: files.filter((file) => file.conflict),
    staged: files.filter((file) => file.staged),
    unstaged: files.filter((file) => file.unstaged && !file.conflict),
  };
}

// git arguments that stage or unstage paths (an unborn branch unstages with rm --cached).
/** @param {string} action @param {string[]} paths @param {string | null} head */
export function indexArgs(action, paths, head) {
  if (action === STAGE) {
    return ["--literal-pathspecs", "add", "--", ...paths];
  }
  if (head) {
    return ["--literal-pathspecs", "reset", "-q", "HEAD", "--", ...paths];
  }
  return ["--literal-pathspecs", "rm", "--cached", "-r", "-q", "--", ...paths];
}

/** @param {{stash?: boolean, staged?: boolean, untracked?: boolean, value?: string}} command */
export function stashArgs(command) {
  const args = ["stash", "push"];
  if (command.staged) {
    args.push("--staged");
  } else if (command.untracked) {
    args.push("--include-untracked");
  }
  if (command.value) {
    args.push("-m", command.value);
  }
  return args;
}

// The status reads of one refresh, parsed into panel state.
/** @param {{status: any, staged: any, unstaged: any, head: any, operation: any}} results */
export function statusState({ status, staged, unstaged, head, operation }) {
  const parsed = parseStatus(status.stdout);
  const op = operation?.stdout?.trim() ?? "";
  return {
    branch: parsed.detached ? null : parsed.branch,
    detached: parsed.detached,
    upstream: parsed.upstream,
    ahead: parsed.ahead,
    behind: parsed.behind,
    files: parsed.files,
    stats: [parseNumstat(staged.stdout), parseNumstat(unstaged.stdout)],
    head: head.code === 0 ? head.stdout.trim() : null,
    operation: Object.hasOwn(OPERATIONS, op) ? op : null,
    signature: `${parsed.upstream}|${parsed.ahead}|${parsed.behind}|${status.stdout}`,
  };
}

/** @param {string} out @returns {string[][]} */
export const nulRecords = (out) => out.split("\n").filter(Boolean).map((line) => line.split("\0"));

/** @param {string} name */
export const withoutRemote = (name) => name.slice(name.indexOf("/") + 1);

// HEAD's branch first, then local branches, tags, remotes. A remote branch named like a local
// one at the same commit folds into it (marked `synced`).
/** @param {any[]} labels */
export function tidyRefs(labels) {
  const locals = new Set(labels.filter((ref) => ref.kind === "head" || ref.kind === "branch").map((ref) => ref.name));
  const out = [];
  for (const ref of labels) {
    if (ref.name === "HEAD") {
      continue;
    }
    const localName = withoutRemote(ref.name);
    if (ref.kind !== "remote" || !locals.has(localName)) {
      out.push(ref);
      continue;
    }
    const local = out.find((candidate) => candidate.name === localName) ?? labels.find((candidate) => candidate.name === localName);
    local.synced = true;
  }
  // oxlint-disable-next-line unicorn/no-array-sort -- sorts the local copy; the shared typecheck targets ES2022
  return out.sort((a, b) => /** @type {Record<string, number>} */ (REF_RANK)[a.kind] - /** @type {Record<string, number>} */ (REF_RANK)[b.kind]);
}

/** @param {string} track @param {string} word */
export function trackCount(track, word) {
  return Number(new RegExp(`${word} (\\d+)`).exec(track)?.[1] ?? 0);
}

/** @param {RunGit} runGit @returns {Promise<Branch[]>} */
export async function loadBranches(runGit) {
  const result = await runGit(["for-each-ref", "refs/heads", "--sort=-committerdate", BRANCH_FORMAT]);
  return nulRecords(result.stdout).map(([name, upstream, track, at, head, subject]) => ({
    name, upstream, at: Number(at), current: head === "*", subject, gone: track === "gone",
    ahead: trackCount(track, "ahead"), behind: trackCount(track, "behind"),
  }));
}

/** @param {RunGit} runGit @returns {Promise<RefInfo[]>} */
export async function loadRemotes(runGit) {
  const result = await runGit(["for-each-ref", "refs/remotes", "--sort=-committerdate", `--format=${REF_FORMAT}`]);
  return nulRecords(result.stdout).map(([name, at, subject]) => ({ name, at: Number(at), subject }))
    .filter((branch) => !branch.name.endsWith("/HEAD") && branch.name.includes("/"));
}

/** @param {RunGit} runGit @returns {Promise<Stash[]>} */
export async function loadStashes(runGit) {
  const result = await runGit(["stash", "list", "--format=%gd%x00%s%x00%ct"]);
  return nulRecords(result.stdout).map(([ref, subject, at]) => ({ ref, subject, at: Number(at) }));
}

/** @param {RunGit} runGit @returns {Promise<RefInfo[]>} */
export async function loadTags(runGit) {
  const result = await runGit(["for-each-ref", "refs/tags", "--sort=-creatordate", `--count=${TAG_LIMIT}`, TAG_FORMAT]);
  return nulRecords(result.stdout).map(([name, at, subject]) => ({ name, at: Number(at), subject }));
}

/** @param {Branch} branch */
export function branchSub(branch) {
  if (branch.gone) {
    return "upstream gone";
  }
  const bits = [branch.behind ? `↓${branch.behind}` : "", branch.ahead ? `↑${branch.ahead}` : ""].filter(Boolean).join(" ");
  return `${bits}${bits ? " " : ""}${branch.upstream ? `→ ${branch.upstream}` : "local only"}`;
}

/** @param {string} id @param {any} data */
export function sectionCount(id, data) {
  if (id === "commits") {
    return data?.commits?.length;
  }
  if (Array.isArray(data)) {
    return data.length;
  }
  return id === "compare" && data?.commits ? data.commits.length : null;
}

/** @template {{name: string}} T @param {T[]} branches @returns {Map<string, T[]>} */
export function groupByRemote(branches) {
  const byRemote = new Map();
  for (const branch of branches) {
    const remote = branch.name.split("/")[0];
    if (!byRemote.has(remote)) {
      byRemote.set(remote, []);
    }
    byRemote.get(remote).push(branch);
  }
  return byRemote;
}

// Resolves an SSH alias (Host work-github in ~/.ssh/config) to the host it connects to.
/** @param {(command: string, args: string[]) => Promise<{stdout: string}>} exec @param {string} alias @returns {Promise<string|null>} */
export async function realHost(exec, alias) {
  const result = await exec("ssh", ["-G", alias]).catch(/** @returns {null} */ () => null);
  return /^hostname\s+(\S+)/m.exec(result?.stdout ?? "")?.[1] ?? null;
}

/**
 * A Source Control view model over a Host: the repo's status, the file groups, stage and unstage.
 * @param {import("./host.js").Host} host
 */
export function createVm(host) {
  /** @type {Set<() => void>} */
  const listeners = new Set();
  const state = {
    /** @type {string | null} */ root: null,
    /** @type {string | null} */ on: null,
    /** @type {FileEntry[]} */ files: [],
    /** @type {Record<string, any>[]} */ stats: [{}, {}],
    /** @type {string | null} */ branch: null,
    /** @type {string | null} */ upstream: null,
    /** @type {string | null} */ head: null,
    /** @type {string | null} */ operation: null,
    ahead: 0,
    behind: 0,
    view: /** @type {"flat" | "tree"} */ ("flat"),
    busy: false,
    /** @type {string | null} */ note: null,
    /** @type {string | null} */ error: null,
  };
  const emit = () => {
    for (const listener of listeners) {
      listener();
    }
  };
  /** @param {string[]} args @param {number} [timeout] */
  const git = (args, timeout) => host.exec("git", [...READ, ...args], { cwd: state.root ?? undefined, on: state.on, ...(timeout ? { timeout } : {}) });

  /** @param {string} action @param {FileEntry[]} files @param {{conflicts?: boolean}} [options] */
  async function runIndex(action, files, { conflicts = false } = {}) {
    const paths = files.filter((file) => conflicts || !file.conflict).map((file) => file.path);
    for (let i = 0; i < paths.length; i += INDEX_BATCH) {
      const result = await git(indexArgs(action, paths.slice(i, i + INDEX_BATCH), state.head));
      if (result.code !== 0) {
        throw new Error((result.stderr || result.stdout).trim());
      }
    }
    return paths.length;
  }

  const actions = {
    /** @param {string} root @param {string | null} [on] */
    async refresh(root, on = null) {
      state.root = root;
      state.on = on;
      const [status, staged, unstaged, head, operation] = await Promise.all([
        git(STATUS_ARGS),
        git(["diff", "--cached", ...NUMSTAT_ARGS]),
        git(["diff", ...NUMSTAT_ARGS]),
        git(["rev-parse", "--verify", "-q", "HEAD"]),
        host.exec("sh", ["-c", OPERATION_SCRIPT, "herdr-vscode-operation"], { cwd: root, on }).catch(/** @returns {null} */ () => null),
      ]);
      if (status.code !== 0) {
        state.error = status.stderr.trim() || "git status failed";
      } else {
        const { signature: _signature, ...next } = statusState({ status, staged, unstaged, head, operation });
        Object.assign(state, next, { error: null });
      }
      emit();
    },
    /** @param {string} action @param {FileEntry[]} files */
    async index(action, files) {
      if (!state.root || state.busy || !files.some((file) => !file.conflict)) {
        return;
      }
      state.busy = true;
      state.note = null;
      emit();
      try {
        await runIndex(action, files);
      } catch (error) {
        state.note = `${action === STAGE ? "Stage" : "Unstage"} failed: ${/** @type {Error} */ (error).message}`;
      } finally {
        state.busy = false;
      }
      await actions.refresh(state.root, state.on);
    },
    stageAll: () => actions.index(STAGE, groupsOf(state.files).unstaged),
    unstageAll: () => actions.index(UNSTAGE, groupsOf(state.files).staged),
    /** @param {"flat" | "tree"} view */
    setView(view) {
      state.view = view;
      host.settings.set("scm", "view", view);
      emit();
    },
    runIndex,
  };

  // The display rows of the three groups: group heads, then file rows (flat) or folder and file rows (tree).
  /** @param {typeof state} current @param {{closed?: Set<string>}} [options] */
  function rows(current, { closed = new Set() } = {}) {
    const groups = groupsOf(current.files);
    /** @type {any[]} */
    const out = [];
    for (const [id, label, scope, files] of /** @type {[string, string, string, FileEntry[]][]} */ ([
      ["conflicts", "Merge Changes", "conflict", groups.conflicts], ["staged", "Staged Changes", "staged", groups.staged], ["unstaged", "Changes", "unstaged", groups.unstaged],
    ])) {
      if (!files.length) {
        continue;
      }
      out.push({ type: "group", id, label, count: files.length, open: !closed.has(id) });
      if (closed.has(id)) {
        continue;
      }
      for (const file of files) {
        const letter = file.conflict ? "C" : scope === "staged" ? stagedLetter(file) : unstagedLetter(file);
        out.push({ type: "file", id: `${scope}:${file.path}`, path: file.path, scope, letter, deleted: letter === "D" });
      }
    }
    return out;
  }

  return {
    state,
    actions,
    rows,
    /** @param {() => void} listener */
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
