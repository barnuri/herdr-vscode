import { test } from "node:test";
import assert from "node:assert/strict";
import { allScripts, keyOf, pmOf, chosenOf } from "../shared/scripts-core.js";

const project = {
  groups: [
    { rel: "", scripts: [{ name: "dev" }, { name: "build" }] },
    { rel: "packages/a", scripts: [{ name: "build" }] },
  ],
};

test("allScripts: flattens every group into a keyed entry", () => {
  assert.deepEqual(allScripts(project), [
    { g: { rel: "", scripts: [{ name: "dev" }, { name: "build" }] }, s: { name: "dev" }, key: "::dev" },
    { g: { rel: "", scripts: [{ name: "dev" }, { name: "build" }] }, s: { name: "build" }, key: "::build" },
    { g: { rel: "packages/a", scripts: [{ name: "build" }] }, s: { name: "build" }, key: "packages/a::build" },
  ]);
});

test("allScripts: no project or no groups is an empty list", () => {
  assert.deepEqual(allScripts(undefined), []);
  assert.deepEqual(allScripts({}), []);
  assert.deepEqual(allScripts({ groups: [] }), []);
});

test("keyOf: root scripts use \"::name\", a sub-package prefixes its rel", () => {
  assert.equal(keyOf({ rel: "" }, { name: "dev" }), "::dev");
  assert.equal(keyOf({}, { name: "dev" }), "::dev");
  assert.equal(keyOf({ rel: "packages/a" }, { name: "build" }), "packages/a::build");
});

test("pmOf: reads the detected package manager", () => {
  assert.equal(pmOf({ detected: "pnpm" }), "pnpm");
  assert.equal(pmOf({ detected: "yarn" }), "yarn");
});

test("chosenOf: prefers a root dev/start/serve over a sub-package dev", () => {
  assert.equal(chosenOf(project).s.name, "dev");
  const startOverSubDev = {
    groups: [
      { rel: "packages/a", scripts: [{ name: "dev" }] },
      { rel: "", scripts: [{ name: "start" }] },
    ],
  };
  const chosen = chosenOf(startOverSubDev);
  assert.equal(chosen.s.name, "start");
  assert.equal(chosen.g.rel, "");
});

test("chosenOf: falls back to the first script, null when there is none", () => {
  const noPreferred = { groups: [{ rel: "", scripts: [{ name: "build" }, { name: "test" }] }] };
  assert.equal(chosenOf(noPreferred).s.name, "build");
  assert.equal(chosenOf(undefined), null);
  assert.equal(chosenOf({ groups: [] }), null);
});
