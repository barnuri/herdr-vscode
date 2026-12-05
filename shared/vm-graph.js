import { filterGraphCommits } from "./gitops-c3-core.js";
import { GRAPH_FORMAT, layoutGraph, parseGraphLog, refLabels } from "./graph-core.js";
import { parseNameStatus, timeAgo } from "./git-core.js";
import { integrateArgs } from "./gitops-core.js";
import { worktreePathFor } from "./gitops-graph-core.js";
import { badBranchName } from "./scm-core.js";

const COUNT = 600;

export function graphSnapshot(commits) {
  const layout = layoutGraph(commits);
  return { commits, rows: layout.rows, width: layout.width };
}

export function graphSelection(commit, files, body) {
  const [message, author, date] = body.split("\0");
  return { commit, files: parseNameStatus(files), body: { message: (message ?? "").trim(), author: author ?? "", date: (date ?? "").trim() }, loading: false };
}

// The tools the detail panel offers for the selected commit. `needsName` tools read the name box.
export const GRAPH_TOOLS = [
  { id: "checkout", title: "Check out this commit (detached HEAD)", icon: "Checkout" },
  { id: "branchHere", title: "Create a branch at this commit and switch to it", icon: "Branch here", needsName: true },
  { id: "tagHere", title: "Create a tag at this commit", icon: "Tag here", needsName: true },
  { id: "cherryPick", title: "Apply this commit's change on top of HEAD", icon: "Cherry-pick", confirm: true },
  { id: "revert", title: "Add a commit that undoes this commit", icon: "Revert", confirm: true },
  { id: "mergeHere", title: "Merge this commit into the current branch", icon: "Merge", confirm: true },
  { id: "rebaseOnto", title: "Rebase the current branch onto this commit", icon: "Rebase onto", confirm: true },
  { id: "worktreeHere", title: "Check this commit out in a new worktree next to the repo", icon: "Worktree" },
  { id: "markCompare", title: "Compare another commit with this one", icon: "Compare…" },
];

// The git arguments of a graph tool for one commit, or null for an unknown tool. A bad name throws.
/** @param {string} tool @param {string} hash @param {{ name?: string, repo?: string }} [options] @returns {string[] | null} */
export function graphToolArgs(tool, hash, { name = "", repo = "" } = {}) {
  const named = () => {
    const problem = badBranchName(name);
    if (problem) {
      throw new Error(`${problem}: type the name in the box first.`);
    }
    return name.trim();
  };
  switch (tool) {
    case "checkout": return ["switch", "--detach", hash];
    case "branchHere": return ["switch", "-c", named(), hash];
    case "tagHere": return ["tag", named(), hash];
    case "cherryPick": return ["cherry-pick", hash];
    case "revert": return ["revert", "--no-edit", hash];
    case "mergeHere": return integrateArgs("merge", hash);
    case "rebaseOnto": return integrateArgs("rebase", hash);
    case "worktreeHere": return ["worktree", "add", "--detach", worktreePathFor(repo, hash), hash];
    default: return null;
  }
}

const WORKSPACE_KEY = "herdr-vscode.workspace";

// The local folders open in the workbench, each marked active when it is the shown repository.
// A folder is the shown repository when it is the repo, inside it or holds it. `picked` is the folder chosen
// in the picker: it wins, so two folders of one repository do not both look active.
/** @param {Array<{ name?: string, path: string, on?: string | null }> | null | undefined} roots @param {string} repo @param {string | null} [picked] */
export function graphRoots(roots, repo, picked = null) {
  const local = (roots ?? []).filter((root) => root?.path && !root.on);
  const inRepo = (root) => repo && (root.path === repo || root.path.startsWith(`${repo}/`) || repo.startsWith(`${root.path}/`));
  const chosen = picked && local.some((root) => root.path === picked) ? picked : null;
  let marked = false;
  return local.map((root) => {
    const active = !marked && (chosen ? root.path === chosen : Boolean(inRepo(root)));
    marked ||= active;
    return { name: root.name || root.path.split("/").pop() || root.path, path: root.path, active };
  });
}

/** @param {import("./host.js").Host} host @param {{ repo: string }} options */
export function createVm(host, { repo }) {
  const listeners = new Set();
  const state = {
    repo, picked: /** @type {string | null} */ (null), query: "", all: Boolean(host.settings.get("graph", "allBranches", true)), busy: false,
    error: /** @type {string | null} */ (null), commits: [], rows: [], width: 0,
    selected: /** @type {any} */ (null),
    toolName: "", compareBase: /** @type {any} */ (null), compare: /** @type {any} */ (null),
    pending: /** @type {{ tool: string, hash: string, text: string } | null} */ (null),
  };
  const emit = () => listeners.forEach((listener) => listener());

  async function git(args) {
    const result = await host.exec("git", args, { cwd: repo });
    if (result.code !== 0) {
      throw new Error((result.stderr || result.stdout || `git ${args[0]} failed`).trim());
    }
    return result.stdout;
  }

  const actions = {
    async refresh() {
      state.busy = true;
      state.error = null;
      emit();
      try {
        Object.assign(state, graphSnapshot(parseGraphLog(await git(["log", ...(state.all ? ["--all"] : []), "--date-order", "-n", String(COUNT), GRAPH_FORMAT]))));
      } catch (error) {
        state.error = error instanceof Error ? error.message : String(error);
      } finally {
        state.busy = false;
        emit();
      }
    },
    setQuery(query) { state.query = query; emit(); },
    async toggleAll() { state.all = !state.all; await host.settings.set("graph", "allBranches", state.all); await actions.refresh(); },
    async select(hash) {
      const commit = state.commits.find((candidate) => candidate.hash === hash);
      if (!commit) {
        return;
      }
      state.selected = { commit, files: null, body: null, loading: true };
      emit();
      try {
        const [files, body] = await Promise.all([
          git(["show", "--format=", "--name-status", "-z", "--no-renames", "-m", "--first-parent", hash]),
          git(["show", "-s", "--format=%B%x00%an <%ae>%x00%ci", hash]),
        ]);
        if (state.selected?.commit.hash !== hash) {
          return;
        }
        state.selected = graphSelection(commit, files, body);
      } catch (error) {
        if (state.selected?.commit.hash === hash) {
          state.selected.error = error instanceof Error ? error.message : String(error);
          state.selected.loading = false;
        }
      }
      emit();
    },
    // Shows the history of another open folder: its repository top level, or the folder itself outside a repository.
    async setRoot(folder) {
      const top = await host.exec("git", ["rev-parse", "--show-toplevel"], { cwd: folder }).catch(() => null);
      repo = top?.code === 0 && top.stdout.trim() ? top.stdout.trim() : folder;
      Object.assign(state, { repo, picked: folder, selected: null, compare: null, compareBase: null, pending: null, commits: [], rows: [], width: 0 });
      await actions.refresh();
    },
    close: () => { state.selected = null; state.compare = null; emit(); },
    setToolName(text) { state.toolName = text; },
    // Runs a graph tool on the selected commit. Tools that rewrite history ask first.
    async tool(id) {
      const hash = state.selected?.commit.hash;
      const entry = GRAPH_TOOLS.find((candidate) => candidate.id === id);
      if (!hash || !entry) {
        return;
      }
      if (id === "markCompare") {
        state.compareBase = state.selected.commit;
        state.compare = null;
        emit();
        return;
      }
      if (entry.confirm) {
        state.pending = { tool: id, hash, text: `${entry.icon} ${hash.slice(0, 8)}? ${entry.title}.` };
        emit();
        return;
      }
      await actions.runTool(id, hash);
    },
    async runTool(id, hash) {
      state.busy = true;
      state.error = null;
      emit();
      try {
        const args = graphToolArgs(id, hash, { name: state.toolName, repo });
        if (!args) {
          throw new Error(`Unknown graph tool ${id}.`);
        }
        await git(args);
        state.toolName = "";
      } catch (error) {
        state.error = error instanceof Error ? error.message : String(error);
      }
      state.busy = false;
      const failure = state.error;
      await actions.refresh();
      if (failure) {
        state.error = failure;
        emit();
      }
    },
    async confirmTool() {
      const pending = state.pending;
      state.pending = null;
      if (pending) {
        await actions.runTool(pending.tool, pending.hash);
      }
    },
    cancelTool() { state.pending = null; emit(); },
    // Files that differ between the marked commit and the selected one.
    async compareSelected() {
      const base = state.compareBase;
      const target = state.selected?.commit;
      if (!base || !target) {
        return;
      }
      try {
        const files = parseNameStatus(await git(["diff", "--name-status", "-z", "--no-renames", base.hash, target.hash]));
        state.compare = { base, target, files };
      } catch (error) {
        state.error = error instanceof Error ? error.message : String(error);
      }
      emit();
    },
    clearCompare() { state.compareBase = null; state.compare = null; emit(); },
    copyHash: () => state.selected && host.clipboard.write(state.selected.commit.hash),
    openFile: (filePath, hash, subject) => host.openFile(`${repo}/${filePath}`, null).then(() => host.shared.set("herdr-vscode.viewer", { path: filePath, root: repo, sha: hash, scope: "commit", subject })),
  };

  function rows(current) {
    const indexes = filterGraphCommits(current.commits, current.query);
    return {
      repo: current.repo ? current.repo.split("/").pop() : "No repository", roots: graphRoots(host.shared.get(WORKSPACE_KEY)?.roots, current.repo, current.picked), all: current.all, query: current.query, busy: current.busy, error: current.error,
      commits: indexes.map((index) => {
        const commit = current.commits[index];
        return { ...commit, short: commit.hash.slice(0, 8), age: timeAgo(commit.at * 1000), labels: refLabels(commit.refs), lane: current.rows[index] };
      }),
      selected: current.selected && { ...current.selected, files: current.selected.files ?? [] },
      tools: GRAPH_TOOLS, toolName: current.toolName, pending: current.pending,
      compareBase: current.compareBase && { hash: current.compareBase.hash, short: current.compareBase.hash.slice(0, 8), subject: current.compareBase.subject },
      canCompare: Boolean(current.compareBase && current.selected && current.compareBase.hash !== current.selected.commit.hash),
      compare: current.compare,
    };
  }

  return { state, actions, rows, refresh: actions.refresh, subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); } };
}
