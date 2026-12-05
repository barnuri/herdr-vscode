import test from "node:test";
import assert from "node:assert/strict";
import { buildPattern, findMatches, findHighlights, nextMatchIndex, replaceAll, replaceOne, expandTemplate } from "../shared/find-core.js";

const pattern = (query, options) => buildPattern(query, options).pattern;

test("rendered Markdown highlights use source offsets and flag the active match", () => {
  const source = "**foo** and foo";
  const matches = findMatches(source, pattern("foo"));
  assert.deepEqual(findHighlights(matches, 1), [
    { start: 2, end: 5, current: false },
    { start: 12, end: 15, current: true },
  ]);
  assert.deepEqual(findHighlights(matches, -1).map((hit) => hit.current), [false, false]);
});

test("literal, case and word options", () => {
  assert.equal(findMatches("Foo foo foobar", pattern("foo")).length, 3);
  assert.equal(findMatches("Foo foo foobar", pattern("foo", { caseSensitive: true })).length, 2);
  assert.equal(findMatches("Foo foo foobar", pattern("foo", { word: true })).length, 2);
  assert.equal(findMatches("a.b axb", pattern("a.b")).length, 1);
  assert.equal(findMatches("a.b axb", pattern("a.b", { regex: true })).length, 2);
});

test("invalid regex reports an error", () => {
  assert.ok(buildPattern("(", { regex: true }).error);
});

test("next and previous wrap", () => {
  const matches = findMatches("a a a", pattern("a"));
  assert.equal(nextMatchIndex(matches, 0), 0);
  assert.equal(nextMatchIndex(matches, 1), 1);
  assert.equal(nextMatchIndex(matches, 5), 0);
  assert.equal(nextMatchIndex(matches, 2, true), 0);
  assert.equal(nextMatchIndex(matches, 0, true), 2);
});

test("replace with capture groups", () => {
  const regex = pattern("(\\w+)@(\\w+)", { regex: true });
  assert.deepEqual(replaceAll("a@b c@d", regex, "$2:$1", true), { text: "b:a d:c", count: 2 });
  assert.equal(replaceOne("a@b c@d", regex, 4, 7, "$1", true), "a@b c");
  assert.equal(replaceAll("x.y", pattern("."), "$1", false).text, "x$1y");
});

test("replace all has no match cap", () => {
  const text = "a\n".repeat(25_000);
  assert.deepEqual(replaceAll(text, pattern("a"), "b", false), { text: "b\n".repeat(25_000), count: 25_000 });
  assert.equal(replaceAll(text, pattern("(a)", { regex: true }), "[$1]", true).count, 25_000);
  assert.equal(findMatches(text, pattern("a")).length, 20_000);
});

import { grepArgs, byteToIndex, parseGrep, matchSnippet } from "../shared/search-core.js";

test("expandTemplate follows String.prototype.replace", () => {
  const cases = [
    [/(x)/, "x", "$10|$0|$2|$1"],
    [/(a)(b)(c)(d)(e)(f)(g)(h)(i)(j)(k)/, "abcdefghijk", "$11-$10-$1-$01-$00-$12"],
    [/(?<word>b)/, "abc", "[$<word>][$<none>][$&][$$][$`][$'][$<]"],
    [/b/, "abc", "$<word>|$1|$&"],
  ];
  for (const [regex, text, template] of cases) {
    const found = /** @type {RegExpExecArray} */ (regex.exec(text));
    const replaced = text.replace(regex, template);
    const suffix = text.length - found.index - found[0].length;
    assert.equal(expandTemplate(template, found), replaced.slice(found.index, replaced.length - suffix), template);
  }
});

test("include and exclude patterns become pathspecs", () => {
  const args = grepArgs("x", { include: "*.ts, src/app", exclude: "node_modules, **/dist" });
  const specs = args.slice(args.indexOf("--") + 1);
  assert.deepEqual(specs, [
    ":(glob)**/*.ts", ":(glob)**/*.ts/**", ":(glob)src/app", ":(glob)src/app/**",
    ":(exclude,glob)**/node_modules", ":(exclude,glob)**/node_modules/**", ":(exclude,glob)**/dist", ":(exclude,glob)**/dist/**",
  ]);
  assert.ok(grepArgs("x", { ignoreFiles: false }).includes("--no-exclude-standard"));
});

test("git grep byte columns map to string indexes", () => {
  assert.equal(byteToIndex("aéb", 3), 2);
  assert.equal(byteToIndex("abc", 2), 2);
});

test("parseGrep turns byte columns into string columns on non-ASCII lines", () => {
  const lines = ["héllo world", "😀 world", "日本語 world", "plain world"];
  const stdout = lines.map((text, index) => `a.ts:${index + 1}:${Buffer.byteLength(text.slice(0, text.indexOf("world"))) + 1}:${text}`).join("\n");
  const { files } = parseGrep(stdout);
  for (const match of files[0].matches) {
    assert.equal(match.col, match.text.indexOf("world") + 1);
    assert.equal(matchSnippet(match.text, match.col, 5).hit, "world");
  }
});

test("preserve case replace keeps each match's case (ED-20)", () => {
  const p = pattern("foo");
  assert.equal(replaceAll("foo Foo FOO", p, "bar", false, { preserveCase: true }).text, "bar Bar BAR");
  assert.equal(replaceOne("x Foo", p, 2, 5, "bar", false, { preserveCase: true }), "x Bar");
  assert.equal(replaceOne("x Foo", p, 2, 5, "bar", false), "x bar");
});

test("Find in Selection limits matches and Replace All to the range", () => {
  const text = "a a a a a";
  const range = { start: 2, end: 7 };
  assert.deepEqual(findMatches(text, pattern("a"), undefined, range), [{ start: 2, end: 3 }, { start: 4, end: 5 }, { start: 6, end: 7 }]);
  assert.equal(findMatches(text, pattern("a"), undefined, null).length, 5);
  assert.deepEqual(replaceAll(text, pattern("a"), "bb", false, { range }), { text: "a bb bb bb a", count: 3, range: { start: 2, end: 10 } });
  assert.deepEqual(replaceAll(text, pattern("z"), "bb", false, { range }), { text, count: 0, range });
});

test("Find in Selection drops a match that crosses the range end and keeps outside context", () => {
  assert.equal(findMatches("foo foobar", pattern("foo"), undefined, { start: 0, end: 6 }).length, 1);
  assert.equal(findMatches("xfoo foo", pattern("foo", { word: true }), undefined, { start: 1, end: 8 }).length, 1);
  assert.equal(replaceAll("one\ntwo\none", pattern("^one$", { regex: true }), "1", true, { range: { start: 0, end: 4 } }).text, "1\ntwo\none");
});
