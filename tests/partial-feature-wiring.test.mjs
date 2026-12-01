import test from "node:test";
import assert from "node:assert/strict";
import { partialEditorCapability } from "../shared/caps-partial-editor.js";
import { settingsSyncCapability } from "../shared/caps-partial-settings-sync.js";
import { keybindingsCapability } from "../shared/caps-partial-keybindings.js";
import { editorGroupsCapability } from "../shared/caps-partial-workbench.js";
import { extensionDetailsCapability } from "../shared/caps-partial-extensions.js";
import { pathCompletionCapability } from "../shared/caps-partial-completion.js";
import { accessibilitySignalsCapability } from "../shared/caps-partial-accessibility.js";
import { rebaseLaunchpadCapability } from "../shared/caps-partial-rebase.js";
import { accessibilitySignal, editorLinkDecorations, editorOverviewMarks, formatEditCapability, inlineBlameDecoration, markdownPathCompletion, partialFeatureWiring } from "../shared/partial-feature-core.js";

const IDS = ["ED-23", "GH-10", "ST-05", "ST-08", "WB-06", "XT-03", "XT-05", "MD-04"];

test("partial adapters return null for the installed API", () => {
  for (const detect of [partialEditorCapability, settingsSyncCapability, keybindingsCapability, editorGroupsCapability, extensionDetailsCapability, pathCompletionCapability, accessibilitySignalsCapability, rebaseLaunchpadCapability]) {
    assert.equal(detect({}), null);
  }
  for (const id of IDS) {
    assert.deepEqual(partialFeatureWiring(id, null), { commands: [], render: false, apply: null });
  }
  assert.deepEqual(formatEditCapability(null, "x", { start: 0, end: 1 }), null);
  assert.deepEqual(markdownPathCompletion(null, "x", { start: 0, end: 1 }), []);
  assert.deepEqual(editorOverviewMarks(null, "x"), []);
  assert.deepEqual(editorLinkDecorations(null, "x", "x.md"), []);
  assert.deepEqual(inlineBlameDecoration(null, "x", 1), []);
  assert.equal(accessibilitySignal(null, "taskFinished", {}), false);
});

test("future editor adapter registers commands and applies edits", async () => {
  const calls = [];
  let next = 0;
  const host = {
    editorEvents: () => [],
    editorTextAt: () => ({ id: "editor" }),
    formatEditorRange: (text, range) => ({ text: `${text}!`, start: range.start, end: range.end + 1 }),
    setEditorDecorations: (...args) => {
      calls.push(args);
      next += 1;
      return [next];
    },
  };
  const capability = partialEditorCapability(host);
  assert.deepEqual(partialFeatureWiring("ED-23", capability).commands, ["formatSelection", "formatOnPaste", "formatOnType"]);
  assert.deepEqual(await formatEditCapability(capability, "x", { start: 0, end: 1 }), { text: "x!", start: 0, end: 2 });
  assert.deepEqual(editorOverviewMarks(capability, "one"), [1]);
  assert.deepEqual(editorLinkDecorations(capability, "[x](a)", "x.md"), [2]);
  assert.deepEqual(inlineBlameDecoration(capability, "x", 1), [3]);
});

test("future non-editor adapters register views and apply updates", () => {
  const applied = [];
  const sync = { merge: (...args) => applied.push(["sync", ...args]), push() {}, pull() {} };
  const keys = { evaluate() {}, update: (...args) => applied.push(["keys", ...args]), conflicts() {} };
  const groups = { read: () => [], close() {}, resize() {}, layout: (...args) => applied.push(["groups", ...args]) };
  const extensions = { details: () => [{ id: "future" }], setEnabled: (...args) => applied.push(["extension", ...args]), restart() {} };
  const completion = { complete: () => [{ label: "docs/api.md" }] };
  const accessibility = { signal: (...args) => { applied.push(["accessibility", ...args]); return true; } };
  const rebase = { openLaunchpad() {}, applyTodo: (...args) => applied.push(["rebase", ...args]) };
  const cases = [
    ["ST-05", settingsSyncCapability({ settingsSync: sync })],
    ["ST-08", keybindingsCapability({ keybindings: keys })],
    ["WB-06", editorGroupsCapability({ editorGroups: groups })],
    ["XT-03", extensionDetailsCapability({ extensions })],
    ["XT-05", extensionDetailsCapability({ extensions })],
    ["MD-04", pathCompletionCapability({ editorCompletion: completion })],
    ["GH-10", rebaseLaunchpadCapability({ rebase })],
  ];
  for (const [id, capability] of cases) {
    assert.equal(partialFeatureWiring(id, capability).render, true, id);
  }
  cases.forEach(([, capability]) => capability.apply?.("future"));
  assert.ok(applied.some((entry) => entry[0] === "groups"));
  assert.deepEqual(markdownPathCompletion(cases.find(([id]) => id === "MD-04")[1], "[x](d", { start: 5, end: 5 }), [{ label: "docs/api.md" }]);
  assert.equal(accessibilitySignal(accessibilitySignalsCapability({ accessibility }), "taskFinished", "done"), true);
});
