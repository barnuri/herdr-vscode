import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeRecent, withRecentFolder, MAX_RECENT_ROWS } from "../shared/quickopen-core.js";

const file = (rel, at) => ({ root: { path: "/repo" }, rel, on: null, at });

test("Open Recent lists files and folders newest first, without repeats, at most 10 rows", () => {
  const files = [file("a.js", 100), file("b.js", 300)];
  const folders = [{ path: "/code/app", name: "app", at: 200 }, { path: "/code/app", name: "app", at: 50 }];
  const rows = mergeRecent(files, folders);
  assert.deepEqual(rows.map((row) => `${row.kind}:${row.at}`), ["file:300", "folder:200", "file:100"]);

  const many = Array.from({ length: 15 }, (_, index) => file(`f${index}.js`, index));
  assert.equal(mergeRecent(many, []).length, MAX_RECENT_ROWS);
  assert.equal(MAX_RECENT_ROWS, 10);
});

test("withRecentFolder puts the folder first and drops its earlier entry", () => {
  const recent = [{ path: "/a", name: "a", at: 1 }, { path: "/b", name: "b", at: 2 }];
  const next = withRecentFolder(recent, { path: "/a", name: "a" }, 9);
  assert.deepEqual(next.map((entry) => entry.path), ["/a", "/b"]);
  assert.equal(next[0].at, 9);
});
