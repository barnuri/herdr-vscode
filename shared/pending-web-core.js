// Pure logic of the Pending Repos view: the repo-pending-audit skill's --json output, and its
// markers exactly as the skill prints them (↑ ahead, + new, ? untracked, ± modified, - deleted,
// ! conflicts, "no upstream"). Commits to pull are not local work at risk, so they never show.
export const MARKERS = [
  { key: "ahead", symbol: "↑", kind: "ahead" },
  { key: "new", symbol: "+", kind: "added" },
  { key: "untracked", symbol: "?", kind: "untracked" },
  { key: "modify", symbol: "±", kind: "modified" },
  { key: "deleted", symbol: "-", kind: "deleted" },
  { key: "merges", symbol: "!", kind: "conflict" },
];
export const NO_UPSTREAM = "no upstream";
export const NO_BRANCH = "no branch";

/** @typedef {{branch?: string, behind?: unknown, ahead?: unknown, new?: unknown, untracked?: unknown, modify?: unknown, deleted?: unknown, merges?: unknown, upstream?: unknown}} AuditStatus */
/** @typedef {{kind: string, text: string}} Marker */

/** @param {unknown} value @returns {number} */
const count = (value) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0);

/** @param {AuditStatus|null|undefined} status @param {boolean} headNeverPushed @returns {Marker[]} */
export function markersOf(status, headNeverPushed) {
  const statusRecord = /** @type {Record<string, unknown>|undefined} */ (/** @type {unknown} */ (status));
  const markers = MARKERS.filter(({ key }) => count(statusRecord?.[key]) > 0)
    .map(({ key, symbol, kind }) => ({ kind, text: `${symbol}${count(statusRecord?.[key])}` }));
  return headNeverPushed ? [...markers, { kind: "noUpstream", text: NO_UPSTREAM }] : markers;
}

const FILE_KEYS = ["new", "untracked", "modify", "deleted", "merges"];

// A repo whose only pending work is commits gets one button: "push", or "pull" first when
// the remote also moved (plain git pull / git push, as the user's git config says).
// File changes, no remote or no upstream get none.
/** @param {{has_remote?: boolean, head_never_pushed?: boolean, status?: AuditStatus}|null|undefined} entry @returns {"pull"|"push"|null} */
export function syncKindOf(entry) {
  const status = entry?.status ?? {};
  const statusRecord = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (status));
  if (!entry?.has_remote || entry.head_never_pushed || !statusRecord.upstream || count(statusRecord.ahead) === 0) {
    return null;
  }
  if (FILE_KEYS.some((key) => count(statusRecord[key]) > 0)) {
    return null;
  }
  return count(statusRecord.behind) > 0 ? "pull" : "push";
}

/** @param {string} path @param {string|null|undefined} root @returns {string} */
export function relativeTo(path, root) {
  const base = String(root ?? "").replace(/\/+$/, "");
  return base && path.startsWith(`${base}/`) ? path.slice(base.length + 1) : path;
}

// The script's stdout as { root, scanned, repos } or { error }.
/** @param {string} stdout @returns {{root?: string|null, scanned?: number, repos: any[], error?: string}} */
export function parseAudit(stdout) {
  let data = null;
  try {
    data = JSON.parse(stdout);
  } catch (error) {
    return { repos: [], error: `repo-pending-audit printed no JSON: ${error instanceof Error ? error.message : String(error)}` };
  }
  if (!data || typeof data !== "object" || !Array.isArray(/** @type {any} */ (data).pending)) {
    return { repos: [], error: "repo-pending-audit: no \"pending\" list in its output" };
  }
  const repos = /** @type {any[]} */ (data.pending).filter((/** @type {any} */ entry) => typeof entry?.repo === "string").map((/** @type {any} */ entry) => ({
    path: entry.repo,
    rel: relativeTo(entry.repo, data.root),
    branch: entry.status?.branch || NO_BRANCH,
    hasRemote: Boolean(entry.has_remote),
    markers: markersOf(entry.status, Boolean(entry.head_never_pushed)),
    sync: syncKindOf(entry),
  }));
  return { root: data.root ?? null, scanned: Number(data.scanned) || 0, repos };
}

// The text under an empty repo list. "All committed" is a claim only an audit that ran can make,
// so before the first audit it says "Not scanned yet", and an error shows alone (null).
/** @param {{busy: boolean, error: string|null|undefined, ran: boolean, repoCount: number}} state @returns {string|null} */
export function emptyTextOf({ busy, error, ran, repoCount }) {
  if (repoCount > 0) return null;
  if (busy) return "Auditing repositories…";
  if (error) return null;
  return ran ? "Every repo is committed and pushed." : "Not scanned yet";
}

// "3 of 70 repos pending".
/** @param {{repos: any[], scanned: number}} result @returns {string} */
export function summaryText(result) {
  return `${result.repos.length} of ${result.scanned} repo${result.scanned === 1 ? "" : "s"} pending`;
}
