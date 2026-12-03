import { test } from "node:test";
import assert from "node:assert/strict";
import { aiHandoffPrompt, blameStatusText, commitDraftFile, commitMessageBuffer, filterGraphCommits, issueListArgs, parseIssueList, undoCommitMessage } from "../shared/gitops-c3-core.js";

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

const session = { id: "current", repo: { root: "/src/repo", on: null } };
const draft = { ...session, text: "  subject\n\nbody  \n" };

test("commit message uses a saved draft only from the active editor session", () => {
  assert.equal(commitMessageBuffer(" ", null, { ...draft, text: "previous commit" }), "");
  assert.equal(commitMessageBuffer(" ", session, draft), "subject\n\nbody");
  assert.equal(commitMessageBuffer("  typed message  ", session, draft), "typed message");
  assert.equal(commitMessageBuffer("", session, { ...draft, text: null }), "");
  assert.equal(commitMessageBuffer("", session, { ...draft, id: "older" }), "");
});

test("commit message rejects drafts from a different worktree or machine", () => {
  assert.equal(commitMessageBuffer("", session, { ...draft, repo: { ...draft.repo, root: "/src/worktree" } }), "");
  assert.equal(commitMessageBuffer("", session, { ...draft, repo: { ...draft.repo, on: "remote" } }), "");
});

test("a fresh commit draft lives beside the Git message path, never at the same path", () => {
  assert.deepEqual(commitDraftFile("/src/repo/.git/COMMIT_EDITMSG\n", "one"), { root: "/src/repo/.git", rel: "COMMIT_EDITMSG.herdr-one" });
  assert.deepEqual(commitDraftFile("/src/repo with spaces/.git/worktrees/feature/COMMIT_EDITMSG\n", "two"), { root: "/src/repo with spaces/.git/worktrees/feature", rel: "COMMIT_EDITMSG.herdr-two" });
  assert.throws(() => commitDraftFile(".git/COMMIT_EDITMSG\n", "three"), /absolute commit message path/);
  assert.throws(() => commitDraftFile("/src/repo/.git\n", "three"), /absolute commit message path/);
});

test("undo detail describes whether the commit message was restored", () => {
  const restored = undoCommitMessage(" ", "Subject\n\nBody\n");
  assert.equal(restored.message, "Subject\n\nBody");
  assert.match(restored.detail, /message was restored in the commit box/);
  const kept = undoCommitMessage("my draft", "Subject\n");
  assert.equal(kept.message, "");
  assert.match(kept.detail, /existing text in the commit box was kept/);
  for (const previous of [null, "\n"]) {
    assert.equal(undoCommitMessage("", previous).message, "");
    assert.match(undoCommitMessage("", previous).detail, /No commit message was restored/);
  }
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
