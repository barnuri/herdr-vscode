import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { blameRows, findStatus, highlightHtml, isMarkdownPath, lineOfOffset, renderMarkdown, safeUrl, scrollTopForOffset, tokenColorCss } from "../shared/web-editor-core.js";

const read = (rel) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), "utf8");

test("highlightHtml colours tokens and escapes markup (G25)", () => {
  const html = highlightHtml("const a = '<b>'; // hi", "x.js");
  assert.match(html, /<span class="tok-keyword">const<\/span>/);
  assert.match(html, /tok-string/);
  assert.match(html, /tok-comment/);
  assert.ok(!html.includes("<b>"));
  assert.ok(html.endsWith("\n"));
});

test("highlightHtml keeps one output line per source line and marks find matches", () => {
  const text = "let foo = 1;\nfoo();";
  const html = highlightHtml(text, "x.js", [{ start: 4, end: 7 }, { start: 13, end: 16, current: true }]);
  assert.equal(html.split("\n").length, 3);
  assert.match(html, /find-match">foo</);
  assert.match(html, /find-current">foo</);
  // text content is unchanged by marks
  assert.equal(html.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<"), `${text}\n`);
});

test("highlightHtml splits a mark that spans two tokens", () => {
  const html = highlightHtml("const x", "x.js", [{ start: 3, end: 7 }]);
  assert.equal(html.replace(/<[^>]+>/g, ""), "const x\n");
  assert.equal((html.match(/find-match/g) ?? []).length, 3);
});

test("a very large file is not lexed", () => {
  const html = highlightHtml(`${"const a = 1;\n".repeat(30000)}`, "x.js");
  assert.ok(!html.includes("tok-keyword"));
});

test("tokenColorCss lists the token colours", () => {
  assert.match(tokenColorCss("#1f1f1f"), /--tok-keyword: #569cd6;/);
  assert.match(tokenColorCss("#nope"), /--tok-string:/);
});

test("lineOfOffset and scrollTopForOffset", () => {
  assert.equal(lineOfOffset("a\nb\nc", 4), 2);
  assert.equal(lineOfOffset("a\nb\nc", 0), 0);
  assert.equal(scrollTopForOffset("a\n".repeat(100), 100, 200), 900);
  assert.equal(scrollTopForOffset("a\nb", 0, 400), 0);
});

test("findStatus", () => {
  assert.equal(findStatus(5, 2, "x"), "3 of 5");
  assert.equal(findStatus(0, -1, "x"), "No results");
  assert.equal(findStatus(0, -1, ""), "");
  assert.equal(findStatus(0, -1, "(", "bad"), "Invalid pattern");
});

test("blameRows has one row per line and labels uncommitted lines", () => {
  const entries = [
    { line: 1, sha: "a".repeat(40), author: "Ann", time: 1000, summary: "first", boundary: false },
    { line: 2, sha: "0".repeat(40), author: "Not Committed Yet", time: 2000, summary: "", boundary: false },
  ];
  const rows = blameRows(entries, 3, 1000 * 1000 + 3 * 86400 * 1000);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].text, "Ann · 3d");
  assert.match(rows[0].title, /Ann/);
  assert.equal(rows[1].text, "You · now");
  assert.equal(rows[2].text, "");
});

test("renderMarkdown renders blocks and inline marks", () => {
  const html = renderMarkdown("# Title\n\nSome **bold** and `code <x>` and *it*.\n\n- a\n- b\n  - c\n\n1. one\n2. two\n\n> quote\n\n---\n\n```js\nlet a = <1>;\n```\n\n| h1 | h2 |\n| -- | -- |\n| x | y |\n\n- [x] done");
  assert.match(html, /<h1>Title<\/h1>/);
  assert.match(html, /<strong>bold<\/strong>/);
  assert.match(html, /<code>code &lt;x&gt;<\/code>/);
  assert.match(html, /<em>it<\/em>/);
  assert.match(html, /<ul><li>a<\/li><li>b<ul><li>c<\/li><\/ul><\/li><\/ul>/);
  assert.match(html, /<ol><li>one<\/li><li>two<\/li><\/ol>/);
  assert.match(html, /<blockquote><p>quote<\/p><\/blockquote>/);
  assert.match(html, /<hr>/);
  assert.match(html, /<pre class="md-code"><code>let a = &lt;1&gt;;<\/code><\/pre>/);
  assert.match(html, /<th>h1<\/th>/);
  assert.match(html, /<td>y<\/td>/);
  assert.match(html, /<input type="checkbox" disabled checked>/);
});

test("renderMarkdown never lets markup or script URLs through", () => {
  const html = renderMarkdown("<script>alert(1)</script>\n\n[x](javascript:alert(1)) [ok](https://a.b/c) <img src=x onerror=1>");
  assert.ok(!html.includes("<script"));
  assert.ok(!html.includes("<img"));
  assert.ok(!html.includes("javascript:"));
  assert.match(html, /<a href="https:\/\/a\.b\/c"/);
  assert.equal(safeUrl("data:text/html,x"), null);
  assert.equal(safeUrl("./docs/a.md"), null);
  assert.equal(safeUrl("mailto:a@b.c"), "mailto:a@b.c");
});

test("isMarkdownPath", () => {
  assert.ok(isMarkdownPath("a/README.md"));
  assert.ok(!isMarkdownPath("a/x.js"));
});

test("files.js wires colours, find, Markdown preview and blame (G25)", () => {
  const js = read("web/client/views/files.js");
  assert.match(js, /highlightHtml\(/);
  assert.match(js, /renderMarkdown\(/);
  assert.match(js, /parseBlame\(/);
  assert.match(js, /buildPattern\(/);
  assert.match(js, /"blame", "--porcelain"/);
  const css = read("web/client/views/views.css");
  assert.match(css, /\.file-highlight/);
  assert.match(css, /\.find-bar/);
  assert.match(css, /\.markdown-preview/);
  assert.match(css, /\.blame-gutter/);
});
