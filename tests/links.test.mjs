import { test } from "node:test";
import assert from "node:assert/strict";
import { findPathLinks, isMarkdownFragment, nativeFileTarget, parseLinkTarget, pathCandidates, splitRoot, parentDirs, splitRunsAtLinks } from "../shared/links-core.js";

const found = (text) => findPathLinks(text).map(({ path, line, col }) => [path, line, col]);

test("findPathLinks: paths with positions", () => {
  assert.deepEqual(found("error in src/a.ts:12:3 here"), [["src/a.ts", 12, 3]]);
  assert.deepEqual(found("see ./x.md"), [["./x.md", null, null]]);
  assert.deepEqual(found("open ~/f"), [["~/f", null, null]]);
  assert.deepEqual(found("/abs/p (line 4)"), [["/abs/p", 4, null]]);
  assert.deepEqual(found("a/b.go#L7"), [["a/b.go", 7, null]]);
  assert.deepEqual(found("../up/c.rs:9"), [["../up/c.rs", 9, null]]);
  assert.deepEqual(found("Read README.md."), [["README.md", null, null]]);
  assert.deepEqual(found("src/a.ts(12, 3): error; b.rs(0,2)"), [["src/a.ts", 12, 3], ["b.rs", null, null]]);
  assert.equal(findPathLinks("a.ts(12,3): error")[0].end, "a.ts(12,3)".length);
});

test("native paths are authoritative and only verified local absolute paths qualify", () => {
  const source = { machine: null, space: "source" };
  const link = { kind: "file", raw: "x.ts:5:9", path: "/r/x.ts:5:9" };
  assert.deepEqual(nativeFileTarget({ link, source }), { path: link.path, space: "source", line: null, col: null });
  assert.deepEqual(nativeFileTarget({ link: { ...link, line: 5, column: 9 }, source }), { path: link.path, space: "source", line: 5, col: 9 });
  assert.deepEqual(nativeFileTarget({ link: { ...link, line: 0, column: 9 }, source }), { path: link.path, space: "source", line: null, col: null });
  assert.equal(nativeFileTarget({ link: { ...link, path: null, line: 5 }, source }), null);
  assert.equal(nativeFileTarget({ link, source: { ...source, machine: "remote" } }), null);
  assert.equal(nativeFileTarget({ link: { kind: "url", raw: "https://x", url: "https://x" }, source }), null);
});

test("findPathLinks: trailing punctuation, URLs and noise", () => {
  assert.deepEqual(found("(see src/x.ts), then"), [["src/x.ts", null, null]]);
  assert.deepEqual(found('"lib/y.js";'), [["lib/y.js", null, null]]);
  assert.deepEqual(found("https://github.com/a/b.ts and http://x.io/p"), []);
  assert.deepEqual(found("www.example.com/a.md"), []);
  assert.deepEqual(found("ratio 1.5 and 3/4 and v1.2"), []);
  assert.deepEqual(found("user@host.com"), []);
  const [link] = findPathLinks("at src/a.ts:12:3!");
  assert.equal("at src/a.ts:12:3!".slice(link.start, link.end), "src/a.ts:12:3");
});

test("parseLinkTarget: local markdown targets", () => {
  assert.deepEqual(parseLinkTarget("docs/a.md"), { path: "docs/a.md", line: null, col: null });
  assert.deepEqual(parseLinkTarget("./src/x.ts#L12"), { path: "./src/x.ts", line: 12, col: null });
  assert.deepEqual(parseLinkTarget("src/x.ts:4:2"), { path: "src/x.ts", line: 4, col: 2 });
  assert.deepEqual(parseLinkTarget("x.ts:4:2"), { path: "x.ts", line: 4, col: 2 });
  assert.deepEqual(parseLinkTarget("x.ts(4,2)"), { path: "x.ts", line: 4, col: 2 });
  assert.deepEqual(parseLinkTarget("./x.ts:6:3#L9"), { path: "./x.ts", line: 9, col: null });
  assert.deepEqual(parseLinkTarget("my%20file.md#intro"), { path: "my file.md", line: null, col: null });
  assert.deepEqual(parseLinkTarget("file:///etc/hosts"), { path: "/etc/hosts", line: null, col: null });
  assert.equal(parseLinkTarget("https://x.io/a.md"), null);
  assert.equal(parseLinkTarget("#section"), null);
  assert.equal(parseLinkTarget("mailto:a@b.c"), null);
  assert.equal(isMarkdownFragment(" <#section> "), true);
  assert.equal(isMarkdownFragment("x.md#section"), false);
});

test("pathCandidates resolve against the file folder, then the repo root", () => {
  const where = { fileDir: "/r/docs", root: "/r", home: "/Users/me" };
  assert.deepEqual(pathCandidates("src/a.ts", where), ["/r/docs/src/a.ts", "/r/src/a.ts"]);
  assert.deepEqual(pathCandidates("./x.md", where), ["/r/docs/x.md"]);
  assert.deepEqual(pathCandidates("../y.md", where), ["/r/y.md"]);
  assert.deepEqual(pathCandidates("~/f", where), ["/Users/me/f"]);
  assert.deepEqual(pathCandidates("/abs/p", where), ["/abs/p"]);
  assert.deepEqual(pathCandidates("a.ts", { root: "/r" }), ["/r/a.ts"]);
});

test("splitRoot, parentDirs and splitRunsAtLinks", () => {
  assert.deepEqual(splitRoot("/r/sub/a.ts", ["/r", "/r/sub"]), { root: "/r/sub", rel: "a.ts" });
  assert.deepEqual(splitRoot("/x/y.ts", ["/r"]), { root: "/x", rel: "y.ts" });
  assert.deepEqual(parentDirs("a/b/c.ts"), ["a", "a/b"]);
  const link = { start: 3, end: 7 };
  assert.deepEqual(splitRunsAtLinks([{ text: "ab cd", kind: "k" }, { text: "ef g", kind: null }], [link]),
    [{ text: "ab ", kind: "k" }, { text: "cd", kind: "k", link }, { text: "ef", kind: null, link }, { text: " g", kind: null }]);
});

test("parseLinkTarget: a stray % does not throw", () => {
  assert.equal(parseLinkTarget("https://example.com/?q=100%"), null);
  assert.deepEqual(parseLinkTarget("notes/50%.md"), { path: "notes/50%.md", line: null, col: null });
});

test("findPathLinks: long lines stay fast and keep paths before the scan limit", () => {
  const shapes = (suffix) => [
    `${"x".repeat(50_000)}${suffix}`,
    `/${"x".repeat(50_000)}${suffix}`,
    `${"a.b".repeat(20_000)}${suffix}`,
    `see src/a.ts:3 ${"x".repeat(50_000)}${suffix}`,
  ];
  // One cold sample is at the mercy of GC and scheduler spikes (it has been seen at ~60 ms).
  // Warm the regexes and JIT, then keep the fastest of several distinct inputs per shape: a
  // quadratic scan stays slow on every try, while a single spike no longer fails the run.
  for (const line of shapes("-warm")) {
    findPathLinks(line);
  }
  for (const shape of [0, 1, 2, 3]) {
    let best = Infinity;
    for (let sample = 0; sample < 5; sample++) {
      const started = performance.now();
      findPathLinks(shapes(`-${shape}-${sample}`)[shape]);
      best = Math.min(best, performance.now() - started);
    }
    assert.ok(best < 50, `long line shape ${shape} took ${best.toFixed(1)}ms`);
  }
  assert.deepEqual(found(`see src/a.ts:3 ${"x".repeat(50_000)}`), [["src/a.ts", 3, null]]);
  assert.deepEqual(found(`${" ".repeat(1995)}src/long/path.ts`), []);
});

test("findPathLinks: non-ASCII text around paths", () => {
  assert.deepEqual(found("é src/a.ts 😀 b/c.md"), [["src/a.ts", null, null], ["b/c.md", null, null]]);
  assert.deepEqual(found("a=src/x.ts"), [["a=src/x.ts", null, null]]);
});
