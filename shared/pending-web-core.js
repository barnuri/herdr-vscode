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
// An audit that found no repo at all (scanned 0) says so, since "committed and pushed" would be false.
/** @param {{busy: boolean, error: string|null|undefined, ran: boolean, repoCount: number, scanned?: number, root?: string|null}} state @returns {string|null} */
export function emptyTextOf({ busy, error, ran, repoCount, scanned, root }) {
  if (repoCount > 0) return null;
  if (busy) return "Auditing repositories…";
  if (error) return null;
  if (!ran) return "Not scanned yet";
  return scanned === 0 ? `No git repos found under ${root || "the root folder"}.` : "Every repo is committed and pushed.";
}

// The shared key the activity bar badge reads: the number of pending repos, null for none or before the first audit.
// The app mod writes the same key.
export const PENDING_BADGE_KEY = "herdr-vscode.pending.badge";

export const BUNDLED_AUDIT_SCRIPT = "mods/herdr-vscode-pending/repo_pending_audit.py";
export const DEFAULT_ROOT = "~/code";

// The audit script and root the view runs, like the app view: an empty pending.auditScript is the bundled
// script (in the checkout the server runs from, `appCwd`) and an empty pending.root is ~/code. A leading ~ in
// the script is the user's home. The root keeps its ~: the audit script expands it itself.
/** @param {{script?: unknown, root?: unknown, home?: unknown, appCwd?: unknown}} input @returns {{script: string, root: string}} */
export function scanSettingsOf({ script, root, home, appCwd }) {
  const configured = String(script ?? "").trim();
  const base = String(appCwd ?? "").replace(/\/+$/, "");
  const homeDir = String(home ?? "").replace(/\/+$/, "");
  let path = configured;
  if (!configured) {
    if (!base) throw new Error("The bundled audit script is not found: the web server did not report its folder. Set pending.auditScript.");
    path = `${base}/${BUNDLED_AUDIT_SCRIPT}`;
  } else if (homeDir) {
    path = configured.replace(/^~(?=\/|$)/, homeDir);
  }
  return { script: path, root: String(root ?? "").trim() || DEFAULT_ROOT };
}

// The folder the audit scans. One pure selector for the app and the web view; the host-local directory probes
// (`test -d` with argv, no shell) run outside it and arrive as `availableDirs` (existing, expanded paths) and
// `probeErrors` (expanded path -> message, for a probe that failed to run, which is not "missing").
// Precedence: the trimmed user setting, then the trimmed mod.json fallback, then the first existing of ~/code, ~/sandbox.
// An explicit path is never replaced by a default. No fallback to /, $HOME, the cwd or a Projects folder.
export const DEFAULT_ROOT_CANDIDATES = Object.freeze(["~/code", "~/sandbox"]);
export const PENDING_PROBE_TIMEOUT_MS = 5000;
export const NO_DEFAULT_ROOT_ERROR = `No default folder found (${DEFAULT_ROOT_CANDIDATES.join(", ")}). Set pending.root to the folder to scan.`;

/** @param {unknown} path @returns {string} */
const trimSlashes = (path) => {
  const text = String(path ?? "").trim();
  return text.length > 1 ? text.replace(/\/+$/, "") || "/" : text;
};

// A leading ~ becomes the host home, once. "~user" and a relative path stay as they are (not absolute: rejected by the selector).
/** @param {unknown} path @param {unknown} home @returns {string} */
export function expandHomeOnce(path, home) {
  const text = String(path ?? "").trim();
  const homeDir = trimSlashes(home);
  return homeDir && /^~(?=\/|$)/.test(text) ? trimSlashes(`${homeDir}${text.slice(1)}`) : text;
}

/** @param {{userRoot?: unknown, modRoot?: unknown, home?: unknown}} input @returns {{source: "user"|"mod"|"default", paths: string[], error?: string}} */
export function pendingRootCandidates({ userRoot, modRoot, home }) {
  const user = String(userRoot ?? "").trim();
  const mod = String(modRoot ?? "").trim();
  const source = user ? "user" : mod ? "mod" : "default";
  const raw = user || mod;
  const wanted = raw ? [raw] : [...DEFAULT_ROOT_CANDIDATES];
  if (wanted.some((path) => /^~(?=\/|$)/.test(path)) && !trimSlashes(home)) {
    return { source, paths: [], error: "Cannot expand ~: the host home folder is unknown. Set pending.root to an absolute path." };
  }
  const paths = wanted.map((path) => expandHomeOnce(path, home));
  const bad = raw ? paths.find((path) => !path.startsWith("/")) : null;
  return bad ? { source, paths: [], error: `pending.root ${bad} is not an absolute path. Set pending.root to an absolute path or one starting with ~/.` } : { source, paths: paths.map(trimSlashes) };
}

/** @typedef {{ok: true, audit: true, root: string, source: "user"|"mod"|"default"}} PendingRootOk */
/** @typedef {{ok: false, audit: false, kind: "invalid"|"missing"|"probe-error"|"no-default", source: "user"|"mod"|"default", root: string|null, transient: boolean, error: string}} PendingRootFail */
/** @param {{userRoot?: unknown, modRoot?: unknown, home?: unknown, availableDirs?: Iterable<string>|null, probeErrors?: Record<string, string>|null}} input @returns {PendingRootOk|PendingRootFail} */
export function selectPendingRoot({ userRoot, modRoot, home, availableDirs, probeErrors }) {
  const { source, paths, error } = pendingRootCandidates({ userRoot, modRoot, home });
  if (error) return { ok: false, audit: false, kind: "invalid", source, root: null, transient: false, error };
  const available = new Set([...(availableDirs ?? [])].map(trimSlashes));
  if (source === "default") {
    const root = paths.find((path) => available.has(path));
    return root
      ? { ok: true, audit: true, root, source }
      : { ok: false, audit: false, kind: "no-default", source, root: null, transient: false, error: NO_DEFAULT_ROOT_ERROR };
  }
  const root = /** @type {string} */ (paths[0]);
  if (available.has(root)) return { ok: true, audit: true, root, source };
  const probeError = probeErrors?.[root];
  return probeError
    ? { ok: false, audit: false, kind: "probe-error", source, root, transient: true, error: `Could not check pending.root ${root}: ${probeError}` }
    : { ok: false, audit: false, kind: "missing", source, root, transient: false, error: `pending.root ${root} is not a folder. Set pending.root to an existing folder.` };
}

// The outcome of one `test -d <path>` run: exit 0 is a directory, exit 1 is not, anything else (a spawn failure,
// a timeout, a signal) is a probe that did not run.
/** @param {{code?: number|null, stderr?: string}|null|undefined} result @returns {{state: "dir"|"missing"|"error", message?: string}} */
export function probeOutcomeOf(result) {
  if (result?.code === 0) return { state: "dir" };
  if (result?.code === 1) return { state: "missing" };
  const message = String(result?.stderr ?? "").trim();
  return { state: "error", message: message || `test -d exited ${result?.code ?? "without a code"}` };
}

// Probe the candidates with the host's `probe(path) -> {code, stderr}` (it must not throw; a rejection counts as an error), then select.
// At most two probes (the defaults stop at the first directory), each one an argv call, so a path with spaces needs no quoting.
/** @param {{userRoot?: unknown, modRoot?: unknown, home?: unknown, probe: (path: string) => Promise<{code?: number|null, stderr?: string}>}} input @returns {Promise<PendingRootOk|PendingRootFail>} */
export async function resolvePendingRoot({ userRoot, modRoot, home, probe }) {
  const { source, paths, error } = pendingRootCandidates({ userRoot, modRoot, home });
  if (error) {
    return selectPendingRoot({ userRoot, modRoot, home, availableDirs: [] });
  }
  /** @type {string[]} */
  const availableDirs = [];
  /** @type {Record<string, string>} */
  const probeErrors = {};
  for (const path of paths) {
    const outcome = probeOutcomeOf(await probe(path).catch((/** @type {any} */ error) => /** @type {{code?: number|null, stderr?: string}} */ ({ code: null, stderr: String(error?.message ?? error) })));
    if (outcome.state === "dir") availableDirs.push(path);
    else if (outcome.state === "error") probeErrors[path] = outcome.message ?? "";
    if (outcome.state === "dir" && source === "default") break;
  }
  return selectPendingRoot({ userRoot, modRoot, home, availableDirs, probeErrors });
}

// The Pending Repos badge: the number of pending repos (not repos scanned, not marker count), null for none.
// A successful scan sets it (a successful empty scan hides it). A changed root hides it. A transient failure
// (an audit that did not run, a probe that did not run) on the same root keeps the last good count and marks it
// stale. Any other failure (no root, a missing folder) hides it.
/** @param {{last?: {root: string|null, count: number|null}|null, root: string|null, ok: boolean, transient?: boolean, repoCount?: number}} input @returns {{root: string|null, count: number|null, stale: boolean, keepResult: boolean}} */
export function nextPendingBadge({ last, root, ok, transient = false, repoCount = 0 }) {
  if (ok) return { root, count: repoCount > 0 ? repoCount : null, stale: false, keepResult: false };
  const sameRoot = Boolean(root) && last?.root === root;
  return transient && sameRoot && last
    ? { root, count: last.count, stale: true, keepResult: true }
    : { root, count: null, stale: false, keepResult: false };
}

// "3 of 70 repos pending".
/** @param {{repos: any[], scanned: number}} result @returns {string} */
export function summaryText(result) {
  return `${result.repos.length} of ${result.scanned} repo${result.scanned === 1 ? "" : "s"} pending`;
}

// A scan that has run longer than the audit's own exec timeout plus a grace period never ends: its
// task was stranded (a mod reload) or a read hung. The next tick drops its flag and starts over.
export const SCAN_STALE_GRACE_MS = 15000;

/** @param {{scanning: boolean, startedAt: number|null|undefined, now: number, timeoutMs: number}} state @returns {boolean} */
export function scanIsStale({ scanning, startedAt, now, timeoutMs }) {
  return scanning && typeof startedAt === "number" && now - startedAt > timeoutMs + SCAN_STALE_GRACE_MS;
}

// The header line: the summary of the last audit, else a failure (never "Scanning" once the scan ended with an error).
/** @param {{result: {repos?: any[], scanned?: number}|null|undefined, error: string|null|undefined, root: string|null|undefined}} state @returns {string} */
export function headerText({ result, error, root }) {
  if (result && Array.isArray(result.repos)) return summaryText({ repos: result.repos, scanned: result.scanned ?? 0 });
  if (error) return "Scan failed";
  return root ? `Scanning ${root}…` : "Scanning…";
}
