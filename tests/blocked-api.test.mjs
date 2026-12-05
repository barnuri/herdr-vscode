import test from "node:test";
import assert from "node:assert/strict";
import { conflictDecorations, decorationRange, lineRanges } from "../shared/blocked-editor-core.js";
import { editMergeDocument, mergeDocument, mergeLayout, syncMergeScroll } from "../shared/prepared/blocked-merge-core.js";
import { parseTerminalEvent, reduceTerminalEvent, terminalQuickFixes } from "../shared/prepared/blocked-terminal-core.js";
import { extensionCommand, extensionState, mapGalleryResponse, packageImportSpec } from "../shared/blocked-extension-core.js";
import { layoutChoices, floatingEditorOverlay, floatingWindowSpec, machineMenuItems, moveTabToGroup, splitGroupRequest, withLockedGroup } from "../shared/blocked-workbench-core.js";
import { accessibilityMode, accessibleViewText, unfocusedOpacity } from "../shared/blocked-accessibility-core.js";
import { iconThemeMap, resolveProductIcon } from "../shared/blocked-icons-core.js";
import { editorDecorationsCapability, editorDecorationsEnabled } from "../shared/caps-blocked-editor.js";
import { mergeEditorCapability } from "../shared/caps-blocked-merge.js";
import { terminalEventsCapability } from "../shared/caps-blocked-terminal.js";
import { extensionLifecycleCapability } from "../shared/caps-blocked-extensions.js";
import { workbenchLayoutCapability } from "../shared/caps-blocked-workbench.js";
import { accessibilityCapability } from "../shared/caps-blocked-accessibility.js";
import { productIconCapability } from "../shared/caps-blocked-icons.js";

test("editor preparation maps offsets and conflict markers without a host", () => {
  assert.deepEqual(lineRanges("a\r\nb"), [{ line: 1, start: 0, end: 1 }, { line: 2, start: 3, end: 4 }]);
  assert.deepEqual(decorationRange("abc", -2, 9), { kind: "range", start: 0, end: 3 });
  assert.equal(conflictDecorations("<<<<<<< HEAD\na\n=======\nb\n>>>>>>> branch").length, 3);
});

test("merge preparation owns versions, layouts and scroll state", () => {
  const base = mergeDocument("base");
  assert.equal(editMergeDocument(base, "next").version, 1);
  assert.equal(syncMergeScroll(base, 12).scrollTop, 12);
  assert.deepEqual(mergeLayout(["base", "result", "base", "bad"]), { orientation: "columns", panes: ["base", "result"] });
});

test("terminal preparation parses marks and event state", () => {
  const event = parseTerminalEvent({ type: "commandStart", terminal: "t1", command: "npm test" });
  assert.equal(reduceTerminalEvent({}, event).status, "running");
  assert.equal(parseTerminalEvent({ type: "unknown", terminal: "t1" }), null);
  assert.deepEqual(terminalQuickFixes(["npm test"], "run npm test"), ["npm test"]);
});

test("extension preparation maps gallery items, commands and package channels", () => {
  assert.deepEqual(mapGalleryResponse({ items: [{ id: "x", name: "X" }, {}] }), [{ id: "x", name: "X", description: "", version: "", prerelease: false }]);
  assert.deepEqual(extensionCommand("x", "enable"), { action: "enable", id: "x" });
  assert.equal(extensionCommand("x", "hack"), null);
  assert.equal(extensionState("unknown"), "disabled");
  assert.deepEqual(packageImportSpec("x", "1.0", true), { id: "x", version: "1.0", channel: "prerelease" });
});

test("workbench preparation protects locked groups and builds future requests", () => {
  const groups = [{ id: "a", tabs: ["one"] }, { id: "b", tabs: [] }];
  assert.equal(moveTabToGroup(groups[0], { ...groups[1], locked: true }, "one"), null);
  assert.deepEqual(moveTabToGroup(groups[0], groups[1], "one").target.tabs, ["one"]);
  assert.equal(withLockedGroup(groups, "b", true)[1].locked, true);
  assert.deepEqual(splitGroupRequest("a", "right"), { groupId: "a", side: "right", sharedModel: true });
  assert.equal(floatingWindowSpec(""), null);
});

test("accessibility and icon preparation normalizes host data", () => {
  assert.deepEqual(accessibilityMode(true), { enabled: true, verbosity: "focused" });
  assert.equal(accessibleViewText({ role: "button", name: "Save", state: { disabled: false, expanded: true } }), "button: Save: expanded on");
  assert.equal(unfocusedOpacity(0.1), 0.35);
  assert.deepEqual(iconThemeMap({ save: "disk", bad: null, "../": "x" }), { save: "disk" });
  assert.equal(resolveProductIcon({ save: "disk" }, "save", "fallback"), "disk");
});

test("capability adapters return null today and bind a complete future API", () => {
  assert.equal(editorDecorationsCapability({}), null);
  assert.equal(mergeEditorCapability({}), null);
  assert.equal(terminalEventsCapability({}), null);
  assert.equal(extensionLifecycleCapability({}), null);
  assert.equal(workbenchLayoutCapability({}), null);
  assert.equal(accessibilityCapability({}), null);
  assert.equal(productIconCapability({}), null);
  const calls = [];
  const host = { setEditorDecorations: (...args) => calls.push(args) };
  assert.ok(editorDecorationsCapability(host));
  assert.equal(editorDecorationsEnabled("blockedEditorDecorations", true, host), true);
  const lifecycle = { query() {}, install() {}, uninstall() {}, setEnabled() {}, importPackage() {} };
  assert.ok(extensionLifecycleCapability({ extensions: lifecycle }));
});

test("floating editor overlay is an in-app window and remote machines become menu rows", () => {
  const spec = floatingEditorOverlay({ root: "/r", rel: "a.js" }, "sp1", { width: 100 });
  assert.equal(spec.kind, "window");
  assert.equal(spec.mod, "herdr-vscode-files");
  assert.equal(spec.keep, true);
  assert.equal(spec.key, "herdr-vscode.float:/r/a.js");
  assert.deepEqual([spec.width, spec.height], [320, 600]);
  assert.deepEqual(spec.props, { mode: "view", file: { root: "/r", rel: "a.js" }, fixed: true, space: "sp1" });
  assert.equal(floatingEditorOverlay({ root: "/r" }, "sp1"), null);
  const rows = machineMenuItems([{ name: null, layout: "ready" }, { name: "box", layout: "ready" }, { name: "far", layout: "loading" }, { name: "gone", layout: "unavailable" }]);
  assert.deepEqual(rows.map((row) => [row.machine, row.ready, row.label]), [["box", true, "New Space on box"], ["far", false, "far (connecting)"], ["gone", false, "gone (unavailable)"]]);
  assert.deepEqual(machineMenuItems(undefined), []);
});

test("layout choices list layouts() names, mark the shown layout and drop bad names", () => {
  assert.deepEqual(layoutChoices(["main", "zen", "main", "", 4], "zen"), [
    { id: "layout-main", name: "main", active: false },
    { id: "layout-zen", name: "zen", active: true },
  ]);
  assert.deepEqual(layoutChoices(undefined, "main"), []);
});
