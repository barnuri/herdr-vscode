import test from "node:test";
import assert from "node:assert/strict";
import { createFakeHost } from "./fake-host.mjs";
import { createPendingVm, createProjectsVm, createRunningVm, createScriptsVm, createUpdatesVm } from "../shared/web-view-models.js";

const terminal = (overrides = {}) => ({ address: "t1", live: true, cwd: "/code/alpha", name: "zsh", ...overrides });

test("running vm projects live terminals and runs row actions", async () => {
  const host = createFakeHost({ terminals: [terminal(), terminal({ address: "t2", live: false })] });
  const vm = createRunningVm(host);
  await vm.refresh();
  assert.equal(vm.state.folders.length, 1);
  assert.equal(vm.state.folders[0].rows.length, 1);
  vm.open(vm.state.folders[0].rows[0]);
  assert.deepEqual(host.calls.at(-1), { type: "terminals.open", args: [{ folder: "/code/alpha" }] });
});

test("running vm reads the terminals again, so the first refresh does not draw a stale cache", async () => {
  const host = createFakeHost({ terminals: [] });
  const fresh = [terminal()];
  const list = host.terminals.list;
  let read = false;
  host.terminals.list = () => (read ? fresh : list());
  host.terminals.refresh = async () => { read = true; return fresh; };
  const vm = createRunningVm(host);
  await vm.refresh();
  assert.equal(vm.state.folders[0]?.rows.length, 1);
});

test("scripts vm finds a package, filters entries and opens the requested runner", async () => {
  const host = createFakeHost({
    files: { "/code/alpha/package.json": JSON.stringify({ name: "alpha", scripts: { dev: "vite", test: "node --test" } }) },
    terminals: [terminal()],
  });
  const vm = createScriptsVm(host);
  await vm.refresh();
  assert.equal(vm.entries().length, 2);
  vm.setQuery("test");
  assert.deepEqual(vm.entries().map(({ s }) => s.name), ["test"]);
  vm.run(vm.entries()[0]);
  assert.deepEqual(host.calls.at(-1), { type: "terminals.open", args: [{ folder: "/code/alpha", argv: ["npm", "run", "test"], place: "tab" }] });
});

test("scripts vm keeps the chosen package manager after a reopen, like the desktop view", async () => {
  const host = createFakeHost({
    files: { "/code/alpha/package.json": JSON.stringify({ name: "alpha", scripts: { dev: "vite" } }) },
    terminals: [terminal()],
  });
  const first = createScriptsVm(host);
  await first.refresh();
  first.choosePm("pnpm");
  assert.equal(first.state.pm, "pnpm");

  // A reopened view is a new VM: the refresh must read the saved pick, not fall back to npm.
  const reopened = createScriptsVm(host);
  await reopened.refresh();
  assert.equal(reopened.state.pm, "pnpm");
});

test("projects vm merges configured projects and caches, and opens one", async () => {
  const host = createFakeHost({
    shared: { "herdr-vscode.home": "/home/me" },
    settings: { projects: { projects: [{ name: "Alpha", path: "~/code/alpha" }], globs: [] } },
    files: {
      "/home/me/.config/herdr/plugins/state/barnuri.project-manager/projects-cache.json": JSON.stringify([]),
    },
  });
  const vm = createProjectsVm(host);
  await vm.refresh();
  assert.deepEqual(vm.shown().map(({ path }) => path), ["/home/me/code/alpha"]);
  vm.open(vm.shown()[0]);
  assert.deepEqual(host.calls.at(-1), { type: "terminals.open", args: [{ folder: "/home/me/code/alpha" }] });
});

test("pending vm parses audit output and exposes copy and sync actions", async () => {
  const host = createFakeHost({
    settings: { pending: { root: "/code", auditScript: "/skills/repo-pending-audit/audit.py" } },
    exec: (command, _args) => command === "python3"
      ? { stdout: JSON.stringify({ root: "/code", scanned: 4, pending: [{ repo: "/code/alpha", has_remote: true, status: { branch: "main", upstream: "origin/main", ahead: 1 } }] }) }
      : { code: 0, stdout: "" },
  });
  const vm = createPendingVm(host);
  await vm.refresh();
  assert.equal(vm.summary(), "1 of 4 repos pending");
  assert.equal(vm.state.result.repos[0].sync, "push");
  await vm.copy(vm.state.result.repos[0]);
  await vm.sync(vm.state.result.repos[0]);
  assert.ok(host.calls.some(({ type }) => type === "notify"));
  assert.ok(host.calls.some(({ type, args }) => type === "exec" && args[0] === "git" && args[1][0] === "push"));
});

test("pending vm uses the first existing default root and bundled audit script", async () => {
  const calls = [];
  const host = createFakeHost({
    shared: { "herdr-vscode.home": "/home/me" },
    app: { cwd: "/work/herdr-vscode" },
    exec: (command, args) => {
      calls.push([command, args]);
      if (command === "test") return { code: args[1] === "/home/me/sandbox" ? 0 : 1 };
      return { stdout: JSON.stringify({ root: "/home/me/sandbox", scanned: 2, pending: [] }) };
    },
  });
  const vm = createPendingVm(host);
  await vm.refresh();
  assert.equal(vm.state.error, null);
  assert.deepEqual(calls.at(-1), ["python3", ["-I", "/work/herdr-vscode/mods/herdr-vscode-pending/repo_pending_audit.py", "--json", "--root", "/home/me/sandbox"]]);
  assert.equal(vm.summary(), "0 of 2 repos pending");
});

test("pending vm reports a missing bundled script folder instead of running nothing", async () => {
  const vm = createPendingVm(createFakeHost({ shared: { "herdr-vscode.home": "/home/me" }, settings: { pending: { root: "/code" } } }));
  await vm.refresh();
  assert.match(vm.state.error, /bundled audit script is not found/u);
});

test("pending vm shares one in-flight audit and uses the user root before the mod root", async () => {
  let audits = 0;
  let finish;
  const gate = new Promise((resolve) => { finish = resolve; });
  const host = createFakeHost({
    app: { cwd: "/work/herdr-vscode" },
    files: { "/work/herdr-vscode/mods/herdr-vscode-pending/mod.json": JSON.stringify({ settings: { root: "/mod", auditScript: "/mod/audit.py" } }) },
    settings: { pending: { root: "/user", auditScript: "/user/audit.py" } },
    exec: async (command) => {
      if (command === "test") return { code: 0 };
      audits += 1;
      await gate;
      return { stdout: JSON.stringify({ root: "/user", scanned: 1, pending: [] }) };
    },
  });
  const vm = createPendingVm(host);
  assert.equal(createPendingVm(host), vm);
  const first = vm.refresh();
  const second = vm.refresh();
  assert.equal(first, second);
  finish();
  await first;
  assert.equal(audits, 1);
  assert.equal(vm.state.root, "/user");
  assert.ok(host.calls.some(({ type, args }) => type === "exec" && args[0] === "python3" && args[1][1] === "/user/audit.py"));
});

test("pending vm retains a same-root badge and stale result after a transient audit failure", async () => {
  let fail = false;
  const pending = [{ repo: "/code/alpha", has_remote: true, status: { branch: "main", upstream: true, ahead: 1 } }];
  const host = createFakeHost({
    settings: { pending: { root: "/code", auditScript: "/audit.py" } },
    exec: (command) => command === "test"
      ? { code: 0 }
      : fail ? { code: 2, stderr: "timeout" } : { stdout: JSON.stringify({ root: "/code", scanned: 3, pending }) },
  });
  const vm = createPendingVm(host);
  await vm.refresh();
  assert.equal(host.shared.get("herdr-vscode.pending.badge"), 1);
  fail = true;
  await vm.refresh();
  assert.equal(host.shared.get("herdr-vscode.pending.badge"), 1);
  assert.equal(vm.state.stale, true);
  assert.equal(vm.state.result.repos.length, 1);
});

test("pending vm clears badge and result when the selected root changes", async () => {
  const host = createFakeHost({
    shared: { "herdr-vscode.pending.badge": 1 },
    settings: { pending: { root: "/missing", auditScript: "/audit.py" } },
    exec: (command) => command === "test" ? { code: 1 } : { stdout: "" },
  });
  const vm = createPendingVm(host);
  vm.state.result = { root: "/old", scanned: 1, repos: [{ path: "/old/repo" }] };
  vm.state.ran = true;
  await vm.refresh();
  assert.equal(host.shared.get("herdr-vscode.pending.badge"), null);
  assert.equal(vm.state.result.repos.length, 0);
  assert.match(vm.state.error, /is not a folder/u);
});

test("updates vm reads shared status and toggles update config", async () => {
  const host = createFakeHost({
    shared: { "herdr-vscode.home": "/home/me", "herdr-vscode.updates.info": { app: { version: "1.0.0", ready: "1.1.0", updates: true }, core: { version: "2.0.0" } } },
    settings: { updates: { autoUpdateApp: true, checkIntervalMinutes: 60 } },
  });
  const vm = createUpdatesVm(host);
  await vm.refresh();
  assert.equal(vm.plans().app.action, "update");
  await vm.toggle("autoUpdateApp");
  assert.equal(host.settings.get("updates", "autoUpdateApp"), false);
  await vm.action("app.check_updates");
  assert.deepEqual(host.calls.at(-1), { type: "exec", args: ["herdr-app", ["do", "app.check_updates"], {}] });
});

test("updates vm asks before running an update and runs nothing on cancel", async () => {
  const host = createFakeHost({ shared: { "herdr-vscode.home": "/home/me" } });
  const vm = createUpdatesVm(host);
  const asked = [];
  await vm.action("app.update", (question) => { asked.push(question); return false; });
  await vm.action("app.update_core", (question) => { asked.push(question); return false; });
  assert.equal(asked.length, 2);
  assert.equal(host.calls.filter(({ type }) => type === "exec").length, 0);
  await vm.action("app.update", () => true);
  assert.deepEqual(host.calls.at(-1), { type: "exec", args: ["herdr-app", ["do", "app.update"], {}] });
  await vm.action("app.check_updates", () => false);
  assert.deepEqual(host.calls.at(-1), { type: "exec", args: ["herdr-app", ["do", "app.check_updates"], {}] });
});

test("view models expose settings errors instead of rejecting refresh", async () => {
  const host = createFakeHost({ settings: { projects: { projects: "invalid" } } });
  const vm = createProjectsVm(host);
  await vm.refresh();
  assert.equal(vm.state.error, null);
  assert.deepEqual(vm.shown(), []);
});
