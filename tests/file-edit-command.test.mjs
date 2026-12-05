import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileEditCommandAction } from "../shared/edit-core.js";

test("File: Edit acts only in the viewer whose pane has the focus", () => {
  assert.equal(fileEditCommandAction({ focusedPane: "p1", viewerPane: "p2", editing: false }), "ignore");
  assert.equal(fileEditCommandAction({ focusedPane: "p1", viewerPane: "p2", editing: true }), "ignore");
  assert.equal(fileEditCommandAction({ focusedPane: null, viewerPane: "p1", editing: false }), "ignore");
  assert.equal(fileEditCommandAction({ focusedPane: "p1", viewerPane: null, editing: false }), "ignore");
});

test("File: Edit starts a focused viewer that is not editing and stops one that is", () => {
  assert.equal(fileEditCommandAction({ focusedPane: "p1", viewerPane: "p1", editing: false }), "start");
  assert.equal(fileEditCommandAction({ focusedPane: "p1", viewerPane: "p1", editing: true }), "stop");
});

test("the files viewer routes the edit command through the focus check", () => {
  const main = readFileSync(new URL("../mods/herdr-vscode-files/main.js", import.meta.url), "utf8");
  assert.match(main, /command === "edit"[\s\S]{0,80}editCommand\(cx\)/);
  assert.doesNotMatch(main, /toggleEdit\(cx\)/);
});
