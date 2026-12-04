// What the Running view reads on a timer: the git line of the repo folders it shows, and the
// orch work of idle agents. Both notify only when a value changes, never per tick.
import { exec, hc, home, window } from "herdr";
import { gitStatus } from "./ws.js";
import { parseStatus } from "./git-core.js";
import { PollPacer, stalest } from "./poll-core.js";
import { gitCounts, formatGitLine, parseActivity, parseOrchJobs, orchLookup, terminalAddress, attachTargetOf } from "./running-web-core.js";
import { featureEnabled } from "./settings.js";

class RunningProbe {
  static GIT_REFRESH_MS = 4000;
  // Idle repos back off to this; a slow git call (a loaded machine) stretches it further.
  static GIT_MAX_MS = 30000;
  // Repos read per pass, so many repos cannot start many git processes at once.
  static GIT_REPOS_PER_PASS = 3;
  // A repo read less than this long ago is not read again by the timer.
  static GIT_MIN_AGE_MS = 3000;
  static ORCH_REFRESH_MS = 3000;
  // hc labels are re-read this often, so a label set while the panel runs shows up.
  static HC_LABELS_TTL_MS = 10000;
  static ORCH_MAX_MS = 10000;
  static GIT_TIMEOUT_MS = 8000;
  static ORCH_TIMEOUT_MS = 5000;
  // "normal" lists an untracked folder as one entry: "all" walks and lists every file in it.
  static STATUS_ARGS = ["status", "--porcelain=v1", "-z", "-b", "--no-renames", "--untracked-files=normal"];
  static JOBS_ARGS = ["ls", "--json"];
  static ACTIVITY_DIR = ".harness-orch/activity";
  // Fresh records only (orch drops a record after 120 s): each printed on its own line.
  static ACTIVITY_SCRIPT = 'find "$1" -maxdepth 1 -name "*.json" -mmin -3 -size -9k -print0 2>/dev/null | xargs -0 -n1 sh -c \'cat "$0"; echo\'';

  constructor() {
    /** @type {Map<string, string|null>} */
    this.lines = new Map();
    /** @type {{path: string, on: boolean}[]} */
    this.wanted = [];
    /** @type {Map<string, string>} */
    this.activity = new Map();
    /** @type {Map<string, number>} */
    this.jobs = new Map();
    /** @type {any[]} */
    this.terminals = [];
    this.attachLabels = new Map();
    /** @type {Map<string, Record<string, string>>} hc labels of each terminal, from `hc get` */
    this.hcLabels = new Map();
    this.hcLabelsAt = new Map();
    this.fetchedAt = new Map();
    this.pacer = new PollPacer({ baseMs: RunningProbe.GIT_REFRESH_MS, maxMs: RunningProbe.GIT_MAX_MS });
    this.orchPacer = new PollPacer({ baseMs: RunningProbe.ORCH_REFRESH_MS, maxMs: RunningProbe.ORCH_MAX_MS });
  }

  /** @param {any} cx @returns {void} */
  start(cx) {
    this.scheduleGit(cx, RunningProbe.GIT_REFRESH_MS);
    if (featureEnabled("ai")) {
      this.refreshOrch(cx, () => this.scheduleOrch(cx, this.orchPacer.nextMs()));
    } else {
      this.scheduleOrch(cx, this.orchPacer.nextMs());
    }
  }

  // The repo folders on screen: [{ path, on }], set while rendering.
  /** @param {{path: string, on: boolean}[]} repos @returns {void} */
  want(repos) {
    this.wanted = repos;
  }

  // Reads the repos shown since the last tick without waiting for it.
  /** @param {any} cx @returns {void} */
  kick(cx) {
    if (this.wanted.some((repo) => !this.lines.has(repo.path))) {
      this.pacer.reset();
      this.refreshGit(cx);
    }
  }

  /** @param {string} path @returns {string|null} */
  lineOf(path) {
    return this.lines.get(path) ?? null;
  }

  // The terminal a copy attaches to (label attach=<address>), or null. Labels come from `hc get`,
  // which `hc ls --json` does not return; each zsh terminal is read once and cached by address.
  /** @param {unknown} address @returns {string|null} */
  attachTarget(address) {
    return this.attachLabels.get(terminalAddress(address)) ?? null;
  }

  /** @param {any[]} terminals @returns {Promise<void>} */
  async readAttachLabels(terminals) {
    const now = Date.now();
    const stale = (/** @type {string} */ address) => now - (this.hcLabelsAt.get(address) ?? 0) > RunningProbe.HC_LABELS_TTL_MS;
    const todo = terminals.filter((terminal) => terminal.state === "live" && (!this.attachLabels.has(terminal.address) || stale(terminal.address)));
    await Promise.all(todo.map(async (terminal) => {
      const got = await hc(["get", terminal.address]).catch(/** @returns {null} */ () => null);
      let target = null;
      let labels = {};
      try {
        const body = JSON.parse(got?.stdout ?? "{}");
        target = body.labels?.attach ?? attachTargetOf(body.argv);
        labels = body.labels ?? {};
      } catch {
        target = null;
      }
      this.attachLabels.set(terminal.address, target);
      this.hcLabels.set(terminal.address, labels);
      this.hcLabelsAt.set(terminal.address, Date.now());
    }));
    for (const terminal of terminals) {
      const target = this.attachLabels.get(terminal.address);
      const labels = this.hcLabels.get(terminal.address) ?? {};
      terminal.labels = { ...labels, ...terminal.labels, ...(target ? { attach: target } : {}) };
    }

  }

  /** @returns {(pane: import("./running-web-core.js").RunningPane) => (string|null)} */
  orchOf() {
    return orchLookup({ activity: this.activity, jobs: this.jobs });
  }

  // One timer chain, not a fixed interval: the next read waits for the last one to finish and
  // backs off while nothing changes or git is slow. A hidden window reads nothing.
  /** @param {any} cx @param {number} delayMs @returns {void} */
  scheduleGit(cx, delayMs) {
    cx.timer.after(delayMs, (/** @type {any} */ cx) => {
      if (window()?.visible === false) {
        this.scheduleGit(cx, RunningProbe.GIT_REFRESH_MS);
        return;
      }
      this.refreshGit(cx, () => this.scheduleGit(cx, this.pacer.nextMs()));
    });
  }

  /** @param {any} cx @param {() => void} done @returns {void} */
  refreshGit(cx, done = () => {}) {
    if (!featureEnabled("running")) {
      done();
      return;
    }
    if (this.busy || this.wanted.length === 0) {
      done();
      return;
    }
    this.busy = true;
    const startedAt = Date.now();
    const shown = this.wanted;
    const due = stalest(shown.map((repo) => repo.path), this.fetchedAt, startedAt, RunningProbe.GIT_REPOS_PER_PASS, RunningProbe.GIT_MIN_AGE_MS);
    const repos = shown.filter((/** @type {{path: string, on: boolean}} */ repo) => due.includes(repo.path));
    cx.spawn(async (/** @type {any} */ cx) => {
      let changed = false;
      try {
        for (const repo of repos) {
          const result = await gitStatus(repo.path, RunningProbe.STATUS_ARGS, { timeout: RunningProbe.GIT_TIMEOUT_MS }).catch(/** @returns {null} */ () => null);
          const line = result?.code === 0 ? formatGitLine(gitCounts(parseStatus(result.stdout))) : null;
          changed ||= this.lines.get(repo.path) !== line;
          this.lines.set(repo.path, line);
          this.fetchedAt.set(repo.path, Date.now());
        }
      } finally {
        this.busy = false;
        this.pacer.note({ changed, tookMs: repos.length ? (Date.now() - startedAt) / repos.length : 0 });
        done();
      }
      if (changed) {
        cx.notify();
      }
    });
  }

  /** @param {any} cx @param {number} delayMs @returns {void} */
  scheduleOrch(cx, delayMs) {
    cx.timer.after(delayMs, (/** @type {any} */ cx) => {
      if (window()?.visible === false) {
        this.scheduleOrch(cx, RunningProbe.ORCH_REFRESH_MS);
        return;
      }
      this.refreshOrch(cx, () => this.scheduleOrch(cx, this.orchPacer.nextMs()));
    });
  }

  /** @param {any} cx @param {() => void} done @returns {void} */
  refreshOrch(cx, done = () => {}) {
    if (!featureEnabled("ai") || !featureEnabled("running")) {
      done();
      return;
    }
    const startedAt = Date.now();
    cx.spawn(async (/** @type {any} */ cx) => {
      let changed = false;
      try {
        const [activity, jobs] = await Promise.all([
          exec("sh", ["-c", RunningProbe.ACTIVITY_SCRIPT, "herdr-vscode-orch", `${home()}/${RunningProbe.ACTIVITY_DIR}`], { timeout: RunningProbe.ORCH_TIMEOUT_MS }).catch(/** @returns {null} */ () => null),
          hc(RunningProbe.JOBS_ARGS).catch(/** @returns {null} */ () => null),
        ]);
        this.activity = parseActivity(activity?.stdout ?? "", Date.now());
        let listed = null;
        try {
          listed = jobs?.code === 0 ? JSON.parse(jobs.stdout) : null;
        } catch {
          listed = null;
        }
        const terminals = Array.isArray(listed) ? listed : listed?.terminals;
        if (Array.isArray(terminals)) {
          await this.readAttachLabels(terminals);
          this.terminals = terminals;
        }
        this.jobs = parseOrchJobs(terminals);
        const signature = JSON.stringify([[...this.activity], [...this.jobs], this.terminals]);
        changed = signature !== this.signature;
        this.signature = signature;
      } finally {
        this.orchPacer.note({ changed, tookMs: Date.now() - startedAt });
        done();
      }
      if (changed) {
        cx.notify();
      }
    });
  }
}

export default RunningProbe;
