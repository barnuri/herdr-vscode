// Timing guards trip on a loaded machine (node --test runs the test files in parallel, and CI
// runners and sandboxes share cores) even while the guarded code is still linear. The fastest of
// a few repetitions keeps the O(n²) detection — a real regression is slow on every run — while a
// one-off scheduling pause no longer fails the suite. Keep DOM and herdr imports out of this
// file: test files import it.
/** @param {() => unknown} fn @param {number} [runs] @returns {number} milliseconds of the fastest run */
export function fastestMs(fn, runs = 3) {
  let best = Infinity;
  for (let index = 0; index < runs; index += 1) {
    const started = performance.now();
    fn();
    const elapsed = performance.now() - started;
    if (elapsed < best) {
      best = elapsed;
    }
  }
  return best;
}
