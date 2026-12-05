import { test } from "node:test";
import assert from "node:assert/strict";
import { glRun, glJob, ghRun, ghJob, byStage, duration, gitlabVariables, glKind, ghKind, branchOf } from "../shared/ci-core.js";

test("gitlab pipeline + job mapping", () => {
  const pipeline = glRun({ id: 1001, iid: 12, status: "running", ref: "staging", sha: "abc", source: "push", created_at: "2026-01-01T09:00:00Z", web_url: "u" });
  assert.equal(pipeline.kind, "running");
  assert.equal(pipeline.number, 12);
  assert.equal(glKind("failed", true), "warning");
  const job = glJob({ id: 1, name: "test", stage: "test", status: "failed", allow_failure: false, duration: 83.4, artifacts: [{ file_type: "archive" }], web_url: "w" });
  assert.deepEqual([job.kind, job.label, job.artifacts], ["failure", "failed", true]);
});

test("github run + job mapping", () => {
  const ghRunResult = ghRun({ id: 9, run_number: 42, display_title: "Fix", head_branch: "main", status: "completed", conclusion: "success", created_at: "x", updated_at: "y", html_url: "h", event: "push", actor: { login: "me" }, name: "CI" });
  assert.deepEqual([ghRunResult.kind, ghRunResult.label, ghRunResult.finished, ghRunResult.actor], ["success", "passed", "y", "me"]);
  assert.equal(ghKind("queued", null), "queued");
  assert.equal(ghJob({ id: 1, name: "b", status: "completed", conclusion: "cancelled", started_at: "2026-01-01T00:00:00Z", completed_at: "2026-01-01T00:01:30Z" }).seconds, 90);
});

test("stages, durations", () => {
  const stages = byStage([{ stage: "build" }, { stage: "test" }, { stage: "build" }]);
  assert.deepEqual(stages.map((stage) => [stage.stage, stage.jobs.length]), [["build", 2], ["test", 1]]);
  assert.equal(duration(42), "42s");
  assert.equal(duration(125), "2m 5s");
  assert.equal(duration(3725), "1h 2m");
  assert.equal(duration(null), "");
});

test(".gitlab-ci.yml variables", () => {
  const yaml = `stages: [build]
variables:
  # comment
  NODE_VERSION: "24"
  DEPLOY_ENV:
    value: "staging"
    description: "Where to deploy"
    options: ["staging", "prod"]
  EMPTY:
build:
  script: echo hi
`;
  assert.deepEqual(gitlabVariables(yaml), [
    { key: "NODE_VERSION", value: "24", description: null, options: null },
    { key: "DEPLOY_ENV", value: "staging", description: "Where to deploy", options: ["staging", "prod"] },
    { key: "EMPTY", value: "", description: null, options: null },
  ]);
  assert.deepEqual(gitlabVariables("build:\n  script: x\n"), []);
});

test("branchOf: a detached HEAD has no branch", () => {
  assert.equal(branchOf("feature/x\n"), "feature/x");
  assert.equal(branchOf("HEAD\n"), null);
  assert.equal(branchOf(""), null);
  assert.equal(branchOf(undefined), null);
});

import { headStatus, headPollDue, HEAD_POLL_MS, PUSH_WAIT_MS, isSetupNotice } from "../shared/ci-core.js";

test("setup notices (no git repo, no origin remote) are muted, real errors stay red", () => {
  assert.equal(isSetupNotice("Not a git repository. Pick a repo in Workspace."), true);
  assert.equal(isSetupNotice("This repo has no origin remote."), true);
  assert.equal(isSetupNotice("github.example.com is neither GitLab nor GitHub."), false);
  assert.equal(isSetupNotice("HTTP 401 from api.github.com"), false);
});

test("headStatus: worst kind of HEAD's runs, null without runs (S-G13)", () => {
  const runs = [
    { sha: "abc", kind: "success", url: "u1", number: 1, workflow: "lint" },
    { sha: "abc", kind: "running", url: "u2", number: 2, workflow: "test" },
    { sha: "old", kind: "failure", url: "u3", number: 3 },
  ];
  const head = headStatus(runs, "abc");
  assert.equal(head.kind, "running");
  assert.equal(head.count, 2);
  assert.equal(head.done, false);
  assert.equal(head.url, "u2");
  assert.deepEqual(head.runs.map((run) => run.name), ["lint", "test"]);
  assert.equal(headStatus(runs, "nope"), null);
  assert.equal(headStatus(runs, null), null);
  assert.equal(headStatus([{ sha: "abc", kind: "success" }, { sha: "abc", kind: "failure" }], "abc").kind, "failure");
  assert.equal(headStatus([{ sha: "abc", kind: "success" }], "abc").done, true);
});

test("headPollDue: polls while HEAD runs go, and after a push (S-G13)", () => {
  const now = 1_000_000;
  const lastAt = now - HEAD_POLL_MS;
  assert.equal(headPollDue({ summary: { "/r": { head: { done: false } } }, poke: null, now, lastAt: now - 1 }), false);
  assert.equal(headPollDue({ summary: { "/r": { head: { done: false } } }, poke: null, now, lastAt }), true);
  assert.equal(headPollDue({ summary: { "/r": { head: { done: true }, at: now } }, poke: null, now, lastAt }), false);
  assert.equal(headPollDue({ summary: { "/r": null }, poke: { root: "/r", at: now - 1000 }, now, lastAt }), true);
  assert.equal(headPollDue({ summary: { "/r": { head: { done: true }, at: now } }, poke: { root: "/r", at: now - 1000 }, now, lastAt }), false);
  assert.equal(headPollDue({ summary: {}, poke: { root: "/r", at: now - PUSH_WAIT_MS - 1 }, now, lastAt }), false);
});
