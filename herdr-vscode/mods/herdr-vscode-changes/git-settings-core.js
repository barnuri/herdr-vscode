// Pure rules for the `git.*` settings of Source Control (no herdr imports): autofetch timing,
// smart commit, post-commit command, auto stash, tags, sign-off, force-with-lease, branch prefix.

export const AUTOFETCH_MIN_SECONDS = 30;
export const AUTOFETCH_DEFAULT_SECONDS = 180;
const MS_PER_SECOND = 1000;

/** The `git.*` defaults. They match shared/settings-schema.js (tests/git-settings.test.mjs checks that). */
export const GIT_DEFAULTS = Object.freeze({
  autofetch: false,
  autofetchPeriod: AUTOFETCH_DEFAULT_SECONDS,
  enableSmartCommit: true,
  postCommitCommand: "none",
  autoStash: false,
  pruneOnFetch: true,
  followTagsWhenSync: false,
  alwaysSignOff: false,
  useForcePushWithLease: true,
  branchPrefix: "",
});

/** @typedef {typeof GIT_DEFAULTS} GitSettings */

/** @param {(section: string, key: string, fallback: any) => any} getSetting @returns {GitSettings} */
export function readGitSettings(getSetting) {
  const read = (/** @type {keyof GitSettings} */ key) => getSetting("git", key, GIT_DEFAULTS[key]);
  return {
    autofetch: read("autofetch") === true,
    autofetchPeriod: autofetchPeriodSeconds(read("autofetchPeriod")),
    enableSmartCommit: read("enableSmartCommit") !== false,
    postCommitCommand: postCommitThen(read("postCommitCommand")) ?? "none",
    autoStash: read("autoStash") === true,
    pruneOnFetch: read("pruneOnFetch") !== false,
    followTagsWhenSync: read("followTagsWhenSync") === true,
    alwaysSignOff: read("alwaysSignOff") === true,
    useForcePushWithLease: read("useForcePushWithLease") !== false,
    branchPrefix: String(read("branchPrefix") ?? "").trim(),
  };
}

/** The autofetch period in seconds: a number below the minimum is raised, anything else is the default. @param {unknown} value */
export function autofetchPeriodSeconds(value) {
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0 ? Math.max(AUTOFETCH_MIN_SECONDS, Math.round(seconds)) : AUTOFETCH_DEFAULT_SECONDS;
}

/**
 * Is an autofetch due? `lastAt` is when the last fetch (or the first sight of the repo) happened.
 * @param {{enabled: boolean, periodSeconds: number, lastAt: number|null, now: number}} state
 */
export function autofetchDue({ enabled, periodSeconds, lastAt, now }) {
  if (!enabled || lastAt === null) {
    return false;
  }
  return now - lastAt >= autofetchPeriodSeconds(periodSeconds) * MS_PER_SECOND;
}

/** @param {{prune?: boolean, all?: boolean}} [options] @returns {string[]} */
export function fetchArgs({ prune = true, all = false } = {}) {
  return ["fetch", ...(all ? ["--all"] : []), ...(prune ? ["--prune"] : [])];
}

/** @param {{autoStash?: boolean}} [options] @returns {string[]} */
export function pullArgs({ autoStash = false } = {}) {
  return ["pull", ...(autoStash ? ["--autostash"] : [])];
}

/** Plain push, with `--follow-tags` when asked; a force push uses --force-with-lease unless that is off. @param {{followTags?: boolean, force?: boolean, withLease?: boolean}} [options] @returns {string[]} */
export function pushArgs({ followTags = false, force = false, withLease = true } = {}) {
  return ["push", ...(force ? [withLease ? "--force-with-lease" : "--force"] : []), ...(followTags ? ["--follow-tags"] : [])];
}

/** @param {{amend?: boolean, signOff?: boolean, message: string}} options @returns {string[]} */
export function commitArgs({ amend = false, signOff = false, message }) {
  return ["commit", ...(amend ? ["--amend"] : []), ...(signOff ? ["--signoff"] : []), "-m", message];
}

/** `git.postCommitCommand` to the follow-up step. Anything but "push" or "sync" is none. @param {unknown} value @returns {"push"|"sync"|null} */
export function postCommitThen(value) {
  return value === "push" || value === "sync" ? value : null;
}

/**
 * With smart commit off, "Commit All" is not offered: nothing staged means nothing to commit.
 * @template {{kind: string, enabled: boolean, label: string, tip: string}} Action
 * @param {Action} action the primary action
 * @param {boolean} smartCommit
 * @returns {Action}
 */
export function applySmartCommit(action, smartCommit) {
  if (smartCommit || action.kind !== "commitAll") {
    return action;
  }
  return { ...action, kind: "commit", label: "Commit", enabled: false, tip: "Nothing staged. Stage files first (Smart Commit is off)" };
}

/** Prefix a new branch name once: "feat/" + "x" is "feat/x"; "feat/x" stays. @param {string} prefix @param {string} name */
export function prefixedBranchName(prefix, name) {
  const value = String(name ?? "").trim();
  const lead = String(prefix ?? "").trim();
  return !lead || !value || value.startsWith(lead) ? value : `${lead}${value}`;
}

/** `git stash pop|apply` (the latest stash, or `ref`). @param {"pop"|"apply"} kind @param {string} [ref] @returns {string[]} */
export function stashRestoreArgs(kind, ref = "") {
  return ["stash", kind === "pop" ? "pop" : "apply", ...(ref ? [ref] : [])];
}
