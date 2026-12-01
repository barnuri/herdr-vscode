export function featureEnabled(setting, section, key, fallback = true) {
  return setting(section, key, fallback) !== false;
}

export function settingInterval(setting, section, key, fallback, minimum = 100) {
  const value = Number(setting(section, key, fallback));
  return Number.isFinite(value) ? Math.max(minimum, value) : fallback;
}

export function gatePolling(timer, enabled, intervalMs, fallback) {
  if (!enabled()) {
    timer.after(fallback, (cx) => gatePolling(cx.timer, enabled, intervalMs, fallback));
    return;
  }
  timer.after(intervalMs(), (cx) => gatePolling(cx.timer, enabled, intervalMs, fallback));
}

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
