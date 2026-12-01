import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeSearchHistory, rememberSearch, stepSearchHistory } from "../shared/search-history-core.js";

test("search history normalizes persisted values and moves recent queries first", () => {
  assert.deepEqual(normalizeSearchHistory(["one", 2, "", "two"]), ["one", "two"]);
  assert.deepEqual(rememberSearch(["one", "two"], " two ", 2), ["two", "one"]);
  assert.deepEqual(rememberSearch(["one", "two"], "three", 2), ["three", "one"]);
});

test("search history steps between entries and the empty input", () => {
  const history = ["latest", "older"];
  assert.deepEqual(stepSearchHistory(history, -1, "up"), { index: 0, query: "latest" });
  assert.deepEqual(stepSearchHistory(history, 0, "up"), { index: 1, query: "older" });
  assert.deepEqual(stepSearchHistory(history, 1, "up"), { index: 1, query: "older" });
  assert.deepEqual(stepSearchHistory(history, 0, "down"), { index: -1, query: "" });
});
