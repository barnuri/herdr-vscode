import { filterGraphCommits } from "./gitops-c3-core.js";
import { GRAPH_FORMAT, layoutGraph, parseGraphLog, refLabels } from "./graph-core.js";
import { parseNameStatus, timeAgo } from "./git-core.js";

const COUNT = 600;

export function graphSnapshot(commits) {
  const layout = layoutGraph(commits);
  return { commits, rows: layout.rows, width: layout.width };
}

export function graphSelection(commit, files, body) {
  const [message, author, date] = body.split("\0");
  return { commit, files: parseNameStatus(files), body: { message: (message ?? "").trim(), author: author ?? "", date: (date ?? "").trim() }, loading: false };
}

/** @param {import("./host.js").Host} host @param {{ repo: string }} options */
export function createVm(host, { repo }) {
  const listeners = new Set();
  const state = {
    repo, query: "", all: Boolean(host.settings.get("graph", "allBranches", true)), busy: false,
    error: /** @type {string | null} */ (null), commits: [], rows: [], width: 0,
    selected: /** @type {any} */ (null),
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
    close: () => { state.selected = null; emit(); },
    copyHash: () => state.selected && host.clipboard.write(state.selected.commit.hash),
    openFile: (filePath, hash, subject) => host.openFile(`${repo}/${filePath}`, null).then(() => host.shared.set("herdr-vscode.viewer", { path: filePath, root: repo, sha: hash, scope: "commit", subject })),
  };

  function rows(current) {
    const indexes = filterGraphCommits(current.commits, current.query);
    return {
      repo: current.repo ? current.repo.split("/").pop() : "No repository", all: current.all, query: current.query, busy: current.busy, error: current.error,
      commits: indexes.map((index) => {
        const commit = current.commits[index];
        return { ...commit, short: commit.hash.slice(0, 8), age: timeAgo(commit.at * 1000), labels: refLabels(commit.refs), lane: current.rows[index] };
      }),
      selected: current.selected && { ...current.selected, files: current.selected.files ?? [] },
    };
  }

  return { state, actions, rows, refresh: actions.refresh, subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); } };
}
