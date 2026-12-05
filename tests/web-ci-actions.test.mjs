// Web CI / CD: retry, cancel, dispatch, artifacts and the "only me" filter, over a recording fake host.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createFakeHost } from "./fake-host.mjs";
import { ciArtifacts, ciWriteCall, createVm, userArgs, withMethod } from "../shared/vm-ci.js";

const GITHUB = { provider: "github", path: "owner/repo", command: "gh", host: "github.com" };
const GITLAB = { provider: "gitlab", id: 5, command: "glab", host: "gitlab.com", web: "https://gitlab.com/g/p" };

test("ciWriteCall picks the retry, cancel and start endpoints per provider", () => {
  assert.deepEqual(ciWriteCall("retry", GITHUB, { id: 7, kind: "failure" }), { endpoint: "owner/repo/actions/runs/7/rerun-failed-jobs", fields: {} });
  assert.equal(ciWriteCall("retry", GITHUB, { id: 7, kind: "success" }).endpoint, "owner/repo/actions/runs/7/rerun");
  assert.equal(ciWriteCall("cancel", GITHUB, { id: 7, kind: "running" }).endpoint, "owner/repo/actions/runs/7/cancel");
  assert.equal(ciWriteCall("retry", GITLAB, { id: 9 }).endpoint, "projects/5/pipelines/9/retry");
  assert.equal(ciWriteCall("cancel", GITLAB, { id: 9 }).endpoint, "projects/5/pipelines/9/cancel");
  assert.deepEqual(ciWriteCall("run", GITLAB, {}, "main"), { endpoint: "projects/5/pipeline", fields: { ref: "main" } });
  assert.throws(() => ciWriteCall("run", GITLAB, {}, ""), /branch or tag/);
});

test("withMethod and userArgs build gh and glab api arguments", () => {
  assert.deepEqual(withMethod(["api", "x"], "POST", { ref: "main" }), ["api", "x", "-X", "POST", "-f", "ref=main"]);
  assert.deepEqual(userArgs("github", "github.com"), ["api", "user"]);
  assert.deepEqual(userArgs("gitlab", "git.corp"), ["api", "--hostname", "git.corp", "user"]);
});

test("ciArtifacts lists GitHub artifacts and GitLab jobs that kept an archive", () => {
  const github = ciArtifacts(GITHUB, { url: "https://github.com/o/r/actions/runs/7" }, [{ id: 1, name: "dist", size_in_bytes: 2048, expired: false }], []);
  assert.deepEqual(github.map((artifact) => [artifact.name, artifact.size, artifact.url]), [["dist", 2048, "https://github.com/o/r/actions/runs/7#artifacts"]]);
  const gitlab = ciArtifacts(GITLAB, {}, [], [{ id: 4, name: "build", artifacts: true }, { id: 5, name: "lint", artifacts: false }]);
  assert.deepEqual(gitlab.map((artifact) => artifact.url), ["https://gitlab.com/g/p/-/jobs/4/artifacts/download"]);
});

function githubHost() {
  const host = createFakeHost({ settings: { ci: { mine: false, filter: "all" } }, exec: (_command, args) => {
    const call = args.join(" ");
    if (call.includes("remote get-url")) return { stdout: "git@github.com:owner/repo.git\n" };
    if (call.includes("rev-parse")) return { stdout: "main\n" };
    if (call === "api user") return { stdout: JSON.stringify({ login: "me" }) };
    if (call === "api repos/owner/repo") return { stdout: JSON.stringify({ full_name: "owner/repo", html_url: "https://github.com/owner/repo" }) };
    if (call.includes("actions/runs?")) return { stdout: JSON.stringify({ workflow_runs: [{ id: 7, run_number: 12, display_title: "Build", head_branch: "main", status: "completed", conclusion: "failure", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:02Z", html_url: "https://github.com/owner/repo/actions/runs/7", name: "CI" }] }) };
    if (call.includes("/jobs?")) return { stdout: JSON.stringify({ jobs: [] }) };
    if (call.endsWith("/artifacts")) return { stdout: JSON.stringify({ artifacts: [{ id: 1, name: "dist", size_in_bytes: 10 }] }) };
    if (call.endsWith("actions/workflows")) return { stdout: JSON.stringify({ workflows: [{ id: 3, name: "Deploy", state: "active" }, { id: 4, name: "Old", state: "disabled_manually" }] }) };
    return { stdout: "{}" };
  } });
  return host;
}

const writes = (/** @type {any} */ host) => host.calls.filter((call) => call.type === "exec" && call.args[1].includes("-X")).map((call) => call.args[1].join(" "));

test("retry re-runs the failed jobs of the open run and cancel is not offered for a finished run", async () => {
  const host = githubHost();
  const vm = createVm(host, { repo: "/repo" });
  await vm.actions.refresh();
  await vm.actions.select(7);
  const detail = vm.rows(vm.state).detail;
  assert.deepEqual([detail.canRetry, detail.canCancel], [true, false]);
  assert.deepEqual(detail.artifacts.map((artifact) => artifact.name), ["dist"]);
  await vm.actions.retry();
  assert.deepEqual(writes(host), ["api repos/owner/repo/actions/runs/7/rerun-failed-jobs -X POST"]);
  assert.equal(vm.rows(vm.state).notice, "Retry started.");
  assert.equal(vm.state.error, null);
});

test("dispatch lists active workflows and posts the typed ref", async () => {
  const host = githubHost();
  const vm = createVm(host, { repo: "/repo" });
  await vm.actions.refresh();
  await vm.actions.openDispatch();
  assert.deepEqual(vm.rows(vm.state).dispatch.workflows, [{ id: 3, name: "Deploy" }]);
  assert.equal(vm.rows(vm.state).dispatch.ref, "main");
  vm.actions.setDispatchRef("release");
  await vm.actions.dispatchRun(3);
  assert.deepEqual(writes(host), ["api repos/owner/repo/actions/workflows/3/dispatches -X POST -f ref=release"]);
  assert.equal(vm.rows(vm.state).dispatch, null);
  assert.equal(vm.rows(vm.state).notice, "Workflow dispatched.");
});

test("only me filters the run list by the signed-in account", async () => {
  const host = githubHost();
  const vm = createVm(host, { repo: "/repo" });
  await vm.actions.toggleOnlyMe();
  assert.equal(vm.rows(vm.state).user, "me");
  const listed = host.calls.filter((call) => call.type === "exec" && call.args[1].join(" ").includes("actions/runs?")).at(-1);
  assert.match(listed.args[1].join(" "), /actor=me/);
});
