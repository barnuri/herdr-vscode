import { test } from "node:test";
import assert from "node:assert/strict";
import { deletePlan, movePlan, newEntryPlan, renamePlan, rootHolding, undoRoot } from "../shared/web-rpc-core.js";

const roots = [{ path: "/work/app" }, { path: "/work/lib", on: "box" }];

test("rootHolding refuses paths outside the roots, traversal and remote roots", () => {
  assert.equal(rootHolding("/work/app/a.txt", roots), roots[0]);
  assert.equal(rootHolding("/work/app", roots), null);
  assert.equal(rootHolding("/work/app", roots, { allowRoot: true }), roots[0]);
  assert.equal(rootHolding("/work/app/../secret", roots), null);
  assert.equal(rootHolding("/work/appx/a.txt", roots), null);
  assert.equal(rootHolding("/work/app//a.txt", roots), null);
  assert.equal(rootHolding("a.txt", roots), null);
  assert.equal(rootHolding("/work/lib/a.txt", roots), null);
});

test("newEntryPlan creates a file with parent folders and names the outermost new path", () => {
  const plan = newEntryPlan({ dir: "/work/app", name: "src/new/a.ts", kind: "file", roots, exists: (path) => path === "/work/app/src" });
  assert.equal(plan.outer, "/work/app/src/new");
  assert.deepEqual(plan.steps, [{ cmd: "mkdir", args: ["-p", "/work/app/src/new"] }, { cmd: "touch", args: ["/work/app/src/new/a.ts"] }]);
  assert.match(newEntryPlan({ dir: "/work/app", name: "../x", kind: "file", roots }).error, /file name/);
  assert.match(newEntryPlan({ dir: "/etc", name: "x", kind: "folder", roots }).error, /outside/);
  assert.match(newEntryPlan({ dir: "/work/app", name: "a", kind: "folder", roots, exists: () => true }).error, /already exists/);
});

test("renamePlan refuses a slash, a taken name and a path outside the roots", () => {
  const ok = renamePlan({ path: "/work/app/a.txt", name: "b.txt", roots, names: ["a.txt"] });
  assert.deepEqual(ok.steps, [{ cmd: "mv", args: ["-n", "/work/app/a.txt", "/work/app/b.txt"] }]);
  assert.match(renamePlan({ path: "/work/app/a.txt", name: "x/y", roots }).error, /slash/);
  assert.match(renamePlan({ path: "/work/app/a.txt", name: "b.txt", roots, names: ["b.txt"] }).error, /already exists/);
  assert.match(renamePlan({ path: "/etc/passwd", name: "x", roots }).error, /outside/);
  assert.match(renamePlan({ path: "/work/app", name: "x", roots }).error, /outside/);
  assert.equal(renamePlan({ path: "/work/app/a.txt", name: "a.txt", roots }).skip, true);
});

test("deletePlan keeps only paths inside the roots", () => {
  const plan = deletePlan({ paths: ["/work/app/a", "/work/app/a/b", "/etc/hosts", "/work/app"], roots });
  assert.deepEqual(plan.paths, ["/work/app/a"]);
  assert.deepEqual(plan.refused.toSorted(), ["/etc/hosts", "/work/app"]);
});

test("movePlan moves into a root folder, refuses taken names, itself and outside paths", () => {
  const plan = movePlan({ sources: ["/work/app/a.txt", "/work/app/b.txt", "/etc/x"], targetDir: "/work/app/dir", roots, names: ["b.txt"] });
  assert.deepEqual(plan.moves, [{ from: "/work/app/a.txt", to: "/work/app/dir/a.txt" }]);
  assert.deepEqual(plan.steps, [{ cmd: "mv", args: ["-n", "/work/app/a.txt", "/work/app/dir/a.txt"] }]);
  assert.equal(plan.rejected.length, 2);
  assert.match(movePlan({ sources: ["/work/app/a"], targetDir: "/tmp", roots }).error, /outside/);
  assert.equal(movePlan({ sources: ["/work/app/a"], targetDir: "/work/app/a/b", roots }).moves.length, 0);
});

test("undoRoot checks the restore target of a move and the trashed item of a new entry", () => {
  const trash = "/Users/u/.Trash/a.txt";
  assert.equal(undoRoot({ moves: [{ from: "/work/app/a.txt", to: trash }] }, roots), roots[0]);
  assert.equal(undoRoot({ moves: [{ from: "/etc/a.txt", to: trash }] }, roots), null);
  assert.equal(undoRoot({ copy: true, moves: [{ to: "/work/app/new" }] }, roots), roots[0]);
  assert.equal(undoRoot({ copy: true, moves: [{ to: "/etc/new" }] }, roots), null);
  assert.equal(undoRoot({ moves: [] }, roots), null);
});
