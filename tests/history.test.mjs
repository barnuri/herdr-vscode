import { test } from "node:test";
import assert from "node:assert/strict";
import { hashText, historyDir, entryFile, newEntryId, parseHistoryIndex, stringifyHistoryIndex, addHistoryEntry, mergeTimeline, sourceLabel, filterTimeline } from "../shared/history-core.js";

test("hashText/historyDir: stable folder per file path (GH-04)", () => {
  assert.equal(hashText("abc"), hashText("abc"));
  assert.notEqual(hashText("/a/x.js"), hashText("/a/y.js"));
  assert.match(hashText(""), /^[0-9a-f]{8}$/);
  assert.equal(historyDir("/Users/me/", "/p/f.js"), `/Users/me/.config/herdr-vscode/history/${hashText("/p/f.js")}`);
  assert.equal(entryFile("/d", "k1"), "/d/k1.txt");
});

test("newEntryId: unique in the same millisecond", () => {
  const id = newEntryId(1000, []);
  assert.equal(newEntryId(1000, [{ id }]), `${id}-1`);
  assert.equal(newEntryId(1000, [{ id }, { id: `${id}-1` }]), `${id}-2`);
});

test("parseHistoryIndex: newest first, drops bad entries", () => {
  assert.deepEqual(parseHistoryIndex(null), []);
  assert.deepEqual(parseHistoryIndex("{bad"), []);
  const text = stringifyHistoryIndex("/f", [{ id: "a", at: 1 }, { id: "b", at: 2 }, { id: "../x", at: 3 }, { id: "c" }]);
  assert.deepEqual(parseHistoryIndex(text).map((entry) => entry.id), ["b", "a"]);
});

test("addHistoryEntry: skips same text and big files, trims to the limit (GH-04/GH-05)", () => {
  const first = addHistoryEntry([], "one", 10);
  assert.equal(first.entry.source, "save");
  assert.equal(addHistoryEntry(first.entries, "one", 20), null);
  assert.equal(addHistoryEntry([], "x".repeat(11), 10, { maxBytes: 10 }), null);
  const second = addHistoryEntry(first.entries, "two", 20, { source: "restore", limit: 1 });
  assert.equal(second.entries.length, 1);
  assert.equal(second.entries[0].source, "restore");
  assert.deepEqual(second.dropped, [first.entry.id]);
});

test("mergeTimeline: commits (seconds) and saves (ms), newest first", () => {
  const rows = mergeTimeline([{ hash: "h", at: 5 }], [{ id: "a", at: 6000 }, { id: "b", at: 4000 }]);
  assert.deepEqual(rows.map((row) => row.type), ["local", "commit", "local"]);
  assert.equal(sourceLabel("autosave"), "File Auto Saved");
  assert.equal(sourceLabel("?"), "File Saved");
});

test("filterTimeline: All keeps every row, Commits and Local saves keep one type (G60)", () => {
  const rows = [{ type: "local", entry: {} }, { type: "commit", commit: {} }, { type: "local", entry: {} }];
  assert.equal(filterTimeline(rows, "all"), rows);
  assert.deepEqual(filterTimeline(rows, "commit").map((row) => row.type), ["commit"]);
  assert.deepEqual(filterTimeline(rows, "local").map((row) => row.type), ["local", "local"]);
  assert.equal(filterTimeline(rows, "unknown"), rows);
});
