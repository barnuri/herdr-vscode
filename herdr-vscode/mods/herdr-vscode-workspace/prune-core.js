// Pruning of id-keyed maps kept in shared(): shared() outlives the terminals and tabs it names,
// so without pruning the maps only grow, and a reused id gets a stale value.

// `map` without the keys `keep` rejects, or null when every key stays (nothing to write).
/** @template T @param {Record<string, T> | null | undefined} map @param {(key: string, value: T) => boolean} keep @returns {Record<string, T> | null} */
export function prunedMap(map, keep) {
  const entries = Object.entries(map ?? {});
  const kept = entries.filter(([key, value]) => keep(key, value));
  return kept.length === entries.length ? null : Object.fromEntries(kept);
}

// A map of terminal address -> value, kept only for the addresses still open. An empty `live`
// list prunes nothing: Herdr reports no terminals for a moment while it loads.
/** @template T @param {Record<string, T> | null | undefined} map @param {Iterable<string>} live @returns {Record<string, T> | null} */
export function pruneByAddress(map, live) {
  const open = new Set(live);
  if (!open.size) {
    return null;
  }
  return prunedMap(map, (key, value) => value !== undefined && value !== null && open.has(key));
}

// A map of key -> time stamp (ms), without the entries `ttl` ms or older.
/** @param {Record<string, number> | null | undefined} map @param {number} now @param {number} ttl */
export function pruneExpired(map, now, ttl) {
  return prunedMap(map, (_key, at) => typeof at === "number" && now - at < ttl);
}
