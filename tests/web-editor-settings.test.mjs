import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { editorSettings, editorStyle, lineAtOffset, styleVars, tabInsertion } from "../shared/web-editor-settings-core.js";

const read = (rel) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), "utf8");

// A fake host.settings.get: `editor` holds editor.* values; a missing or null value gives the fallback, as the web host does.
const fakeGet = (editor = {}) => (section, key, fallback) => (section === "editor" ? editor[key] : undefined) ?? fallback;

test("defaults: JetBrains Mono 14px, line height 1.55, tab size 4, no wrap, line numbers on", () => {
  const style = editorStyle(fakeGet());
  assert.match(style["--code-font"], /^JetBrains Mono, /);
  assert.equal(style["--code-size"], "14px");
  assert.equal(style["--code-line"], "21.7px");
  assert.equal(style["--tab-size"], "4");
  assert.equal(style.wrap, false);
  assert.equal(style.lineNumbers, "on");
  assert.deepEqual(style.indent, { insertSpaces: true, tabSize: 4 });
});

test("stored values are used", () => {
  const style = editorStyle(fakeGet({ fontFamily: "Fira Code", fontSize: 18, lineHeight: 2, tabSize: 8, wordWrap: true, lineNumbers: "off" }));
  assert.match(style["--code-font"], /^Fira Code, /);
  assert.equal(style["--code-size"], "18px");
  assert.equal(style["--code-line"], "36px");
  assert.equal(style["--tab-size"], "8");
  assert.equal(style.wrap, true);
  assert.equal(style.lineNumbers, "off");
  assert.equal(style.linePx, 36);
});

test("relative and interval line numbers show absolute numbers", () => {
  assert.equal(editorSettings(fakeGet({ lineNumbers: "relative" })).lineNumbers, "on");
  assert.equal(editorSettings(fakeGet({ lineNumbers: "interval" })).lineNumbers, "on");
});

test("out of range values are clamped and bad values fall back", () => {
  const style = editorSettings(fakeGet({ fontSize: 500, lineHeight: 9, tabSize: 99 }));
  assert.equal(style.fontSize, 100);
  assert.equal(style.lineHeight, 3);
  assert.equal(style.tabSize, 16);
  const bad = editorSettings(fakeGet({ fontSize: "x", lineHeight: -1, tabSize: 0, fontFamily: "  " }));
  assert.deepEqual([bad.fontSize, bad.lineHeight, bad.tabSize, bad.fontFamily], [14, 1.55, 4, "JetBrains Mono"]);
});

test("indentation detection sets the tab size and tabs or spaces when editor.detectIndentation is on", () => {
  const twoSpaces = "a:\n  b:\n    c: 1\n  d: 2\n  e:\n    f: 3\n";
  const style = editorStyle(fakeGet(), twoSpaces);
  assert.equal(style["--tab-size"], "2");
  assert.deepEqual(style.indent, { insertSpaces: true, tabSize: 2 });
  const tabs = "a {\n\tb;\n\tc {\n\t\td;\n\t}\n}\n";
  assert.equal(editorStyle(fakeGet(), tabs).indent.insertSpaces, false);
});

test("detectIndentation off keeps the settings", () => {
  const twoSpaces = "a:\n  b:\n    c: 1\n  d: 2\n";
  const style = editorStyle(fakeGet({ detectIndentation: false, tabSize: 3, insertSpaces: false }), twoSpaces);
  assert.deepEqual(style.indent, { insertSpaces: false, tabSize: 3 });
  assert.equal(style["--tab-size"], "3");
});

test("styleVars lists only the CSS custom properties", () => {
  const names = styleVars(editorStyle(fakeGet())).map(([name]) => name);
  assert.deepEqual(names, ["--code-font", "--code-size", "--code-line", "--tab-size"]);
});

test("Tab inserts spaces up to the next tab stop, or a tab character", () => {
  assert.equal(tabInsertion("abc", 3, { tabSize: 4, insertSpaces: true }), " ");
  assert.equal(tabInsertion("x\n", 2, { tabSize: 4, insertSpaces: true }), "    ");
  assert.equal(tabInsertion("x\nab", 4, { tabSize: 2, insertSpaces: true }), "  ");
  assert.equal(tabInsertion("abc", 3, { tabSize: 4, insertSpaces: false }), "\t");
});

test("lineAtOffset is 1-based", () => {
  assert.equal(lineAtOffset("a\nb\nc", 0), 1);
  assert.equal(lineAtOffset("a\nb\nc", 4), 3);
});

test("views.css reads the code look from the variables, not hardcoded values", () => {
  const css = read("web/client/views/views.css");
  assert.doesNotMatch(css, /13px\/20px/);
  assert.doesNotMatch(css, /tab-size:\s*4/);
  assert.match(css, /font:\s*var\(--code-size[^)]*\)\/var\(--code-line/);
  assert.equal((css.match(/tab-size: var\(--tab-size/g) ?? []).length, 2);
  assert.match(css, /\.code-wrap[^{]*\{[^}]*pre-wrap/);
});

test("files.js applies the look, re-applies on the settings event and passes the cursor line to save", () => {
  const source = read("web/client/views/files.js");
  assert.match(source, /settings\.on\?\.\(/);
  assert.match(source, /unsubscribeSettings\?\.\(\)/);
  assert.match(source, /tabInsertion\(/);
  assert.match(source, /activeLine:\s*focused \? lineAtOffset/);
});
