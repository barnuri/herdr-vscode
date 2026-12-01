const MAX_RETRY_MS = 30_000;

/** @param {number} attempt */
export function reconnectDelay(attempt) {
  return Math.min(1000 * 2 ** Math.max(0, Math.trunc(attempt) - 1), MAX_RETRY_MS);
}

/** @param {{ state: "connected" | "lost" | "retrying", attempt?: number }} current @param {"connected" | "lost" | "retry"} event */
export function connectionState(current, event) {
  if (event === "connected") {
    return { state: "connected", attempt: 0, delay: 0 };
  }
  if (event === "lost") {
    return { state: "lost", attempt: 0, delay: reconnectDelay(1) };
  }
  const attempt = (current.attempt ?? 0) + 1;
  return { state: "retrying", attempt, delay: reconnectDelay(attempt) };
}

/** @param {string | null | undefined} previous @param {string | null | undefined} next */
export function versionChanged(previous, next) {
  return Boolean(previous && next && previous !== next);
}
