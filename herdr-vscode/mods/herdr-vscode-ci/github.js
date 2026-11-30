import { cliJson, cliText } from "./ci-cli.js";
import { ghRun, ghJob } from "./ci-core.js";

/** @typedef {{ id: string|number, name?: string, size?: number, expired?: boolean, size_in_bytes?: number, number?: number, state?: string }} GitHubObject */
/** @typedef {{ key: string, value: string }} GitHubVariable */
/** @typedef {{ ref?: string, workflow?: string|number, variables: GitHubVariable[] }} GitHubStart */
/** @typedef {{ name: string, size: number }} GitHubArtifact */

export class GitHub {
  static CLI = "gh";
  static PUBLIC_HOST = "github.com";
  static DEFAULT_PAGE_SIZE = 30;
  static LIST_PAGE_SIZE = 100;
  static ARTIFACT_TIMEOUT_MS = 300000;

  /** @param {string} host @param {string} path @returns {Promise<GitHub>} */
  static async open(host, path) {
    const repo = await cliJson(GitHub.CLI, ["api", ...GitHub.hostArgs(host), `repos/${path}`]);
    return new GitHub(host, repo);
  }

  /** @param {string} host @returns {string[]} */
  /** @param {string} host */
  static hostArgs(host) {
    return host === GitHub.PUBLIC_HOST ? [] : ["--hostname", host];
  }

  /** @param {string} host @param {{ full_name: string, html_url: string, default_branch: string }} repo */
  constructor(host, repo) {
    this.provider = "github";
    this.name = "GitHub";
    this.host = host;
    this.path = repo.full_name;
    this.web = repo.html_url;
    this.defaultBranch = repo.default_branch;
  }

  /** @param {string} endpoint @returns {Promise<any>} */
  api(endpoint) {
    return cliJson(GitHub.CLI, ["api", ...GitHub.hostArgs(this.host), `repos/${this.path}/${endpoint}`]);
  }

  /** @param {string} endpoint @returns {string[]} */
  postArgs(endpoint) {
    return ["api", ...GitHub.hostArgs(this.host), "-X", "POST", `repos/${this.path}/${endpoint}`];
  }

  repoArg() {
    return ["-R", this.host === GitHub.PUBLIC_HOST ? this.path : `${this.host}/${this.path}`];
  }

  /** @param {{ ref?: string, per?: number }} [options] @returns {Promise<any[]>} */
  /** @param {{ ref?: string, per?: number }} [options] */
  async runs({ ref, per = GitHub.DEFAULT_PAGE_SIZE } = {}) {
    const query = new /** @type {any} */ (globalThis).URLSearchParams({ per_page: String(per), ...(ref ? { branch: ref } : {}) });
    return ((await this.api(`actions/runs?${query}`)).workflow_runs ?? []).map(ghRun);
  }

  /** @param {string | number} id @returns {Promise<any>} */
  async run(id) {
    return ghRun(await this.api(`actions/runs/${id}`));
  }

  /** @param {string | number} id @returns {Promise<any[]>} */
  async jobs(id) {
    const [jobs, artifacts] = await Promise.all([
      this.api(`actions/runs/${id}/jobs?per_page=${GitHub.LIST_PAGE_SIZE}`),
      this.api(`actions/runs/${id}/artifacts?per_page=${GitHub.LIST_PAGE_SIZE}`).catch(() => /** @type {{ artifacts: { name: string, size_in_bytes: number, expired?: boolean }[] }} */ ({ artifacts: [] })),
    ]);
    /** @type {{ name: string, size_in_bytes: number, expired?: boolean }[]} */
    const artifactList = /** @type {{ name: string, size_in_bytes: number, expired?: boolean }[]} */ (artifacts.artifacts ?? []);
    /** @type {GitHubArtifact[]} */
    this.artifacts = artifactList.filter((artifact) => !artifact.expired)
      .map((artifact) => ({ name: artifact.name, size: artifact.size_in_bytes }));
    return (/** @type {GitHubObject[]} */ (jobs.jobs ?? [])).map(ghJob);
  }

  /** @returns {Promise<any[]>} */
  async workflows() {
    const response = await this.api(`actions/workflows?per_page=${GitHub.LIST_PAGE_SIZE}`);
    return (/** @type {GitHubObject[]} */ (response.workflows ?? [])).filter((workflow) => workflow.state === "active");
  }

  // A job's full log as plain text. gh refuses to print the log's ANSI colours without --allow-escape-sequences.
  /** @param {GitHubObject} job @returns {Promise<string>} */
  log(job) {
    return cliText(GitHub.CLI, ["api", "--allow-escape-sequences", ...GitHub.hostArgs(this.host), `repos/${this.path}/actions/jobs/${job.id}/logs`]);
  }

  /** @param {GitHubObject} run */
  retrySpec(run) {
    return { cmd: GitHub.CLI, args: this.postArgs(`actions/runs/${run.id}/rerun`), doing: "Re-running", done: `Re-ran run #${run.number}` };
  }

  /** @param {GitHubObject} run */
  cancelSpec(run) {
    return { cmd: GitHub.CLI, args: this.postArgs(`actions/runs/${run.id}/cancel`), doing: "Cancelling", done: `Cancelled run #${run.number}` };
  }

  /** @param {GitHubStart} options */
  startSpec({ ref, workflow, variables }) {
    const inputs = variables.filter((variable) => variable.key).flatMap((variable) => ["-f", `${variable.key}=${variable.value}`]);
    return { cmd: GitHub.CLI, args: ["workflow", "run", String(workflow), "--ref", ref, ...inputs, ...this.repoArg()], doing: "Dispatching", done: `Dispatched on ${ref}` };
  }

  /** @param {GitHubObject} run @param {GitHubArtifact} artifact @param {string} dir */
  artifactSpec(run, artifact, dir) {
    return { cmd: GitHub.CLI, args: ["run", "download", String(run.id), "-n", artifact.name, "-D", dir, ...this.repoArg()], doing: "Downloading", done: `Saved to ${dir}`, timeout: GitHub.ARTIFACT_TIMEOUT_MS };
  }
}
