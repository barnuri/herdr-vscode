// Pure rules that keep git and timer work low (roadmap P3). No herdr imports: tested in tests/perf.test.mjs.
//
//   isGitStatePath: a watched <gitdir> path that means "the repo moved" (commit, checkout, stage, fetch).
//   snapshotKey / isFreshSnapshot: one shared `git status` result per repo and argument set.
//   pruneEntries: drop the entries of a shared map whose id is no longer live.
//   ciListDue: when the CI list timer reads the list again (unfinished runs have their own live poll).
//   topK: the best k items without sorting the whole list (Quick Open).

// HEAD and friends move on commit, checkout, reset, merge, pull; index on stage; refs on branch and fetch.
const GIT_STATE_FILES = new Set(["HEAD", "ORIG_HEAD", "FETCH_HEAD", "MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "index", "packed-refs"]);
const LOCK_SUFFIX = ".lock";

/** @param {string} path @param {string} gitdir @returns {boolean} */
export function isGitStatePath(path, gitdir) {
  const base = gitdir.replace(/\/+$/, "");
  if (path === base) {
    // A returned root path means "refresh everything".
    return true;
  }
  if (!path.startsWith(`${base}/`)) {
    return false;
  }
  const rel = path.slice(base.length + 1);
  if (rel.endsWith(LOCK_SUFFIX)) {
    return false;
  }
  return GIT_STATE_FILES.has(rel) || rel === "refs" || rel.startsWith("refs/");
}

/** @param {string | null | undefined} on @param {string} root @param {string[]} args @returns {string} */
export const snapshotKey = (on, root, args) => `${on ?? ""}|${root}|${args.join(" ")}`;

// A snapshot can be reused when it is younger than `maxAgeMs` and no change was announced after it.
/** @param {{ at: number } | null | undefined} entry @param {number} now @param {number} maxAgeMs @param {number} changedAt */
export function isFreshSnapshot(entry, now, maxAgeMs, changedAt) {
  return Boolean(entry) && now - /** @type {{at: number}} */ (entry).at < maxAgeMs && /** @type {{at: number}} */ (entry).at >= changedAt;
}

// The same map without the keys whose id is not live; `idOf` maps a key to its id. Returns null
// when nothing was dropped, so the caller skips a write (every shared write re-renders every mod).
/** @param {Record<string, unknown> | null | undefined} entries @param {Iterable<string>} liveIds @param {(key: string) => string} [idOf] */
export function pruneEntries(entries, liveIds, idOf = (key) => key) {
  if (!entries) {
    return null;
  }
  const live = new Set(liveIds);
  /** @type {Record<string, unknown>} */
  const kept = {};
  let dropped = false;
  for (const [key, value] of Object.entries(entries)) {
    if (live.has(idOf(key))) {
      kept[key] = value;
    } else {
      dropped = true;
    }
  }
  return dropped ? kept : null;
}

// Drops the oldest entries beyond `max` (by `at`), so a shared cache stays bounded.
/** @param {Record<string, { at: number }>} entries @param {number} max */
export function capEntries(entries, max) {
  const keys = Object.keys(entries);
  if (keys.length <= max) {
    return entries;
  }
  keys.sort((a, b) => entries[b].at - entries[a].at);
  return Object.fromEntries(keys.slice(0, max).map((key) => [key, entries[key]]));
}

// Should the CI list be read again? Unfinished runs are already followed by the live poll, so the
// list timer reads only finished lists, at `idleMs`, and at `hiddenMs` while the window is hidden.
/** @param {{ hidden: boolean, unfinished: boolean, ageMs: number, idleMs: number, hiddenMs: number }} state */
export function ciListDue({ hidden, unfinished, ageMs, idleMs, hiddenMs }) {
  if (hidden) {
    return ageMs >= hiddenMs;
  }
  return !unfinished && ageMs >= idleMs;
}

// Bounded top-k: the best `limit` items by `better(a, b) < 0`, in order, without sorting the whole list.
/** @template T @param {T[]} items @param {number} limit @param {(a: T, b: T) => number} compare */
export function topK(items, limit, compare) {
  /** @type {T[]} */
  const best = [];
  if (limit <= 0) {
    return best;
  }
  for (const item of items) {
    if (best.length === limit && compare(item, best[limit - 1]) >= 0) {
      continue;
    }
    let lo = 0;
    let hi = best.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (compare(item, best[mid]) < 0) {
        hi = mid;
      } else {
        lo = mid + 1;
      }
    }
    best.splice(lo, 0, item);
    if (best.length > limit) {
      best.pop();
    }
  }
  return best;
}
