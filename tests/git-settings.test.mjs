import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { SETTINGS } from "../shared/settings-schema.js";
import {
  GIT_DEFAULTS, readGitSettings, autofetchPeriodSeconds, autofetchDue, fetchArgs, pullArgs, pushArgs, commitArgs,
  postCommitThen, applySmartCommit, prefixedBranchName, stashRestoreArgs,
} from "../mods/herdr-vscode-changes/git-settings-core.js";

const panel = fs.readFileSync(new URL("../mods/herdr-vscode-changes/panel.js", import.meta.url), "utf8");

test("every git setting is in the schema with the code's default", () => {
  const specs = SETTINGS.filter((spec) => spec.section === "git");
  assert.deepEqual(specs.map((spec) => spec.key).toSorted(), Object.keys(GIT_DEFAULTS).toSorted());
  for (const spec of specs) {
    assert.deepEqual(spec.default, GIT_DEFAULTS[/** @type {keyof typeof GIT_DEFAULTS} */ (spec.key)], spec.key);
  }
});

test("readGitSettings applies defaults and normalizes bad values", () => {
  assert.deepEqual(readGitSettings((_s, _k, fallback) => fallback), GIT_DEFAULTS);
  const bad = readGitSettings((_s, key) => ({ autofetchPeriod: 5, postCommitCommand: "rm", branchPrefix: "  feat/ ", autofetch: "yes" })[key]);
  assert.equal(bad.autofetchPeriod, 30);
  assert.equal(bad.postCommitCommand, "none");
  assert.equal(bad.branchPrefix, "feat/");
  assert.equal(bad.autofetch, false);
});

test("autofetch is due only when on and the period has passed", () => {
  const base = { enabled: true, periodSeconds: 60, lastAt: 1000, now: 1000 };
  assert.equal(autofetchDue(base), false);
  assert.equal(autofetchDue({ ...base, now: 1000 + 59_999 }), false);
  assert.equal(autofetchDue({ ...base, now: 1000 + 60_000 }), true);
  assert.equal(autofetchDue({ ...base, enabled: false, now: 1e9 }), false);
  assert.equal(autofetchDue({ ...base, lastAt: null, now: 1e9 }), false);
  assert.equal(autofetchDue({ ...base, periodSeconds: 1, now: 1000 + 29_000 }), false, "period is raised to 30 s");
  assert.equal(autofetchPeriodSeconds("abc"), 180);
});

test("git argument builders", () => {
  assert.deepEqual(fetchArgs(), ["fetch", "--prune"]);
  assert.deepEqual(fetchArgs({ prune: false, all: true }), ["fetch", "--all"]);
  assert.deepEqual(pullArgs(), ["pull"]);
  assert.deepEqual(pullArgs({ autoStash: true }), ["pull", "--autostash"]);
  assert.deepEqual(pushArgs(), ["push"]);
  assert.deepEqual(pushArgs({ followTags: true }), ["push", "--follow-tags"]);
  assert.deepEqual(pushArgs({ force: true }), ["push", "--force-with-lease"]);
  assert.deepEqual(pushArgs({ force: true, withLease: false }), ["push", "--force"]);
  assert.deepEqual(commitArgs({ message: "m" }), ["commit", "-m", "m"]);
  assert.deepEqual(commitArgs({ amend: true, signOff: true, message: "m" }), ["commit", "--amend", "--signoff", "-m", "m"]);
  assert.deepEqual(stashRestoreArgs("pop"), ["stash", "pop"]);
  assert.deepEqual(stashRestoreArgs("apply", "stash@{1}"), ["stash", "apply", "stash@{1}"]);
});

test("post-commit command is push or sync, else none", () => {
  assert.equal(postCommitThen("push"), "push");
  assert.equal(postCommitThen("sync"), "sync");
  assert.equal(postCommitThen("none"), null);
  assert.equal(postCommitThen("rm -rf"), null);
});

test("smart commit off turns Commit All into a disabled Commit", () => {
  const all = { kind: "commitAll", label: "Commit All", enabled: true, tip: "x" };
  assert.equal(applySmartCommit(all, true), all);
  const off = applySmartCommit(all, false);
  assert.deepEqual([off.kind, off.label, off.enabled], ["commit", "Commit", false]);
  const staged = { kind: "commit", label: "Commit", enabled: true, tip: "x" };
  assert.equal(applySmartCommit(staged, false), staged);
});

test("branch prefix is added once", () => {
  assert.equal(prefixedBranchName("feat/", "login"), "feat/login");
  assert.equal(prefixedBranchName("feat/", "feat/login"), "feat/login");
  assert.equal(prefixedBranchName("", "login"), "login");
});

test("the panel wires each git setting", () => {
  for (const needle of ["autofetchIfDue(cx)", "applySmartCommit(", "postCommitThen(gitSettings().postCommitCommand)", "pullArgs({ autoStash", "pushArgs({ followTags", "commitArgs({", "gitSettings().branchPrefix", "forcePush", "stashRestoreArgs(\"pop\")", "stashRestoreArgs(\"apply\")", "fetchAll"]) {
    assert.ok(panel.includes(needle), needle);
  }
});
