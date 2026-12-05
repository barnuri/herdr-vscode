// Web Source Control follows scm.*, diffEditor.* and git.*: a fake host records every host.exec call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createVm } from "../shared/vm-scm-web.js";

const PORCELAIN = (/** @type {string} */ entries) => `## main...origin/main\0${entries}`;

/** @param {Record<string, Record<string, unknown>>} [values] @param {string} [status] */
function fake(values = {}, status = PORCELAIN(" M a.txt\0")) {
  /** @type {string[][]} */
  const calls = [];
  /** @type {Array<[string, string, unknown]>} */
  const written = [];
  const host = /** @type {any} */ ({
    exec: async (/** @type {string} */ command, /** @type {string[]} */ args) => {
      calls.push([command, ...args]);
      return { code: 0, stdout: args.includes("status") ? status : "", stderr: "" };
    },
    settings: {
      get: (/** @type {string} */ section, /** @type {string} */ key, /** @type {unknown} */ fallback) => values[section]?.[key] ?? fallback,
      set: async (/** @type {string} */ section, /** @type {string} */ key, /** @type {unknown} */ value) => { written.push([section, key, value]); },
      whenReady: async () => {},
    },
  });
  const vm = createVm(host, { repo: "/repo" });
  /** @param {string} word */
  const find = (word) => calls.filter((call) => call.includes(word));
  return { vm, calls, written, find };
}

const STAGED = PORCELAIN("M  a.txt\0");

test("alwaysSignOff adds --signoff to commit and amend", async () => {
  const { vm, find } = fake({ git: { alwaysSignOff: true } }, STAGED);
  await vm.refresh();
  vm.actions.setMessage("fix");
  await vm.actions.commit();
  assert.ok(find("commit").some((call) => call.includes("--signoff") && call.includes("fix")), JSON.stringify(find("commit")));
  vm.actions.setMessage("again");
  await vm.actions.amend();
  assert.ok(find("--amend").every((call) => call.includes("--signoff")));
});

test("commit has no --signoff by default", async () => {
  const { vm, find } = fake({}, STAGED);
  await vm.refresh();
  vm.actions.setMessage("fix");
  await vm.actions.commit();
  assert.equal(find("commit").length, 1);
  assert.ok(!find("commit")[0].includes("--signoff"));
});

test("useForcePushWithLease picks --force-with-lease, off picks --force", async () => {
  for (const [lease, flag] of [[true, "--force-with-lease"], [false, "--force"]]) {
    const { vm, find } = fake({ git: { useForcePushWithLease: lease } }, STAGED);
    await vm.refresh();
    await vm.actions.pushForce();
    await vm.actions.confirmPending();
    const pushes = find("push");
    assert.equal(pushes.length, 1);
    assert.ok(pushes[0].includes(flag), JSON.stringify(pushes));
    assert.equal(pushes[0].includes("--force-with-lease"), lease);
  }
});

test("branchPrefix prefixes a new branch name once", async () => {
  const { vm, find } = fake({ git: { branchPrefix: "feat/" } });
  vm.actions.setBranchName("login");
  await vm.actions.createBranch();
  assert.ok(find("switch").some((call) => call.at(-1) === "feat/login"), JSON.stringify(find("switch")));
  vm.actions.setBranchName("feat/again");
  await vm.actions.createBranch();
  assert.ok(find("switch").some((call) => call.at(-1) === "feat/again"));
});

test("enableSmartCommit false with nothing staged does not commit", async () => {
  const { vm, find } = fake({ git: { enableSmartCommit: false } });
  await vm.refresh();
  vm.actions.setMessage("fix");
  await vm.actions.commit();
  assert.equal(find("commit").length, 0);
  assert.equal(find("add").length, 0);
  assert.equal(vm.state.confirmCommit, false);
  assert.match(String(vm.state.error), /Smart Commit is off/);
  assert.equal(vm.rows(vm.state).primary?.disabled, true);
});

test("enableSmartCommit on with nothing staged asks to stage all", async () => {
  const { vm, find } = fake();
  await vm.refresh();
  vm.actions.setMessage("fix");
  await vm.actions.commit();
  assert.equal(vm.state.confirmCommit, true);
  assert.equal(find("commit").length, 0);
});

test("pull, sync and fetch follow autoStash, followTagsWhenSync and pruneOnFetch", async () => {
  const { vm, find } = fake({ git: { autoStash: true, followTagsWhenSync: true, pruneOnFetch: false } }, PORCELAIN(""));
  await vm.refresh();
  await vm.actions.pull();
  assert.ok(find("pull").every((call) => call.includes("--autostash")));
  await vm.actions.push();
  assert.ok(find("push").every((call) => call.includes("--follow-tags")));
  await vm.actions.fetch();
  assert.ok(!find("fetch")[0].includes("--prune"));
  const defaults = fake({}, PORCELAIN(""));
  await defaults.vm.actions.fetch();
  assert.ok(defaults.find("fetch")[0].includes("--prune"));
});

test("postCommitCommand push and sync run after the commit, not after an amend", async () => {
  const push = fake({ git: { postCommitCommand: "push" } }, STAGED);
  await push.vm.refresh();
  push.vm.actions.setMessage("fix");
  await push.vm.actions.commit();
  assert.equal(push.find("push").length, 1);
  push.vm.actions.setMessage("again");
  await push.vm.actions.amend();
  assert.equal(push.find("push").length, 1, "amend does not push");
  const sync = fake({ git: { postCommitCommand: "sync" } }, STAGED);
  await sync.vm.refresh();
  sync.vm.actions.setMessage("fix");
  await sync.vm.actions.commit();
  assert.equal(sync.find("pull").length, 1);
  assert.equal(sync.find("push").length, 1);
});

test("scm.view, scm.diffLayout, scm.splitRatio and diffEditor.ignoreTrimWhitespace seed the state", () => {
  const { vm } = fake({ scm: { view: "tree", diffLayout: "split", splitRatio: 0.9 }, diffEditor: { ignoreTrimWhitespace: true } });
  assert.equal(vm.state.view, "tree");
  assert.equal(vm.state.layout, "split");
  assert.equal(vm.state.splitRatio, 0.85, "clamped");
  assert.equal(vm.state.ignoreTrimWhitespace, true);
  assert.equal(vm.rows(vm.state).view, "tree");
});

test("setters write the settings and ignoreTrimWhitespace adds the git diff flags", async () => {
  const { vm, written, find } = fake({}, PORCELAIN(" M a.txt\0"));
  await vm.refresh();
  vm.actions.setDiffLayout("split");
  vm.actions.setView("tree");
  vm.actions.setSplitRatio(0.3);
  await vm.actions.openDiff("a.txt", false);
  assert.ok(!find("diff")[0].includes("--ignore-space-at-eol"));
  await vm.actions.toggleIgnoreTrimWhitespace();
  assert.ok(find("diff").at(-1).includes("--ignore-space-at-eol"));
  assert.deepEqual(vm.rows(vm.state).diff.hunkActions, []);
  assert.deepEqual(written, [["scm", "diffLayout", "split"], ["scm", "view", "tree"], ["scm", "splitRatio", 0.3], ["diffEditor", "ignoreTrimWhitespace", true]]);
});

test("autofetch fetches on a refresh once the period passed, and only when on", async () => {
  const realNow = Date.now;
  let now = 1_000_000;
  Date.now = () => now;
  try {
    const on = fake({ git: { autofetch: true, autofetchPeriod: 60 } }, PORCELAIN(""));
    await on.vm.refresh();
    assert.equal(on.find("fetch").length, 0, "the first refresh starts the period");
    now += 59_000;
    await on.vm.refresh();
    assert.equal(on.find("fetch").length, 0);
    now += 2_000;
    await on.vm.refresh();
    assert.equal(on.find("fetch").length, 1);
    assert.ok(on.find("fetch")[0].includes("--prune"));
    const off = fake({}, PORCELAIN(""));
    await off.vm.refresh();
    now += 1e9;
    await off.vm.refresh();
    assert.equal(off.find("fetch").length, 0);
  } finally {
    Date.now = realNow;
  }
});
