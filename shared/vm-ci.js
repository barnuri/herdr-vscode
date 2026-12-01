import { branchOf, byStage, duration, ghJob, ghRun, glJob, glRun, isDone, since } from "./ci-core.js";
import { parseRemote, providerOf } from "./git-core.js";

const FILTERS = [["all", "All"], ["running", "Running"], ["failure", "Failed"], ["success", "Passed"]];
const CLI_TIMEOUT_MS = 30000;

export function matchesCiFilter(run, filter) {
  if (filter === "all") return true;
  if (filter === "failure") return ["failure", "warning"].includes(run.kind);
  return run.kind === filter;
}

export function elapsedCiSeconds(run, now = Date.now()) {
  if (!run.started) return null;
  return ((run.finished ? Date.parse(run.finished) : now) - Date.parse(run.started)) / 1000;
}

export { byStage as groupCiJobs };

function jsonArgs(provider, host, endpoint) {
  if (provider === "github") {
    return ["api", ...(host === "github.com" ? [] : ["--hostname", host]), `repos/${endpoint}`];
  }
  return ["api", ...(host === "gitlab.com" ? [] : ["--hostname", host]), endpoint];
}

async function cliJson(host, command, args, cwd) {
  const result = await host.exec(command, args, { cwd, timeout: CLI_TIMEOUT_MS });
  if (result.code !== 0) {
    throw new Error((result.stderr || result.stdout || `${command} failed`).trim());
  }
  return JSON.parse(result.stdout || "null");
}

/** @param {import("./host.js").Host} host @param {{ repo: string }} options */
export function createVm(host, { repo }) {
  const listeners = new Set();
  const state = {
    repo, provider: /** @type {any} */ (null), runs: /** @type {any[] | null} */ (null), detail: /** @type {any} */ (null),
    filter: String(host.settings.get("ci", "filter", "all")), mine: Boolean(host.settings.get("ci", "mine", true)),
    branch: /** @type {string | null} */ (null), error: /** @type {string | null} */ (null), busy: false,
  };
  const emit = () => listeners.forEach((listener) => listener());

  async function git(args) {
    const result = await host.exec("git", args, { cwd: repo });
    if (result.code !== 0) {
      throw new Error((result.stderr || result.stdout || `git ${args[0]} failed`).trim());
    }
    return result.stdout.trim();
  }

  async function resolveProvider() {
    const remote = parseRemote(await git(["remote", "get-url", "origin"]));
    if (!remote) {
      throw new Error("Can't read the origin URL.");
    }
    let providerHost = remote.host;
    let provider = providerOf(providerHost);
    if (!provider) {
      const ssh = await host.exec("ssh", ["-G", remote.host]);
      providerHost = /^hostname\s+(\S+)/mu.exec(ssh.stdout)?.[1] ?? remote.host;
      provider = providerOf(providerHost);
    }
    if (!provider) {
      throw new Error(`${remote.host} is neither GitLab nor GitHub.`);
    }
    const command = provider === "github" ? "gh" : "glab";
    const endpoint = provider === "github" ? `${remote.path}` : `projects/${encodeURIComponent(remote.path)}`;
    const info = await cliJson(host, command, jsonArgs(provider, providerHost, endpoint), repo);
    return provider === "github"
      ? { provider, host: providerHost, command, path: info.full_name, web: info.html_url, name: "GitHub", id: null }
      : { provider, host: providerHost, command, path: info.path_with_namespace, web: info.web_url, name: "GitLab", id: info.id };
  }

  async function providerRuns() {
    const project = state.provider;
    const query = new URLSearchParams({ per_page: "30", ...(state.mine && state.branch ? (project.provider === "github" ? { branch: state.branch } : { ref: state.branch }) : {}) });
    const endpoint = project.provider === "github"
      ? `${project.path}/actions/runs?${query}`
      : `projects/${project.id}/pipelines?${query}`;
    const response = await cliJson(host, project.command, jsonArgs(project.provider, project.host, endpoint), repo);
    return project.provider === "github" ? (response.workflow_runs ?? []).map(ghRun) : response.map(glRun);
  }

  const actions = {
    async refresh() {
      state.busy = true;
      state.error = null;
      emit();
      try {
        const branchResult = await host.exec("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: repo });
        if (branchResult.code !== 0) {
          throw new Error((branchResult.stderr || branchResult.stdout || "git rev-parse failed").trim());
        }
        state.branch = branchOf(branchResult.stdout);
        state.provider ??= await resolveProvider();
        state.runs = state.mine && !state.branch ? [] : await providerRuns();
      } catch (error) {
        state.error = error instanceof Error ? error.message : String(error);
      } finally {
        state.busy = false;
        emit();
      }
    },
    setFilter(filter) { state.filter = filter; void host.settings.set("ci", "filter", filter); emit(); },
    async toggleMine() { state.mine = !state.mine; await host.settings.set("ci", "mine", state.mine); await actions.refresh(); },
    async select(id) {
      const run = state.runs?.find((candidate) => String(candidate.id) === String(id));
      if (!run) {
        return;
      }
      state.detail = { run, jobs: null, artifacts: [], error: null, loading: true };
      emit();
      try {
        const project = state.provider;
        const endpoint = project.provider === "github" ? `${project.path}/actions/runs/${id}/jobs?per_page=100` : `projects/${project.id}/pipelines/${id}/jobs?per_page=100`;
        const response = await cliJson(host, project.command, jsonArgs(project.provider, project.host, endpoint), repo);
        const jobs = project.provider === "github" ? (response.jobs ?? []).map(ghJob) : response.map(glJob).reverse();
        state.detail = { run, jobs: byStage(jobs), artifacts: [], error: null, loading: false };
      } catch (error) {
        state.detail = { run, jobs: [], artifacts: [], error: error instanceof Error ? error.message : String(error), loading: false };
      }
      emit();
    },
    back() { state.detail = null; emit(); },
    openUrl(url) { return host.openUrl(url); },
  };

  function rows(current) {
    const runs = current.runs ?? [];
    return {
      repo: current.repo.split("/").pop(), provider: current.provider, branch: current.branch, mine: current.mine, filter: current.filter,
      busy: current.busy, error: current.error,
      filters: FILTERS.map(([id, label]) => ({ id, label, count: runs.filter((run) => matchesCiFilter(run, id)).length })),
      runs: runs.filter((run) => matchesCiFilter(run, current.filter)).map((run) => ({
        ...run, elapsed: run.started ? duration((Date.parse(run.finished ?? new Date().toISOString()) - Date.parse(run.started)) / 1000) : "", age: since(run.created),
      })),
      detail: current.detail && { ...current.detail, elapsed: current.detail.run.started ? duration((Date.now() - Date.parse(current.detail.run.started)) / 1000) : "", done: isDone(current.detail.run.kind) },
    };
  }

  return { state, actions, rows, refresh: actions.refresh, subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); } };
}
