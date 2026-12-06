import { test } from "node:test";
import assert from "node:assert/strict";
import { workspaceHealth, isGoneError, localRootPaths } from "../mods/herdr-vscode-workspace/workspace-health-core.js";

const ws = (roots, file = null) => ({ file, name: "w", roots: roots.map((path) => (typeof path === "string" ? { path } : path)) });

test("a missing .code-workspace file drops the workspace", () => {
  const health = workspaceHealth(ws(["/a"], "/w/x.code-workspace"), { fileGone: true, existingDirs: new Set(["/a"]) });
  assert.deepEqual(health, { action: "drop", reason: "file-gone", missing: [] });
});

test("a gone file only counts for a workspace that has a file", () => {
  assert.equal(workspaceHealth(ws(["/a"]), { fileGone: true, existingDirs: new Set(["/a"]) }).action, "keep");
});

test("all roots missing drops the workspace", () => {
  const health = workspaceHealth(ws(["/a", "/b"]), { existingDirs: new Set() });
  assert.deepEqual(health, { action: "drop", reason: "roots-missing", missing: ["/a", "/b"] });
  assert.equal(workspaceHealth(ws(["/a"], "/w/x.code-workspace"), { existingDirs: new Set() }).action, "drop");
});

test("some roots missing keeps the workspace and lists them", () => {
  const health = workspaceHealth(ws(["/a", "/b"]), { existingDirs: new Set(["/b"]) });
  assert.deepEqual(health, { action: "keep", reason: null, missing: ["/a"] });
});

test("all roots present keeps the workspace", () => {
  assert.deepEqual(workspaceHealth(ws(["/a", "/b"]), { existingDirs: new Set(["/a", "/b"]) }), { action: "keep", reason: null, missing: [] });
});

test("roots that were not checked, remote roots and empty workspaces are kept", () => {
  assert.equal(workspaceHealth(ws(["/a"]), { existingDirs: null }).action, "keep");
  assert.equal(workspaceHealth(ws([{ path: "/a", on: "box" }]), { existingDirs: new Set() }).action, "keep");
  assert.equal(workspaceHealth(ws(["/a", { path: "/r", on: "box" }]), { existingDirs: new Set() }).action, "keep");
  assert.equal(workspaceHealth(ws([]), { existingDirs: new Set() }).action, "keep");
  assert.equal(workspaceHealth(null, { fileGone: true }).action, "keep");
});

test("gone errors and local roots", () => {
  assert.equal(isGoneError(new Error("/w/x.code-workspace is gone")), true);
  assert.equal(isGoneError(new Error("Unexpected token")), false);
  assert.equal(isGoneError(null), false);
  assert.deepEqual(localRootPaths(ws(["/a", { path: "/r", on: "box" }])), ["/a"]);
});
