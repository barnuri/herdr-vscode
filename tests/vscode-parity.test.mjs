import { test } from "node:test";
import assert from "node:assert/strict";
import { lookupRows, parseArgs } from "../tools/vscode-parity.mjs";

const rows = [
  { command: { id: "editor.action.startFindReplaceAction", title: "Find and Replace", area: "editor" }, keys: ["cmd+f"], match: undefined },
  { command: { id: "workbench.action.browser.hideFind", title: "Close Find Widget", area: "browserView" }, keys: ["escape"], match: undefined },
];

test("parseArgs writes only with --write and takes the first positional as the query", () => {
  assert.deepEqual(parseArgs([]), { write: false, query: undefined });
  assert.deepEqual(parseArgs(["ED-19"]), { write: false, query: "ED-19" });
  assert.deepEqual(parseArgs(["--write"]), { write: true, query: undefined });
  assert.deepEqual(parseArgs(["cmd+f", "--write"]), { write: true, query: "cmd+f" });
});

test("lookupRows matches command id exactly, mac key exactly, and title substring, case-insensitively", () => {
  assert.deepEqual(lookupRows(rows, "EDITOR.action.startFindReplaceAction").map((row) => row.command.id), ["editor.action.startFindReplaceAction"]);
  assert.deepEqual(lookupRows(rows, "CMD+F").map((row) => row.command.id), ["editor.action.startFindReplaceAction"]);
  assert.deepEqual(lookupRows(rows, "find widget").map((row) => row.command.id), ["workbench.action.browser.hideFind"]);
  assert.deepEqual(lookupRows(rows, "find").map((row) => row.command.id), ["editor.action.startFindReplaceAction", "workbench.action.browser.hideFind"]);
  assert.deepEqual(lookupRows(rows, "ED-19"), []);
});
