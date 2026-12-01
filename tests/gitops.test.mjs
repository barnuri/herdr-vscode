import { test } from "node:test";
import assert from "node:assert/strict";
import { prListArgs, parsePrList, parseWorktreeList, splitRemoteBranch, deleteRemoteBranchArgs, deleteBranchArgs, renameBranchArgs, integrateArgs, cloneFolderName } from "../shared/gitops-core.js";

test("prListArgs: open by default, --author @me when mine", () => {
  assert.deepEqual(prListArgs().slice(0, 4), ["pr", "list", "--state", "open"]);
  assert.ok(prListArgs().includes("--json"));
  assert.deepEqual(prListArgs({ mine: true }).slice(-2), ["--author", "@me"]);
});

test("parsePrList: maps gh pr list --json rows", () => {
  const stdout = JSON.stringify([
    { number: 12, title: "Add x", headRefName: "feat/x", baseRefName: "master", author: { login: "bar" }, isDraft: true, url: "https://github.com/o/r/pull/12", updatedAt: "2026-11-30T10:00:00Z", reviewDecision: "APPROVED" },
    { number: 13, title: "No author", headRefName: "fix/y", baseRefName: "main" },
    { title: "no number" },
  ]);
  const rows = parsePrList(stdout);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], { number: 12, title: "Add x", head: "feat/x", base: "master", author: "bar", draft: true, url: "https://github.com/o/r/pull/12", updatedAt: "2026-11-30T10:00:00Z", review: "APPROVED" });
  assert.equal(rows[1].author, "");
  assert.equal(rows[1].draft, false);
});

test("parsePrList: bad or empty input gives []", () => {
  assert.deepEqual(parsePrList(""), []);
  assert.deepEqual(parsePrList("not json"), []);
  assert.deepEqual(parsePrList("{}"), []);
});

test("parseWorktreeList: main, branch, detached, locked, prunable", () => {
  const stdout = [
    "worktree /r/main", "HEAD aaa", "branch refs/heads/master", "",
    "worktree /r/wt/a b", "HEAD bbb", "branch refs/heads/feat/a", "locked reason here", "",
    "worktree /r/wt/c", "HEAD ccc", "detached", "prunable gitdir file points to non-existent location", "",
  ].join("\n");
  const rows = parseWorktreeList(stdout);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0], { path: "/r/main", head: "aaa", branch: "master", detached: false, bare: false, locked: false, prunable: false, main: true });
  assert.equal(rows[1].path, "/r/wt/a b");
  assert.equal(rows[1].branch, "feat/a");
  assert.equal(rows[1].locked, true);
  assert.equal(rows[1].main, false);
  assert.equal(rows[2].branch, null);
  assert.equal(rows[2].detached, true);
  assert.equal(rows[2].prunable, true);
});

test("parseWorktreeList: bare repo and empty input", () => {
  assert.deepEqual(parseWorktreeList(""), []);
  assert.equal(parseWorktreeList("worktree /r.git\nbare\n")[0].bare, true);
});

test("branch argument builders", () => {
  assert.deepEqual(splitRemoteBranch("origin/feat/x"), { remote: "origin", branch: "feat/x" });
  assert.equal(splitRemoteBranch("main"), null);
  assert.deepEqual(deleteRemoteBranchArgs("origin/feat/x"), ["push", "origin", "--delete", "feat/x"]);
  assert.equal(deleteRemoteBranchArgs("x"), null);
  assert.deepEqual(deleteBranchArgs("a", false), ["branch", "-d", "a"]);
  assert.deepEqual(deleteBranchArgs("a", true), ["branch", "-D", "a"]);
  assert.deepEqual(renameBranchArgs("a", "b"), ["branch", "-m", "a", "b"]);
  assert.deepEqual(integrateArgs("merge", "dev"), ["merge", "dev"]);
  assert.deepEqual(integrateArgs("rebase", "dev"), ["rebase", "dev"]);
});

test("cloneFolderName: https, ssh, trailing slash, bad", () => {
  assert.equal(cloneFolderName("https://github.com/o/repo.git"), "repo");
  assert.equal(cloneFolderName("git@github.com:o/repo.git"), "repo");
  assert.equal(cloneFolderName("https://github.com/o/repo/"), "repo");
  assert.equal(cloneFolderName(""), null);
});

test("worktreePath and worktreeAddArgs", async () => {
  const { worktreePath, worktreeAddArgs } = await import("../shared/gitops-core.js");
  assert.equal(worktreePath("/r/app/", "feat/x"), "/r/app-feat-x");
  assert.deepEqual(worktreeAddArgs("/r/app", "feat/x", false), ["worktree", "add", "-b", "feat/x", "/r/app-feat-x"]);
  assert.deepEqual(worktreeAddArgs("/r/app", "dev", true), ["worktree", "add", "/r/app-dev", "dev"]);
});

test("pushMessageHistory and stepHistory", async () => {
  const { pushMessageHistory, stepHistory } = await import("../shared/gitops-core.js");
  assert.deepEqual(pushMessageHistory(["a", "b"], " b "), ["b", "a"]);
  assert.deepEqual(pushMessageHistory(["a"], "  "), ["a"]);
  assert.equal(stepHistory(-1, 1, 2), 0);
  assert.equal(stepHistory(1, 1, 2), 1);
  assert.equal(stepHistory(0, -1, 2), -1);
  assert.equal(stepHistory(-1, -1, 2), -1);
});

import { prViewArgs, parsePrView, checksSummary, prCheck } from "../shared/gitops-core.js";

test("prViewArgs/parsePrView: the PR overview shape (PR-05)", () => {
  assert.deepEqual(prViewArgs(7).slice(0, 4), ["pr", "view", "7", "--json"]);
  assert.equal(parsePrView("not json"), null);
  assert.equal(parsePrView("{}"), null);
  const view = parsePrView(JSON.stringify({
    number: 7, title: "T", body: "a\r\nb", state: "OPEN", isDraft: false, author: { login: "me" }, headRefName: "f", baseRefName: "main",
    url: "https://x/pull/7", reviewDecision: "APPROVED", mergeable: "MERGEABLE", additions: 3, deletions: 1,
    statusCheckRollup: [
      { __typename: "CheckRun", name: "test", workflowName: "CI", status: "COMPLETED", conclusion: "SUCCESS", detailsUrl: "d1" },
      { __typename: "CheckRun", name: "lint", workflowName: "lint", status: "IN_PROGRESS", conclusion: "" },
      { __typename: "StatusContext", context: "ext", state: "FAILURE", targetUrl: "d3" },
    ],
    reviews: [{ author: { login: "r" }, state: "COMMENTED" }, { author: { login: "r" }, state: "APPROVED" }],
    files: [{ path: "a.js", additions: 3, deletions: 1 }, { additions: 1 }],
  }));
  assert.equal(view.body, "a\nb");
  assert.deepEqual(view.checks[0], { name: "CI / test", kind: "success", url: "d1" });
  assert.equal(view.checks[1].name, "lint");
  assert.deepEqual(view.checks[2], { name: "ext", kind: "failure", url: "d3" });
  assert.equal(checksSummary(view.counts), "1 failed · 1 running · 1 passed");
  assert.deepEqual(view.reviews, [{ author: "r", state: "APPROVED" }]);
  assert.deepEqual(view.files, [{ path: "a.js", additions: 3, deletions: 1 }]);
  assert.equal(checksSummary({}), "");
  assert.equal(prCheck({ context: "c", state: "PENDING" }).kind, "queued");
});
