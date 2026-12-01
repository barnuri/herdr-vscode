import { test } from "node:test";
import assert from "node:assert/strict";
import { aiHandoffPrompt, blameStatusText, commitEditorMessage, commitMessageBuffer, filterGraphCommits, issueListArgs, parseIssueList } from "../shared/gitops-c3-core.js";

test("issueListArgs and parseIssueList map gh issue rows", () => {
  assert.deepEqual(issueListArgs().slice(0, 4), ["issue", "list", "--state", "open"]);
  assert.deepEqual(issueListArgs({ mine: true }).slice(-2), ["--assignee", "@me"]);
  assert.deepEqual(parseIssueList("not json"), []);
  const rows = parseIssueList(JSON.stringify([
    { number: 4, title: "Fix x", state: "OPEN", author: { login: "ann" }, labels: [{ name: "bug" }], assignees: [{ login: "bob" }], url: "u", updatedAt: "t" },
    { title: "skip" },
  ]));
  assert.deepEqual(rows, [{ number: 4, title: "Fix x", state: "OPEN", author: "ann", labels: ["bug"], assignees: ["bob"], url: "u", updatedAt: "t" }]);
});

test("commitEditorMessage trims the Git editor file", () => {
  assert.equal(commitEditorMessage("  subject\n\nbody  \n"), "subject\n\nbody");
  assert.equal(commitMessageBuffer("  input  ", "fallback"), "input");
  assert.equal(commitMessageBuffer(" ", " fallback "), "fallback");
});

test("blameStatusText formats committed and uncommitted lines", () => {
  assert.equal(blameStatusText({ author: "Ada", time: 0, sha: "1234567890", summary: "Fix" }), "Ada · 12345678 · Fix");
  assert.equal(blameStatusText({ author: "Ada", time: 0, sha: "00000000", summary: "Working" }), "Ada · uncommitted · Working");
  assert.equal(blameStatusText(null), "");
});

test("AI handoff prompts stay read-only at the delivery boundary", () => {
  assert.match(aiHandoffPrompt("commit", "", "/repo"), /Work in \/repo/);
  assert.match(aiHandoffPrompt("commit"), /Do not commit/);
  assert.match(aiHandoffPrompt("conflict", "src/a.js"), /src\/a\.js/);
  assert.match(aiHandoffPrompt("conflict"), /Do not commit or mark/);
  assert.match(aiHandoffPrompt("pr", "#12"), /#12/);
  assert.match(aiHandoffPrompt("pr"), /Do not merge or post comments/);
});

test("filterGraphCommits matches hash, subject, author and refs", () => {
  const commits = [
    { hash: "abc123", subject: "Fix login", author: "Ann", refs: ["origin/main"] },
    { hash: "def456", subject: "Docs", author: "Bob", refs: ["tag: v2"] },
  ];
  assert.deepEqual(filterGraphCommits(commits, ""), [0, 1]);
  assert.deepEqual(filterGraphCommits(commits, "ABC"), [0]);
  assert.deepEqual(filterGraphCommits(commits, "bob"), [1]);
  assert.deepEqual(filterGraphCommits(commits, "v2"), [1]);
  assert.deepEqual(filterGraphCommits(commits, "missing"), []);
});
