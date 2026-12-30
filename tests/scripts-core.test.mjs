import { test } from "node:test";
import assert from "node:assert/strict";
import { allScripts, keyOf, pmOf } from "../shared/scripts-core.js";

test("allScripts flattens root and workspace groups in order, with stable keys", () => {
  const project = {
    groups: [
      { rel: "", scripts: [{ name: "build" }, { name: "dev" }] },
      { rel: "packages/a", scripts: [{ name: "test" }] },
    ],
  };
  const entries = allScripts(project);
  assert.deepEqual(entries.map((entry) => entry.key), ["::build", "::dev", "packages/a::test"]);
  assert.equal(entries[0].s.name, "build");
  assert.equal(entries[2].g.rel, "packages/a");
});

test("allScripts returns [] for a missing project or no groups", () => {
  assert.deepEqual(allScripts(null), []);
  assert.deepEqual(allScripts(undefined), []);
  assert.deepEqual(allScripts({}), []);
});

test("keyOf joins the group rel and script name, empty rel included", () => {
  assert.equal(keyOf({ rel: "x" }, { name: "dev" }), "x::dev");
  assert.equal(keyOf({}, { name: "dev" }), "::dev");
});

test("pmOf returns the detected package manager", () => {
  assert.equal(pmOf({ detected: "pnpm" }), "pnpm");
});
