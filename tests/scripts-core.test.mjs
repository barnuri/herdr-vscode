import test from "node:test";
import assert from "node:assert/strict";
import { allScripts, keyOf, pmOf, chosenOf } from "../shared/scripts-core.js";

const project = {
  root: "/r",
  detected: "npm",
  installed: ["npm", "pnpm"],
  groups: [
    { name: "root", dir: "/r", scripts: [{ name: "build", cmd: "tsc" }, { name: "dev", cmd: "vite" }] },
    { name: "pkg", dir: "/r/packages/pkg", rel: "packages/pkg", scripts: [{ name: "test", cmd: "node --test" }] },
  ],
};

test("allScripts flattens every group and keys root vs workspace scripts", () => {
  const entries = allScripts(project);
  assert.deepEqual(entries.map((entry) => entry.key), ["::build", "::dev", "packages/pkg::test"]);
  assert.equal(entries[0].s.name, "build");
  assert.equal(entries[0].g, project.groups[0]);
});

test("allScripts tolerates a missing project, missing groups and a group without scripts", () => {
  assert.deepEqual(allScripts(null), []);
  assert.deepEqual(allScripts({}), []);
  assert.deepEqual(allScripts({ groups: null }), []);
  assert.deepEqual(allScripts({ groups: [{}] }), []);
});

test("keyOf keeps a root script apart from the same name in a workspace package", () => {
  assert.equal(keyOf({ rel: undefined }, { name: "dev" }), "::dev");
  assert.equal(keyOf({}, { name: "dev" }), "::dev");
  assert.equal(keyOf({ rel: "packages/pkg" }, { name: "dev" }), "packages/pkg::dev");
});

test("pmOf returns the detected manager and honors a stored pick that is still installed", () => {
  assert.equal(pmOf(project), "npm");
  assert.equal(pmOf(project, "pnpm"), "pnpm");
});

test("pmOf ignores a stored pick the project no longer has installed", () => {
  assert.equal(pmOf(project, "yarn"), "npm");
  assert.equal(pmOf(project, ""), "npm");
  assert.equal(pmOf(project, null), "npm");
});

test("chosenOf prefers dev, then start, then serve in the root group", () => {
  const rootOnly = (scripts) => chosenOf({ ...project, groups: [{ rel: undefined, scripts }] });
  assert.equal(rootOnly([{ name: "serve" }, { name: "start" }, { name: "dev" }]).s.name, "dev");
  assert.equal(rootOnly([{ name: "serve" }, { name: "start" }]).s.name, "start");
  assert.equal(rootOnly([{ name: "build" }, { name: "serve" }]).s.name, "serve");
});

test("chosenOf ignores a workspace script for the preferred names and falls back to the first entry", () => {
  const workspaceOnly = { ...project, groups: [{ rel: "packages/pkg", scripts: [{ name: "dev" }] }] };
  assert.equal(chosenOf(workspaceOnly).s.name, "dev");
});

test("chosenOf is null for a project with no scripts", () => {
  assert.equal(chosenOf({ groups: [] }), null);
  assert.equal(chosenOf(null), null);
});
