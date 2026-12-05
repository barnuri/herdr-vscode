import { test } from "node:test";
import assert from "node:assert/strict";
import { matchPath, rankFiles, runsOf, parseQuery, symbolsOf, workspaceSymbols, enclosingSymbol, withRecent, withoutMissingRecent, commandLabel, keyLabel, actionToRun, parseFindFiles, rankedFilesFor, currentQuickRow, discoverableFiles, addPaletteCommands } from "../shared/quickopen-core.js";

test("Quick Open discovery filters Git and filesystem paths but does not parse away an exact path", () => {
  const paths = ["dist/a.js", "dist-more/a.js", "pair.js", "only.js", "Bin/a.json"];
  const map = { "**/dist/**": true, "**/[Bb]in": true, "*.js": { when: "$(basename).ts" } };
  const hasSibling = (path) => path === "pair.ts";
  assert.deepEqual(discoverableFiles(paths, map, hasSibling), ["dist-more/a.js", "only.js"]);
  assert.deepEqual(discoverableFiles(parseFindFiles(paths.map((path) => `./${path}`).join("\n")), map, hasSibling), ["dist-more/a.js", "only.js"]);
  assert.deepEqual(discoverableFiles(paths, { ...map, "**/dist/**": false }, hasSibling), ["dist/a.js", "dist-more/a.js", "only.js"]);
  assert.equal(parseQuery("./dist/a.js:2").text, "./dist/a.js");
});

test("Quick Open rejects old rankings and stale rendered rows", () => {
  const first = { key: "file:a.js", line: 2, col: 3 };
  const updated = { ...first, line: 4, col: 5 };
  const rank = { text: "a.js", list: [first] };
  assert.deepEqual(rankedFilesFor(rank, parseQuery("b.js:4:5").text), []);
  assert.deepEqual(rankedFilesFor(rank, parseQuery("a.js:4:5").text), [first]);
  assert.equal(currentQuickRow([first], 0, first, "a.js:4:5", "a.js:2:3"), undefined);
  assert.equal(currentQuickRow([updated], 0, first, "a.js:4:5", "a.js:4:5"), undefined);
  assert.equal(currentQuickRow([first, updated], 1, first, "a.js:4:5", "a.js:4:5"), undefined);
  assert.equal(currentQuickRow([updated], 0, updated, "a.js:4:5", "a.js:4:5"), updated);
});

test("parseFindFiles normalizes paths from the non-git fallback", () => {
  assert.deepEqual(parseFindFiles("./a.js\nfolder/b.js\n\n"), ["a.js", "folder/b.js"]);
});

test("matchPath: positions of the matched letters", () => {
  assert.deepEqual(matchPath("src/app/page.tsx", "page").at, [8, 9, 10, 11]);
  assert.deepEqual(matchPath("src/app/page.tsx", "app").at, [4, 5, 6]);
  const scattered = matchPath("src/components/Card.tsx", "cmcard");
  assert.ok(scattered && scattered.at.length === 6);
  assert.equal(matchPath("a/b.ts", "zz"), null);
});

test("matchPath: words must all match; one may match the repo name", () => {
  assert.ok(matchPath("src/app/page.tsx", "app page"));
  assert.equal(matchPath("src/app/page.tsx", "app nope"), null);
  assert.ok(matchPath("src/app/page.tsx", "web page", "acme-web"));
});

test("rankFiles keeps positions and ranks name hits first", () => {
  const files = ["src/components/Card.tsx", "docs/scorecard.md", "src/app/page.tsx"].map((rel) => ({ root: { name: "w" }, rel }));
  const ranked = rankFiles(files, "card");
  assert.equal(ranked[0].rel, "src/components/Card.tsx");
  assert.deepEqual(ranked[0].at, [15, 16, 17, 18]);
});

test("runsOf splits a label into hit / plain runs", () => {
  assert.deepEqual(runsOf("page.tsx", [8, 9, 10, 11], 8), [{ text: "page", hit: true }, { text: ".tsx", hit: false }]);
  assert.deepEqual(runsOf("abc", []), [{ text: "abc", hit: false }]);
});

test("parseQuery: prefixes and file:line", () => {
  assert.deepEqual(parseQuery("> tab new"), { mode: "commands", text: "tab new" });
  assert.deepEqual(parseQuery("@render"), { mode: "symbols", text: "render" });
  assert.deepEqual(parseQuery(":42"), { mode: "line", text: "", line: 42, col: null });
  assert.deepEqual(parseQuery(":12:5"), { mode: "line", text: "", line: 12, col: 5 });
  assert.deepEqual(parseQuery(":0:5"), { mode: "line", text: "", line: null, col: null });
  assert.deepEqual(parseQuery("page.tsx(12,5)"), { mode: "files", text: "page.tsx", line: 12, col: 5 });
  assert.deepEqual(parseQuery("page.tsx:30"), { mode: "files", text: "page.tsx", line: 30, col: null });
  assert.deepEqual(parseQuery("%TODO"), { mode: "text", text: "TODO" });
  assert.deepEqual(parseQuery("# Store"), { mode: "workspaceSymbols", text: "Store" });
  assert.equal(parseQuery("?").mode, "help");
  assert.deepEqual(parseQuery("card"), { mode: "files", text: "card" });
});

test("symbolsOf: classes, functions, arrows, methods, types", () => {
  const src = [
    "export class Store {",
    "  async load(id: string): Promise<void> {",
    "    if (x) {",
    "  }",
    "}",
    "export interface Plan { name: string }",
    "export type Id = string;",
    "export function formatPrice(p: number) {",
    "export const total = (a: number) => a;",
    "const LIMIT = 5;",
    "def handler(event):",
    "## Install",
  ].join("\n");
  assert.deepEqual(symbolsOf(src).map((symbol) => [symbol.name, symbol.kind, symbol.line]), [
    ["Store", "class", 1], ["load", "method", 2], ["Plan", "interface", 6], ["Id", "type", 7],
    ["formatPrice", "function", 8], ["total", "function", 9], ["LIMIT", "variable", 10], ["handler", "function", 11], ["Install", "heading", 12],
  ]);
});

test("symbolsOf: # is a heading only in Markdown", () => {
  const src = "# TODO fix\ndef f():";
  assert.deepEqual(symbolsOf(src, undefined, "a/b.py").map((symbol) => symbol.name), ["f"]);
  assert.deepEqual(symbolsOf(src, undefined, "Makefile").map((symbol) => symbol.name), ["f"]);
  assert.deepEqual(symbolsOf(src, undefined, "README.md").map((symbol) => symbol.name), ["TODO fix", "f"]);
});

test("command and key labels", () => {
  assert.equal(commandLabel("tab.new"), "Tab: New");
  assert.equal(commandLabel("layout.toggle:sidebar"), "Layout: Toggle (sidebar)");
  assert.equal(commandLabel("app.zoom_in"), "App: Zoom In");
  assert.equal(keyLabel("cmd-shift-p"), "⇧⌘P");
  assert.equal(keyLabel("ctrl-alt-left"), "⌃⌥←");
  assert.equal(keyLabel("cmd--"), "⌘-");
  assert.equal(keyLabel("cmd-shift-p", false), "Ctrl+Shift+P");
});

test("actionToRun names the argument from the command list", () => {
  const list = [{ name: "tab.select", args: [{ name: "index", required: false }, { name: "id", required: false }] },
    { name: "pane.split", args: [{ name: "direction", required: true }] }, { name: "tab.new", args: [] }];
  assert.deepEqual(actionToRun("tab.select:3", list), { name: "tab.select", args: { index: 3 } });
  assert.deepEqual(actionToRun("pane.split:right", list), { name: "pane.split", args: { direction: "right" } });
  assert.equal(actionToRun("pane.split", list), null);
  assert.deepEqual(actionToRun("tab.new", list), { name: "tab.new", args: undefined });
  assert.deepEqual(actionToRun("herdr-vscode-activity.search", list), { name: "herdr-vscode-activity.search", args: undefined });
});

test("workspaceSymbols: keeps definition lines whose name matches, best first", () => {
  const hits = [
    { rel: "a.ts", line: 3, text: "const store = makeStore();" },
    { rel: "b.ts", line: 7, text: "export class StoreLoader {" },
    { rel: "c.ts", line: 1, text: "export function store() {" },
    { rel: "d.md", line: 2, text: "we use the store here" },
  ];
  const out = workspaceSymbols(hits, "store");
  assert.deepEqual(out.map((s) => `${s.rel}:${s.name}:${s.kind}`), ["a.ts:store:variable", "c.ts:store:function", "b.ts:StoreLoader:class"]);
  assert.deepEqual(workspaceSymbols(hits, "zzz"), []);
});

test("WB-17 / MD-03 enclosingSymbol: the symbol or heading around a line", () => {
  const symbols = symbolsOf("# Intro\ntext\n## Install\nmore\nfunction run() {\n  go();\n}\n");
  assert.equal(enclosingSymbol(symbols, 2).name, "Intro");
  assert.equal(enclosingSymbol(symbols, 4).name, "Install");
  assert.equal(enclosingSymbol(symbols, 6).name, "run");
  assert.equal(enclosingSymbol(symbols, null), null);
  assert.equal(enclosingSymbol([{ name: "late", kind: "function", line: 9 }], 3), null);
});

test("QO-03 withRecent: most recent first, no repeats, capped", () => {
  assert.deepEqual(withRecent(["a", "b", "c"], "b", 3), ["b", "a", "c"]);
  assert.deepEqual(withRecent(["a", "b", "c"], "d", 3), ["d", "a", "b"]);
  assert.deepEqual(withRecent([], "x", 2), ["x"]);
});

test("QO-40 withoutMissingRecent drops deleted files and keeps the same path on another host", () => {
  const bad = { root: { name: "app", path: "/repo" }, rel: "bad.json", on: null };
  const ok = { root: { name: "app", path: "/repo" }, rel: "good.json", on: null };
  const remote = { root: { name: "app", path: "/repo" }, rel: "bad.json", on: "box" };
  const recent = [bad, ok, remote];
  assert.deepEqual(withoutMissingRecent(recent, [{ root: { path: "/repo" }, rel: "bad.json", on: null }]), [ok, remote]);
  assert.deepEqual(withoutMissingRecent(recent, []), recent);
  assert.deepEqual(withoutMissingRecent([], [bad]), []);
});

test("QO-03 prefixes: @ symbols and : line", () => {
  assert.equal(parseQuery("@").mode, "symbols");
  assert.deepEqual(parseQuery(":12:3"), { mode: "line", text: "", line: 12, col: 3 });
});

const actionOf = (/** @type {any} */ entry) => entry.command;

test("addPaletteCommands adds each mod.json palette entry once and keeps existing rows", () => {
  const items = new Map([["herdr-vscode-files.save", { action: "herdr-vscode-files.save", label: "File: Save" }]]);
  const palettes = [
    { mod: "herdr-vscode-changes", entries: [{ title: "Git History", command: "herdr-vscode-activity.history", args: {}, words: "git graph commits history" }] },
    { mod: "herdr-vscode-scripts", entries: [{ title: "Tasks: Run Task...", command: "herdr-vscode-scripts.runTask", args: {} }, { title: "Broken, no command" }] },
    { mod: "herdr-vscode-files", entries: [{ title: "File: Save (again)", command: "herdr-vscode-files.save", args: {} }] },
    { mod: "herdr-vscode-titlebar", entries: [{ title: "Preferences: Toggle Auto Detect Color Scheme (Follow OS)", command: "herdr-vscode-activity.followos", args: {}, words: "theme dark light os" }, { title: "Git History", command: "herdr-vscode-activity.history", args: {} }] },
  ];
  const merged = addPaletteCommands(items, palettes, actionOf);
  assert.deepEqual([...merged.keys()], ["herdr-vscode-files.save", "herdr-vscode-activity.history", "herdr-vscode-scripts.runTask", "herdr-vscode-activity.followos"]);
  assert.equal(merged.get("herdr-vscode-files.save").label, "File: Save");
  assert.equal(merged.get("herdr-vscode-activity.history").label, "Git History");
  assert.equal(merged.get("herdr-vscode-activity.history").words, "git graph commits history");
  assert.equal(merged.get("herdr-vscode-activity.followos").words, "theme dark light os");
  assert.deepEqual(addPaletteCommands(new Map(), [{ entries: undefined }], actionOf).size, 0);
});
