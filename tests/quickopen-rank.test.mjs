import { test } from "node:test";
import assert from "node:assert/strict";
import { matchCommand } from "../shared/quickopen-core.js";

// The rows of mods/herdr-vscode-scripts/mod.json (BUG-011: Enter on "Tasks: Run Task" ran the test task).
const ROWS = [
  { action: "herdr-vscode-scripts.runTask", label: "Tasks: Run Task...", words: "tasks run npm make just cargo go scripts" },
  { action: "herdr-vscode-scripts.buildTask", label: "Tasks: Run Build Task...", words: "tasks build compile" },
  { action: "herdr-vscode-scripts.testTask", label: "Tasks: Run Test Task", words: "tasks test" },
  { action: "herdr-vscode-scripts.restartTask", label: "Tasks: Restart Running Task", words: "tasks restart rerun again" },
];

const best = (text) => ROWS.map((command) => ({ command, match: matchCommand(command, text) }))
  .filter((entry) => entry.match).sort((a, b) => b.match.score - a.match.score)[0].command.action;

test("typing a command's own label ranks that command first", () => {
  assert.equal(best("Tasks: Run Task"), "herdr-vscode-scripts.runTask");
  assert.equal(best("Tasks: Run Task..."), "herdr-vscode-scripts.runTask");
  assert.equal(best("run task"), "herdr-vscode-scripts.runTask");
  assert.equal(best("Tasks: Run Test Task"), "herdr-vscode-scripts.testTask");
  assert.equal(best("Tasks: Run Build"), "herdr-vscode-scripts.buildTask");
});

test("a label match beats a match that needs the mod.json words", () => {
  assert.equal(best("npm"), "herdr-vscode-scripts.runTask");
  const label = matchCommand({ label: "Alpha", words: "beta" }, "alpha");
  const words = matchCommand({ label: "Gamma", words: "alpha" }, "alpha");
  assert.ok(label.score > words.score);
});

test("only label letters are highlighted", () => {
  const found = matchCommand({ label: "Tasks: Run Task", words: "npm" }, "npm");
  assert.deepEqual(found.at, []);
});
