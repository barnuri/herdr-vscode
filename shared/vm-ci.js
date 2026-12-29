import { branchOf, byStage, duration, ghJob, ghRun, glJob, glRun, isDone, since } from "./ci-core.js";
import { parseRemote, providerOf } from "./git-core.js";

const FILTERS = [["all", "All"], ["running", "Running"], ["failure", "Failed"], ["success", "Passed"]];
const CLI_TIMEOUT_MS = 30000;

/**
 * @typedef {{ type: string, host: string, repo: string, cli: string, user?: any }} CiProvider
 * @typedef {{ provider: CiProvider | null, runs: any[], onlyMe: boolean, mine: boolean, filter: string, selected: any, detail: any, detailRuns: any[], detailJobs: any[], detailArtifacts: any[], loading: boolean, detailLoading: boolean, writing: string, dispatch: any, dispatchRef: string, dispatchInputs: Record<string, any>, dispatchBusy: boolean, error: string }} CiState
 * @typedef {{ refresh: () => Promise<void>, setFilter: (value: string) => void, toggleOnlyMe: () => Promise<void>, toggleMine: () => void, select: (run: any) => Promise<void>, back: () => void, write: (action: string, id?: any) => Promise<void>, retry: (run?: any) => Promise<void>, cancel: (run?: any) => Promise<void>, openDispatch: () => Promise<void>, closeDispatch: () => void, setDispatchRef: (value: string) => void, dispatchRun: (inputs?: Record<string, any>) => Promise<void>, openUrl: (url?: string) => void }} CiActions
 * @typedef {{ state: CiState, actions: CiActions, rows: () => any[], refresh: () => Promise<void>, subscribe: (listener: () => void) => () => void }} CiVm
 * @typedef {{ repo: () => string, getPat: (host: string) => Promise<string>, onError?: (message: string) => void, onInfo?: (message: string) => void }} CiVmOptions
 */

/** @param {any} run @param {string} filter @returns {boolean} */
export function matchesCiFilter(run, filter) {
  if (filter === "all") return true;
  if (filter === "failure") return ["failure", "warning"].includes(run.kind);
  return run.kind === filter;
}

/** @param {any} run @param {number} [now] @returns {number | null} */
export function elapsedCiSeconds(run, now = Date.now()) {
  if (!run.started) return null;
  return ((run.finished ? Date.parse(run.finished) : now) - Date.parse(run.started)) / 1000;
}

export { byStage as groupCiJobs };

/** @param {string} provider @param {string} host @param {string} endpoint @returns {string[]} */
function jsonArgs(provider, host, endpoint) {
  if (provider === "github") {
    return ["api", ...(host === "github.com" ? [] : ["--hostname", host]), `repos/${endpoint}`];
  }
  return ["api", ...(host === "gitlab.com" ? [] : ["--hostname", host]), endpoint];
}

// `api user`: the signed-in account, for the "only me" filter.
/** @param {string} provider @param {string} host */
export function userArgs(provider, host) {
  return ["api", ...(host === (provider === "github" ? "github.com" : "gitlab.com") ? [] : ["--hostname", host]), "user"];
}

// `api` arguments for a write call: the method, and `key=value` fields sent as the request body.
/** @param {string[]} args @param {"POST" | "PUT"} method @param {Record<string, string>} [fields] */
export function withMethod(args, method, fields = {}) {
  return [...args, "-X", method, ...Object.entries(fields).flatMap(([key, value]) => ["-f", `${key}=${value}`])];
}

// The endpoint (relative to the repo or project) and body fields that retry, cancel or start a run.
/** @param {"retry" | "cancel" | "run"} action @param {any} project @param {{ id?: string | number, kind?: string }} [run] @param {string} [ref] */
export function ciWriteCall(action, project, run = {}, ref = "") {
  const github = project.provider === "github";
  if (action === "run") {
    if (!ref) {
      throw new Error("Type the branch or tag to run.");
    }
    return github ? null : { endpoint: `projects/${project.id}/pipeline`, fields: { ref } };
  }
  const failed = run.kind === "failure" || run.kind === "warning";
  if (github) {
    const tail = action === "cancel" ? "cancel" : failed ? "rerun-failed-jobs" : "rerun";
    return { endpoint: `${project.path}/actions/runs/${run.id}/${tail}`, fields: {} };
  }
  return { endpoint: `projects/${project.id}/pipelines/${run.id}/${action}`, fields: {} };
}

// What a run's artifacts section lists: GitHub's artifact objects, GitLab jobs that kept an archive.
/** @param {any} project @param {any} run @param {any[]} artifacts @param {any[]} jobs */
export function ciArtifacts(project, run, artifacts, jobs) {
  if (project.provider === "github") {
    return artifacts.map((artifact) => ({ id: artifact.id, name: artifact.name, size: artifact.size_in_bytes ?? 0, expired: Boolean(artifact.expired), url: `${run.url}#artifacts` }));
  }
  return jobs.filter((job) => job.artifacts).map((job) => ({ id: job.id, name: job.name, size: 0, expired: false, url: `${project.web}/-/jobs/${job.id}/artifacts/download` }));
}

/** @param {import("./host.js").Host} host @param {string} command @param {string[]} args @param {string} cwd @returns {Promise<any>} */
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
    onlyMe: Boolean(host.settings.get("ci", "onlyMe", false)), user: /** @type {string | null} */ (null),
    dispatch: /** @type {any} */ (null), notice: /** @type {string | null} */ (null),
    branch: /** @type {string | null} */ (null), error: /** @type {string | null} */ (null), busy: false,
  };
  const emit = () => listeners.forEach((listener) => listener());

  /** @param {string[]} args */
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
    if (state.onlyMe) {
      const me = await cliJson(host, project.command, userArgs(project.provider, project.host), repo);
      state.user = project.provider === "github" ? me.login : me.username;
    }
    const query = new URLSearchParams({
      per_page: "30",
      ...(state.mine && state.branch ? (project.provider === "github" ? { branch: state.branch } : { ref: state.branch }) : {}),
      ...(state.onlyMe && state.user ? (project.provider === "github" ? { actor: state.user } : { username: state.user }) : {}),
    });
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
    /** @param {string} filter */
    setFilter(filter) { state.filter = filter; void host.settings.set("ci", "filter", filter); emit(); },
    async toggleOnlyMe() { state.onlyMe = !state.onlyMe; await host.settings.set("ci", "onlyMe", state.onlyMe); await actions.refresh(); },
    async toggleMine() { state.mine = !state.mine; await host.settings.set("ci", "mine", state.mine); await actions.refresh(); },
    /** @param {string | number} id */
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
        const listed = project.provider === "github"
          ? (await cliJson(host, project.command, jsonArgs(project.provider, project.host, `${project.path}/actions/runs/${id}/artifacts`), repo).catch(/** @returns {null} */ () => null))?.artifacts ?? []
          : [];
        state.detail = { run, jobs: byStage(jobs), artifacts: ciArtifacts(project, run, listed, jobs), error: null, loading: false };
      } catch (error) {
        state.detail = { run, jobs: [], artifacts: [], error: error instanceof Error ? error.message : String(error), loading: false };
      }
      emit();
    },
    back() { state.detail = null; emit(); },
    // Runs one write call (retry, cancel, start), then reloads the list and the open run.
    /** @param {"retry" | "cancel" | "run"} action @param {any} run @param {string} [ref] */
    async write(action, run, ref = "") {
      state.busy = true;
      state.error = null;
      state.notice = null;
      emit();
      try {
        const call = ciWriteCall(action, state.provider, run, ref);
        if (call) {
          const project = state.provider;
          await cliJson(host, project.command, withMethod(jsonArgs(project.provider, project.host, call.endpoint), "POST", call.fields), repo);
        }
        state.notice = { retry: "Retry started.", cancel: "Cancel requested.", run: "Pipeline started." }[action];
      } catch (error) {
        state.error = error instanceof Error ? error.message : String(error);
      }
      const failure = state.error;
      const notice = state.notice;
      await actions.refresh();
      state.error = failure;
      state.notice = notice;
      if (state.detail) {
        const id = state.detail.run.id;
        state.detail = null;
        await actions.select(id);
      }
      emit();
    },
    retry: () => state.detail && actions.write("retry", state.detail.run),
    cancel: () => state.detail && actions.write("cancel", state.detail.run),
    // GitHub: lists the workflows to pick from. GitLab: starts a pipeline for the typed ref.
    async openDispatch() {
      state.dispatch = { ref: state.branch ?? "", workflows: [] };
      emit();
      if (state.provider?.provider === "github") {
        try {
          const project = state.provider;
          const response = await cliJson(host, project.command, jsonArgs(project.provider, project.host, `${project.path}/actions/workflows`), repo);
          state.dispatch.workflows = (response.workflows ?? []).filter(/** @param {any} workflow */ (workflow) => workflow.state === "active").map(/** @param {any} workflow */ (workflow) => ({ id: workflow.id, name: workflow.name }));
        } catch (error) {
          state.error = error instanceof Error ? error.message : String(error);
        }
      }
      emit();
    },
    closeDispatch() { state.dispatch = null; emit(); },
    /** @param {string} text */
    setDispatchRef(text) { if (state.dispatch) { state.dispatch.ref = text; } },
    /** @param {string | number} workflowId */
    async dispatchRun(workflowId) {
      const ref = state.dispatch?.ref.trim() ?? "";
      const project = state.provider;
      if (project?.provider === "gitlab" || !workflowId) {
        state.dispatch = null;
        return actions.write("run", {}, ref);
      }
      state.busy = true;
      state.error = null;
      emit();
      try {
        if (!ref) {
          throw new Error("Type the branch or tag to run.");
        }
        await cliJson(host, project.command, withMethod(jsonArgs(project.provider, project.host, `${project.path}/actions/workflows/${workflowId}/dispatches`), "POST", { ref }), repo);
        state.notice = "Workflow dispatched.";
        state.dispatch = null;
      } catch (error) {
        state.error = error instanceof Error ? error.message : String(error);
      }
      const failure = state.error;
      const notice = state.notice;
      await actions.refresh();
      state.error = failure;
      state.notice = notice;
      emit();
    },
    /** @param {string} url */
    openUrl(url) { return host.openUrl(url); },
  };

  /** @param {any} current */
  function rows(current) {
    const runs = current.runs ?? [];
    return {
      repo: current.repo.split("/").pop(), provider: current.provider, branch: current.branch, mine: current.mine, onlyMe: current.onlyMe, user: current.user, filter: current.filter,
      busy: current.busy, error: current.error, notice: current.notice, dispatch: current.dispatch,
      filters: FILTERS.map(([id, label]) => ({ id, label, count: runs.filter(/** @param {any} run */ (run) => matchesCiFilter(run, id)).length })),
      runs: runs.filter(/** @param {any} run */ (run) => matchesCiFilter(run, current.filter)).map(/** @param {any} run */ (run) => ({
        ...run, elapsed: run.started ? duration((Date.parse(run.finished ?? new Date().toISOString()) - Date.parse(run.started)) / 1000) : "", age: since(run.created),
      })),
      detail: current.detail && { ...current.detail, elapsed: current.detail.run.started ? duration((Date.now() - Date.parse(current.detail.run.started)) / 1000) : "", done: isDone(current.detail.run.kind), canRetry: isDone(current.detail.run.kind), canCancel: !isDone(current.detail.run.kind) },
    };
  }

  return { state, actions, rows, refresh: actions.refresh, subscribe: /** @param {() => void} listener */ (listener) => { listeners.add(listener); return () => listeners.delete(listener); } };
}
