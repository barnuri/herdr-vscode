import { test } from "node:test";
import assert from "node:assert/strict";
import { compactChain, problemMarks } from "../shared/tree-core.js";
import { isMultiline, rgArgs, parseRgJson, openEditorPaths, filePathspecs, dismissSearchResult, searchEditorText } from "../shared/search-core.js";

test("compact folders: a chain stops at a folder that is not loaded, or holds more than one folder", () => {
  const loaded = {
    a: [{ name: "b", dir: true }],
    "a/b": [{ name: "c", dir: true }],
    "a/b/c": [{ name: "x.js", dir: false }, { name: "d", dir: true }],
    e: [{ name: "f", dir: true }],
  };
  const listing = (/** @type {string} */ rel) => /** @type {any} */ (loaded)[rel];
  assert.equal(compactChain("a", listing), "a/b/c");
  assert.equal(compactChain("e", listing), "e/f");
  assert.equal(compactChain("a/b/c", listing), "a/b/c");
});

test("problem marks: files get their count, folders the worst level and the sum", () => {
  const marks = problemMarks({
    "/repo": { items: [
      { rel: "src/a.ts", level: "error" },
      { rel: "src/a.ts", level: "warning" },
      { rel: "src/lib/b.ts", level: "warning" },
    ] },
    "/other/": { items: [{ rel: "c.js", level: "warning" }, { rel: "", level: "error" }] },
    "/bad": null,
  });
  assert.deepEqual(marks.get("/repo/src/a.ts"), { level: "error", count: 2 });
  assert.deepEqual(marks.get("/repo/src/lib/b.ts"), { level: "warning", count: 1 });
  assert.deepEqual(marks.get("/repo/src/lib"), { level: "warning", count: 1 });
  assert.deepEqual(marks.get("/repo/src"), { level: "error", count: 3 });
  assert.deepEqual(marks.get("/repo"), { level: "error", count: 3 });
  assert.deepEqual(marks.get("/other/c.js"), { level: "warning", count: 1 });
  assert.equal(marks.has("/"), false);
  assert.equal(problemMarks(null).size, 0);
});

test("multiline search: a newline, or \\n in a regex, switches to ripgrep", () => {
  assert.equal(isMultiline("foo\nbar", false), true);
  assert.equal(isMultiline("foo\\nbar", true), true);
  assert.equal(isMultiline("foo\\nbar", false), false);
  assert.equal(isMultiline("foo", true), false);
});

test("multiline search: rg arguments carry the options and the globs", () => {
  assert.deepEqual(rgArgs("a\\nb", { regex: true, caseSensitive: true, word: true, include: "src/, *.ts", exclude: "dist", ignoreFiles: false }), [
    "--json", "-U", "--hidden", "-g", "!.git", "-s", "-w", "--no-ignore",
    "-g", "**/src", "-g", "**/src/**", "-g", "**/*.ts", "-g", "**/*.ts/**",
    "-g", "!**/dist", "-g", "!**/dist/**",
    "-e", "a\\nb", "--", ".",
  ]);
  assert.deepEqual(rgArgs("x\ny"), ["--json", "-U", "--hidden", "-g", "!.git", "-i", "-F", "-e", "x\ny", "--", "."]);
});

// Real `rg --json -U` lines (ripgrep 15.1).
const RG_OUTPUT = [
  '{"type":"begin","data":{"path":{"text":"./src/x.js"}}}',
  '{"type":"match","data":{"path":{"text":"./src/x.js"},"lines":{"text":"function foo() {\\n  return 2;\\n"},"line_number":2,"absolute_offset":13,"submatches":[{"match":{"text":"{\\n  return"},"start":15,"end":25}]}}',
  '{"type":"match","data":{"path":{"text":"./src/x.js"},"lines":{"text":"  return 2;\\n}\\n"},"line_number":3,"absolute_offset":30,"submatches":[{"match":{"text":"2;\\n}"},"start":9,"end":13}]}}',
  '{"type":"match","data":{"path":{"text":"./src/x.js"},"lines":{"text":"é foo() {\\n"},"line_number":5,"absolute_offset":44,"submatches":[{"match":{"text":"foo() {\\n"},"start":3,"end":11}]}}',
  '{"type":"end","data":{"path":{"text":"./src/x.js"}}}',
  '{"type":"summary","data":{}}',
].join("\n");

test("multiline search: rg --json output becomes files and matches at their first line", () => {
  const result = parseRgJson(RG_OUTPUT);
  assert.equal(result.total, 3);
  assert.equal(result.truncated, false);
  assert.equal(result.files.length, 1);
  assert.equal(result.files[0].rel, "src/x.js");
  assert.deepEqual(result.files[0].matches, [
    { line: 2, col: 16, text: "function foo() {", len: 1 },
    { line: 3, col: 10, text: "  return 2;", len: 2 },
    { line: 5, col: 3, text: "é foo() {", len: 7 },
  ]);
  const capped = parseRgJson(RG_OUTPUT, { maxMatches: 2 });
  assert.equal(capped.total, 2);
  assert.equal(capped.truncated, true);
});

test("Search scopes: open editors map to their roots, dedupe, and literal git pathspecs", () => {
  const roots = [{ path: "/r/a", name: "a" }, { path: "/r/b", name: "b" }];
  const scopes = openEditorPaths(roots, [
    { root: "/r/a", rel: "src/x.js" },
    { root: "/r/a/", rel: "src/x.js" },
    { root: "/r/a", rel: "literal[1].txt" },
    { root: "/outside", rel: "skip.js" },
  ]);
  assert.deepEqual(scopes, [
    { root: roots[0], paths: ["src/x.js", "literal[1].txt"] },
    { root: roots[1], paths: [] },
  ]);
  assert.deepEqual(filePathspecs(scopes[0].paths), [":(literal)src/x.js", ":(literal)literal[1].txt"]);
  assert.deepEqual(rgArgs("needle", { paths: scopes[0].paths }), [
    "--json", "-U", "--hidden", "-g", "!.git", "-i", "-F", "-e", "needle", "--", "src/x.js", "literal[1].txt",
  ]);
});

const SEARCH_RESULT = {
  q: "needle",
  opts: { caseSensitive: false, word: false, regex: false },
  groups: [
    { root: { path: "/r", name: "r" }, files: [
      { rel: "a.js", matches: [{ line: 2, col: 1, text: "needle one" }, { line: 4, col: 3, text: "x needle" }] },
      { rel: "b.js", matches: [{ line: 7, col: 1, text: "needle two" }] },
    ], total: 3, truncated: false },
  ],
  total: 3,
  files: 2,
  truncated: false,
};

test("Search dismiss: removing a match, then its file, recalculates the result", () => {
  const one = dismissSearchResult(SEARCH_RESULT, "/r", "a.js", 2, 1);
  assert.equal(one.total, 2);
  assert.equal(one.files, 2);
  assert.deepEqual(one.groups[0].files[0].matches, [{ line: 4, col: 3, text: "x needle" }]);
  const file = dismissSearchResult(one, "/r", "a.js");
  assert.equal(file.total, 1);
  assert.equal(file.files, 1);
  assert.equal(file.groups[0].files[0].rel, "b.js");
  assert.equal(SEARCH_RESULT.total, 3);
});

test("Search Editor: serializes the current result as a persistent text document", () => {
  assert.equal(searchEditorText(SEARCH_RESULT), [
    "Search: needle",
    "",
    "3 results in 2 files",
    "",
    "a.js:",
    "  2:1  needle one",
    "  4:3  x needle",
    "",
    "b.js:",
    "  7:1  needle two",
    "",
  ].join("\n"));
});

test("Files tree ops: local entries get the Explorer's file commands, remote ones none", async () => {
  const { treeOpItems } = await import("../shared/fileops-core.js");
  const file = treeOpItems({ root: "/r", rel: "src/a.js", dir: false }, { path: "/x/b.txt" });
  assert.deepEqual(file.map((item) => item.id), ["newfile", "cut", "copyfile", "paste", "rename", "delete"]);
  assert.deepEqual(file[0].dialog, { kind: "newFile", dir: "/r/src" });
  assert.deepEqual(file[3].cmd, { cmd: "paste", folder: "/r/src" });
  assert.equal(file[3].label, "Paste b.txt");
  assert.deepEqual(file[4].dialog, { kind: "renameFile", path: "/r/src/a.js", name: "a.js" });
  assert.deepEqual(file[5].cmd, { cmd: "delete", paths: ["/r/src/a.js"] });
  const dir = treeOpItems({ root: "/r", rel: "src", dir: true }, null);
  assert.deepEqual(dir.map((item) => item.id), ["newfile", "cut", "copyfile", "rename", "delete"]);
  assert.deepEqual(dir[0].dialog, { kind: "newFile", dir: "/r/src" });
  assert.deepEqual(treeOpItems({ root: "/r", rel: "a", on: "host" }, null), []);
});

test("Open Editors: tab order, no put-away tabs, terminal tabs only when not in the panel", async () => {
  const { openEditorTabs } = await import("../shared/terminal-core.js");
  const space = { tabs: [{ id: "b", index: 2 }, { id: "a", index: 1 }, { id: "s", index: 0, settled: true }, { id: "t", index: 3 }] };
  const panes = [{ tab: "t", terminal: "term-1" }, { tab: "a" }, { tab: "b" }];
  assert.deepEqual(openEditorTabs(space, panes, true).map((tab) => tab.id), ["a", "b"]);
  assert.deepEqual(openEditorTabs(space, panes, false).map((tab) => tab.id), ["a", "b", "t"]);
  assert.deepEqual(openEditorTabs(null, panes, true), []);
});
