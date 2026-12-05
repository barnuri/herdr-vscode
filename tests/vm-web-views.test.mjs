import test from "node:test";
import assert from "node:assert/strict";
import { createFakeHost } from "./fake-host.mjs";
import { createVm as createGraphVm } from "../shared/vm-graph.js";
import { createVm as createCiVm } from "../shared/vm-ci.js";
import { createProjectsVm } from "../shared/web-view-models.js";
import { CONFIG_FILE } from "../shared/projects-web-core.js";

const COMMIT = "abc1234567890123456789012345678901234567";

test("graph vm loads, filters and selects commits through a host", async () => {
  const host = createFakeHost({ exec: (_command, args) => {
    if (args.includes("--format=%H%x00%P%x00%D%x00%an%x00%at%x00%s%x1e")) {
      return { stdout: `${[COMMIT, "", "HEAD -> main", "A. User", "1700000000", "Initial"].join("\0")}\x1e` };
    }
    if (args.includes("--name-status")) return { stdout: `M\0src/a.js\0` };
    return { stdout: ["Initial\n", "A. User <a@example.test>", "2023-01-01 00:00:00 +0000"].join("\0") };
  } });
  const vm = createGraphVm(host, { repo: "/repo" });
  await vm.actions.refresh();
  assert.equal(vm.rows(vm.state).commits[0].subject, "Initial");
  vm.actions.setQuery("missing");
  assert.equal(vm.rows(vm.state).commits.length, 0);
  vm.actions.setQuery("");
  await vm.actions.select(COMMIT);
  assert.equal(vm.rows(vm.state).selected.files[0].path, "src/a.js");
});

test("graph vm rows render without a repo instead of throwing", () => {
  const vm = createGraphVm(createFakeHost(), { repo: undefined });
  const model = vm.rows(vm.state);
  assert.equal(model.repo, "No repository");
  assert.deepEqual(model.commits, []);
});

test("ci vm resolves GitHub and loads runs and jobs through a host", async () => {
  const host = createFakeHost({ settings: { ci: { mine: true, filter: "all" } }, exec: (_command, args) => {
    if (args.includes("remote") && args.includes("get-url")) return { stdout: "git@github.com:owner/repo.git\n" };
    if (args.includes("rev-parse")) return { stdout: "main\n" };
    if (args.includes("repos/owner/repo") && !args.some((arg) => arg.includes("actions/"))) return { stdout: JSON.stringify({ full_name: "owner/repo", html_url: "https://github.com/owner/repo", default_branch: "main" }) };
    if (args.some((arg) => arg.includes("actions/runs?") && !arg.includes("/jobs"))) return { stdout: JSON.stringify({ workflow_runs: [{ id: 7, run_number: 12, display_title: "Build", head_branch: "main", head_sha: COMMIT, status: "completed", conclusion: "success", created_at: "2026-01-01T00:00:00Z", run_started_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:02Z", html_url: "https://github.com/owner/repo/actions/runs/7", event: "push", actor: { login: "me" }, name: "CI" }] }) };
    if (args.some((arg) => arg.includes("/jobs?"))) return { stdout: JSON.stringify({ jobs: [{ id: 9, name: "test", workflow_name: "CI", status: "completed", conclusion: "success", started_at: "2026-01-01T00:00:00Z", completed_at: "2026-01-01T00:00:02Z", html_url: "https://github.com/owner/repo/actions/jobs/9" }] }) };
    return {};
  } });
  const vm = createCiVm(host, { repo: "/repo" });
  await vm.actions.refresh();
  assert.equal(vm.rows(vm.state).runs[0].kind, "success");
  await vm.actions.select(7);
  assert.equal(vm.rows(vm.state).detail.jobs[0].jobs[0].name, "test");
  await vm.actions.openUrl("https://github.com/owner/repo/actions/runs/7");
  assert.equal(host.calls.find((call) => call.type === "openUrl").args[0], "https://github.com/owner/repo/actions/runs/7");
});

test("projects vm: a root whose lookup fails keeps the other root's projects and names the failed root", async () => {
  const home = "/home/u";
  const config = { globs: ["/root1/*/.git", "/root2/*/.git"] };
  const host = createFakeHost({
    shared: { "herdr-vscode.home": home },
    files: { [`${home}/${CONFIG_FILE}`]: JSON.stringify(config) },
    exec: (command, args) => {
      if (command === "find" && args[0] === "/root1") throw new Error("find: /root1: timed out");
      if (command === "find" && args[0] === "/root2") return { stdout: "/root2/proj/.git\n" };
      return { stdout: "" };
    },
  });
  const vm = createProjectsVm(host);
  await vm.refresh();
  assert.deepEqual(vm.state.projects.map((project) => project.path), ["/root2/proj"]);
  assert.equal(vm.state.error, "Discovery failed: /root1: find: /root1: timed out");
  assert.ok(host.calls.filter((call) => call.type === "exec").every((call) => call.args[2].timeout === 300000));
});
