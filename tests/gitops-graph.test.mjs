import { test } from "node:test";
import assert from "node:assert/strict";
import { rebaseControlArgs, rebaseTerminalArgs, rebaseTodoArgs, shellWord, worktreePathFor } from "../shared/gitops-graph-core.js";

test("graph helpers build safe rebase and worktree values", () => {
  assert.deepEqual(rebaseTerminalArgs("abc123"), ["rebase", "-i", "--rebase-merges", "abc123^"]);
  assert.equal(shellWord("a'b"), `'a'"'"'b'`);
  assert.equal(worktreePathFor("/repo/", "1234567890"), "/repo-worktrees/12345678");
  assert.deepEqual(rebaseTodoArgs("abc123"), ["rebase", "-i", "--rebase-merges", "--update-refs", "abc123^"]);
  assert.deepEqual(rebaseControlArgs("continue"), ["rebase", "--continue"]);
  assert.equal(rebaseControlArgs("delete"), null);
});
