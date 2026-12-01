import { test } from "node:test";
import assert from "node:assert/strict";
import { rebaseTerminalArgs, shellWord, worktreePathFor } from "../shared/gitops-graph-core.js";

test("graph helpers build safe rebase and worktree values", () => {
  assert.deepEqual(rebaseTerminalArgs("abc123"), ["rebase", "-i", "--rebase-merges", "abc123^"]);
  assert.equal(shellWord("a'b"), `'a'"'"'b'`);
  assert.equal(worktreePathFor("/repo/", "1234567890"), "/repo-worktrees/12345678");
});
