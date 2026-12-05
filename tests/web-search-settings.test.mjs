import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { searchOptionsFrom, toggleOption } from "../shared/web-search-settings-core.js";

const read = (rel) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), "utf8");
const fallbackOnly = (_section, _key, fallback) => fallback;
const stored = (values) => (section, key, fallback) => values[`${section}.${key}`] ?? fallback;

test("searchOptionsFrom uses the schema defaults when nothing is stored", () => {
  assert.deepEqual(searchOptionsFrom(fallbackOnly), {
    caseSensitive: false,
    word: false,
    regex: false,
    ignoreFiles: true,
    exclude: {},
  });
});

test("searchOptionsFrom reads the stored search.* values", () => {
  const exclude = { "**/dist": true };
  const options = searchOptionsFrom(stored({
    "search.caseSensitive": true,
    "search.word": true,
    "search.regex": true,
    "search.ignoreFiles": false,
    "search.exclude": exclude,
  }));
  assert.deepEqual(options, { caseSensitive: true, word: true, regex: true, ignoreFiles: false, exclude });
});

test("searchOptionsFrom treats a non-boolean flag as off and a non-object exclude as empty", () => {
  const options = searchOptionsFrom(stored({ "search.caseSensitive": "yes", "search.exclude": ["x"] }));
  assert.equal(options.caseSensitive, false);
  assert.deepEqual(options.exclude, {});
});

test("toggleOption flips one boolean and keeps the other options", () => {
  const start = { caseSensitive: false, word: false, regex: false, ignoreFiles: true, exclude: { "**/dist": true } };
  const next = toggleOption(start, "caseSensitive");
  assert.equal(next.caseSensitive, true);
  assert.deepEqual({ ...next, caseSensitive: false }, start);
  assert.equal(start.caseSensitive, false, "the input is not changed");
  assert.equal(toggleOption(next, "caseSensitive").caseSensitive, false);
});

test("toggleOption rejects a name that is not a search toggle", () => {
  assert.throws(() => toggleOption({ exclude: {} }, "exclude"), TypeError);
  assert.throws(() => toggleOption({}, "include"), TypeError);
});

test("the Search view reads and saves search.* through the core", () => {
  const js = read("web/client/views/search.js");
  assert.match(js, /searchOptionsFrom\(settings\.get\)/);
  assert.match(js, /settings\.set\("search", key, options\[key\]\)/);
  assert.match(js, /excludeMap: searchExcludeMap\(settings\.get\("files", "exclude", \{\}\), options\.exclude, options\.ignoreFiles\)/);
});
