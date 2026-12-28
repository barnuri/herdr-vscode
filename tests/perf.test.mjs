import { test } from "node:test";
import assert from "node:assert/strict";
import { isGitStatePath, snapshotKey, isFreshSnapshot, pruneEntries, capEntries, ciListDue, topK } from "../shared/perf-core.js";
import { prepareFiles, scoreSlice, queryWords, topFiles } from "../shared/quickopen-core.js";
import { ignoredPath } from "../shared/tree-core.js";

const GITDIR = "/r/.git";

test("isGitStatePath: HEAD, index, refs and packed-refs count, locks and objects do not", () => {
  assert.equal(isGitStatePath("/r/.git/HEAD", GITDIR), true);
  assert.equal(isGitStatePath("/r/.git/index", GITDIR), true);
  assert.equal(isGitStatePath("/r/.git/refs/heads/main", GITDIR), true);
  assert.equal(isGitStatePath("/r/.git/packed-refs", GITDIR), true);
  assert.equal(isGitStatePath("/r/.git/", GITDIR), false);
  assert.equal(isGitStatePath("/r/.git", `${GITDIR}/`), true);
  assert.equal(isGitStatePath("/r/.git/index.lock", GITDIR), false);
  assert.equal(isGitStatePath("/r/.git/objects/ab/cdef", GITDIR), false);
  assert.equal(isGitStatePath("/r/.git/logs/HEAD", GITDIR), false);
  assert.equal(isGitStatePath("/r/src/HEAD", GITDIR), false);
  assert.equal(isGitStatePath("/r/.gitx/HEAD", GITDIR), false);
});

test("snapshotKey separates machine, root and arguments", () => {
  assert.equal(snapshotKey(null, "/r", ["status", "-z"]), "|/r|status -z");
  assert.notEqual(snapshotKey("m1", "/r", ["status"]), snapshotKey(null, "/r", ["status"]));
});

test("isFreshSnapshot: young and newer than the last change", () => {
  assert.equal(isFreshSnapshot({ at: 1000 }, 1500, 1000, 900), true);
  assert.equal(isFreshSnapshot({ at: 1000 }, 2500, 1000, 900), false);
  assert.equal(isFreshSnapshot({ at: 1000 }, 1500, 1000, 1200), false);
  assert.equal(isFreshSnapshot(null, 1500, 1000, 0), false);
});

test("pruneEntries drops dead ids and returns null when nothing changed", () => {
  assert.deepEqual(pruneEntries({ a: 1, b: 2 }, ["a"]), { a: 1 });
  assert.equal(pruneEntries({ a: 1 }, ["a", "b"]), null);
  assert.equal(pruneEntries(null, ["a"]), null);
  assert.deepEqual(pruneEntries({ "x|1": 1, "y|2": 2 }, ["y"], (key) => key.split("|")[0]), { "y|2": 2 });
});

test("capEntries keeps the newest", () => {
  assert.deepEqual(Object.keys(capEntries({ a: { at: 1 }, b: { at: 3 }, c: { at: 2 } }, 2)).sort(), ["b", "c"]);
  const small = { a: { at: 1 } };
  assert.equal(capEntries(small, 2), small);
});

test("ciListDue: finished lists at idle, unfinished left to live, hidden backs off", () => {
  const base = { idleMs: 120000, hiddenMs: 300000 };
  assert.equal(ciListDue({ ...base, hidden: false, unfinished: false, ageMs: 130000 }), true);
  assert.equal(ciListDue({ ...base, hidden: false, unfinished: false, ageMs: 30000 }), false);
  assert.equal(ciListDue({ ...base, hidden: false, unfinished: true, ageMs: 999999 }), false);
  assert.equal(ciListDue({ ...base, hidden: true, unfinished: true, ageMs: 200000 }), false);
  assert.equal(ciListDue({ ...base, hidden: true, unfinished: false, ageMs: 300000 }), true);
});

test("topK equals sort + slice", () => {
  const items = Array.from({ length: 500 }, (_, i) => (i * 7919) % 1000);
  const compare = (a, b) => b - a;
  assert.deepEqual(topK(items, 10, compare), [...items].sort(compare).slice(0, 10));
  assert.deepEqual(topK(items, 0, compare), []);
  assert.deepEqual(topK([3, 1, 2], 10, compare), [3, 2, 1]);
});

test("topFiles keeps the same order with the bounded selection", () => {
  const items = Array.from({ length: 300 }, (_, i) => ({ root: { name: "r", path: "/r" }, rel: `src/dir${i % 17}/file${i}.js` }));
  const prepared = prepareFiles(items);
  const scored = scoreSlice(prepared, queryWords("file1"), 0, prepared.length, []);
  const expected = [...scored].sort((a, b) => b[0] - a[0] || prepared[a[1]].p.length - prepared[b[1]].p.length).slice(0, 20).map(([, i]) => prepared[i].it.rel);
  assert.deepEqual(topFiles(prepared, scored, "file1", 20).map((item) => item.rel), expected);
});

test("ignored prefix checks stay bounded for a full virtual tree", () => {
  const ignored = new Set(Array.from({ length: 5000 }, (_, i) => `vendor/pkg${i}`));
  const paths = Array.from({ length: 8000 }, (_, i) => `src/dir${i}/file${i}.js`);
  // Warm the JIT so measured loops are steady-state, not first-call compilation.
  for (let index = 0; index < 2000; index++) ignoredPath(ignored, paths[index % paths.length]);
  // Take the median of several batches so parallel-suite load cannot turn this
  // performance guard into a flaky test; the limit still catches an O(n²)
  // regression (which would take seconds at this size).
  const batches = 7;
  const perBatch = [];
  for (let batch = 0; batch < batches; batch++) {
    const start = performance.now();
    for (const path of paths) {
      ignoredPath(ignored, path);
    }
    perBatch.push(performance.now() - start);
  }
  perBatch.sort((a, b) => a - b);
  const median = perBatch[batches >> 1];
  assert.ok(median < 200, `8,000 tree rows took ${median.toFixed(1)} ms (median of ${batches} batches)`);
  assert.equal(ignoredPath(ignored, "vendor/pkg42/file.js"), true);
  assert.equal(ignoredPath(ignored, "src/pkg42/file.js"), false);
});

// W-F4 and C-F13: the id-keyed shared maps go through pruneShared (shared/ws.js) on a timer.
test("pruneShared runs for panel names, running hidden and running titles", async () => {
  const { readFile } = await import("node:fs/promises");
  const read = (file) => readFile(new URL(`../${file}`, import.meta.url), "utf8");
  const panel = await read("mods/herdr-vscode-panel/main.js");
  assert.match(panel, /pruneShared\(HerdrVscodePanel\.NAMES_KEY, /);
  assert.match(panel, /tidy\(cx\) \{[\s\S]*?HerdrVscodePanel\.pruneNames\(\);/);
  const running = await read("mods/herdr-vscode-running/main.js");
  assert.match(running, /pruneShared\(HIDDEN_KEY, hiddenSet\(\)\)/);
  assert.match(running, /pruneShared\(TITLES_KEY, addresses\)/);
  assert.match(running, /timer\.every\(HerdrVscodeRunning\.ROOTS_REFRESH_MS[\s\S]*?this\.pruneSharedMaps\(\);/);
});
