import { test } from "node:test";
import assert from "node:assert/strict";
import {
  detectIndent, resolveIndent, convertIndentation, indentLabel, clampTabSize, applyIndentAction, tabSizeRows,
  languageModeOf, languageModeById, languagePickRows, LANGUAGE_MODES, activeEditorKey, editorFileKey, editorPosition, withStatusEntry, MAX_STATUS_ENTRIES,
} from "../shared/editor-status-core.js";

const lines = (...rows) => rows.join("\n");

test("Untitled status uses the focused pane and its buffer ID, not its display name", () => {
  const mod = "herdr-vscode-files";
  const value = { root: "/r", rel: "Untitled-1", untitled: true, bufferId: "draft-a" };
  const input = { focus: { tab: "t1", pane: "editor" }, kept: { t1: { mod, value } }, views: {}, panes: [{ tab: "t1", pane: "editor", mod }], mod };
  assert.equal(activeEditorKey(input), "untitled:draft-a");
  assert.equal(activeEditorKey({ ...input, focus: { tab: "t1", pane: "terminal" } }), null);
  assert.equal(editorFileKey({ ...value, untitled: false }), "|/r/Untitled-1");
});

test("editorPosition reports UTF-16 line, column and selection length", () => {
  assert.deepEqual(editorPosition("one\ntwo", { start: 6, end: 7 }), { line: 2, column: 3, selected: 1 });
  assert.deepEqual(editorPosition("😀\n", { start: 99, end: -2 }), { line: 2, column: 1, selected: 3 });
});

test("detectIndent finds 2 and 4 spaces", () => {
  assert.deepEqual(detectIndent(lines("a {", "  b {", "    c", "  }", "}")), { insertSpaces: true, tabSize: 2 });
  assert.deepEqual(detectIndent(lines("a {", "    b {", "        c", "    }", "}")), { insertSpaces: true, tabSize: 4 });
});

test("detectIndent finds tabs and keeps the default size for them", () => {
  assert.deepEqual(detectIndent(lines("a {", "\tb {", "\t\tc", "\t}", "}"), { tabSize: 8, insertSpaces: true }), { insertSpaces: false, tabSize: 8 });
});

test("detectIndent keeps the defaults for a flat file", () => {
  assert.deepEqual(detectIndent("one\ntwo\n", { tabSize: 3, insertSpaces: false }), { insertSpaces: false, tabSize: 3 });
  assert.deepEqual(detectIndent(""), { insertSpaces: true, tabSize: 4 });
});

test("detectIndent prefers 2 when 2-steps are common next to 4-steps, like VS Code", () => {
  const text = lines("a", "  b", "    c", "  d", "e", "    f", "g", "  h", "i");
  assert.equal(detectIndent(text).tabSize, 2);
});

test("detectIndent ignores CRLF and comma alignment", () => {
  assert.deepEqual(detectIndent("a {\r\n    b\r\n}\r\n"), { insertSpaces: true, tabSize: 4 });
  const aligned = lines("f(a,", "  b)", "x {", "    y", "}", "z {", "    w", "}");
  assert.equal(detectIndent(aligned).tabSize, 4);
});

test("resolveIndent: a pick wins, detection can be off", () => {
  const text = lines("a", "  b");
  assert.deepEqual(resolveIndent(text, { tabSize: 4, insertSpaces: true }), { insertSpaces: true, tabSize: 2 });
  assert.deepEqual(resolveIndent(text, { tabSize: 4, insertSpaces: true, detect: false }), { insertSpaces: true, tabSize: 4 });
  assert.deepEqual(resolveIndent(text, { tabSize: 4 }, { insertSpaces: false, tabSize: 8 }), { insertSpaces: false, tabSize: 8 });
  assert.deepEqual(resolveIndent(text, { tabSize: 4 }, { tabSize: 6 }), { insertSpaces: true, tabSize: 6 });
});

test("convertIndentation keeps the visible width of leading whitespace only", () => {
  assert.equal(convertIndentation("\tif (x) {\n\t\ty\t= 1\n\t}\n", { toSpaces: true, tabSize: 4 }), "    if (x) {\n        y\t= 1\n    }\n");
  assert.equal(convertIndentation("    a\n      b\n  \tc\n", { toSpaces: false, tabSize: 4 }), "\ta\n\t  b\n\tc\n");
  assert.equal(convertIndentation("a\r\n  b\r\n", { toSpaces: false, tabSize: 2 }), "a\r\n\tb\r\n");
});

test("indentLabel and clampTabSize", () => {
  assert.equal(indentLabel({ insertSpaces: true, tabSize: 4 }), "Spaces: 4");
  assert.equal(indentLabel({ insertSpaces: false, tabSize: 8 }), "Tab Size: 8");
  assert.equal(clampTabSize(0), 4);
  assert.equal(clampTabSize(40), 16);
  assert.equal(clampTabSize("x", 2), 2);
});

test("applyIndentAction maps VS Code's indentation actions", () => {
  const current = { insertSpaces: true, tabSize: 2 };
  assert.deepEqual(applyIndentAction("indentUsingTabs", current, 8), { picked: { insertSpaces: false, tabSize: 8 }, convert: null });
  assert.deepEqual(applyIndentAction("indentUsingSpaces", current, 4), { picked: { insertSpaces: true, tabSize: 4 }, convert: null });
  assert.deepEqual(applyIndentAction("changeTabDisplaySize", current, 3), { picked: { insertSpaces: true, tabSize: 3 }, convert: null });
  assert.deepEqual(applyIndentAction("detectIndentation", current), { picked: null, convert: null });
  assert.deepEqual(applyIndentAction("indentationToTabs", current), { picked: { insertSpaces: false, tabSize: 2 }, convert: { toSpaces: false, tabSize: 2 } });
  assert.deepEqual(tabSizeRows(2).filter((row) => row.current).map((row) => row.id), ["2"]);
});

test("languageModeOf mirrors VS Code's ids", () => {
  assert.equal(languageModeOf("src/a.ts").id, "typescript");
  assert.equal(languageModeOf("a.tsx").name, "TypeScript JSX");
  assert.equal(languageModeOf("Makefile").id, "makefile");
  assert.equal(languageModeOf("Dockerfile.dev").id, "dockerfile");
  assert.equal(languageModeOf(".env.local").id, "dotenv");
  assert.equal(languageModeOf(".gitignore").id, "ignore");
  assert.equal(languageModeOf("README").id, "plaintext");
  assert.equal(languageModeById("python")?.name, "Python");
  assert.equal(languageModeById("nope"), null);
  assert.equal(new Set(LANGUAGE_MODES.map((mode) => mode.id)).size, LANGUAGE_MODES.length);
});

test("languagePickRows: Auto Detect first, sorted, filtered, current marked", () => {
  const rows = languagePickRows({ current: "go" });
  assert.equal(rows[0].label, "Auto Detect");
  assert.equal(rows.find((row) => row.current)?.id, "go");
  const names = rows.slice(1).map((row) => row.label);
  assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b)));
  assert.deepEqual(languagePickRows({ filter: "shellscr" }).map((row) => row.id), ["shellscript"]);
  assert.ok(languagePickRows({ filter: "JSON" }).length >= 2);
});

test("activeEditorKey resolves kept and preview file tabs only", () => {
  const mod = "herdr-vscode-files";
  const file = { root: "/r", rel: "a.js" };
  const base = { kept: {}, panes: [{ tab: "t1", mod }, { tab: "t2" }], views: { s1: file }, mod };
  assert.equal(activeEditorKey({ ...base, focus: { space: "s1", tab: "t1" } }), editorFileKey(file));
  assert.equal(activeEditorKey({ ...base, focus: { space: "s1", tab: "t2" } }), null);
  assert.equal(activeEditorKey({ ...base, focus: null }), null);
  const kept = { t3: { mod, value: { root: "/r", rel: "b.js", on: "vps" } } };
  assert.equal(activeEditorKey({ ...base, kept, focus: { space: "s1", tab: "t3" } }), "vps|/r/b.js");
  assert.equal(activeEditorKey({ ...base, kept: { t1: { mod: "herdr-vscode-changes", value: file } }, focus: { space: "s1", tab: "t1" } }), null);
});

test("withStatusEntry keeps the most recent entries", () => {
  let all = {};
  for (let i = 0; i < MAX_STATUS_ENTRIES + 5; i++) {
    all = withStatusEntry(all, `k${i}`, { at: i });
  }
  assert.equal(Object.keys(all).length, MAX_STATUS_ENTRIES);
  assert.ok(all[`k${MAX_STATUS_ENTRIES + 4}`]);
  assert.ok(!all.k0);
});
