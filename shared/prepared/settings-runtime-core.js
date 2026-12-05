/** @param {(section: string, key: string, fallback: any) => any} setting @param {string} section @param {string} key @param {any} [fallback] */
export function featureEnabled(setting, section, key, fallback = true) {
  return setting(section, key, fallback) !== false;
}

/** @param {(section: string, key: string, fallback: any) => any} setting @param {string} section @param {string} key @param {number} fallback @param {number} [minimum] */
export function settingInterval(setting, section, key, fallback, minimum = 100) {
  const value = Number(setting(section, key, fallback));
  return Number.isFinite(value) ? Math.max(minimum, value) : fallback;
}

/** @param {{after: (delay: number, callback: (cx: any) => void) => void}} timer @param {() => boolean} enabled @param {() => number} intervalMs @param {number} fallback */
export function gatePolling(timer, enabled, intervalMs, fallback) {
  if (!enabled()) {
    timer.after(fallback, (cx) => gatePolling(cx.timer, enabled, intervalMs, fallback));
    return;
  }
  timer.after(intervalMs(), (cx) => gatePolling(cx.timer, enabled, intervalMs, fallback));
}

/** @param {{every: (delay: number, callback: (cx: any) => void) => void}} timer @param {() => boolean} enabled @param {() => number} intervalMs @param {(cx: any) => void} callback @param {number} [tickMs] */
export function gateTimer(timer, enabled, intervalMs, callback, tickMs = 250) {
  let lastRunAt = 0;
  timer.every(tickMs, (cx) => {
    const now = Date.now();
    if (enabled() && now - lastRunAt >= intervalMs()) {
      lastRunAt = now;
      callback(cx);
    }
  });
}
