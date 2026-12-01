import assert from "node:assert/strict";
import test from "node:test";
import { agentLaunchArgs, agentSessions, agentSlashCommand, aiReviewPrompt, attachmentText, harnessOf, sessionHistory } from "../shared/ai-core.js";

test("detects agent sessions without treating shells as agents", () => {
  assert.equal(harnessOf("Claude Code"), "claude");
  assert.equal(harnessOf("unknown harness"), "opencode");
  assert.deepEqual(agentSessions([
    { address: "a", live: true, name: "opencode", title: "Fix tests" },
    { address: "b", live: true, name: "zsh" },
    { address: "c", live: false, name: "claude" },
  ]), [{ address: "a", cwd: null, title: "Fix tests", status: null, harness: "opencode" }]);
});

test("builds launch args and harness actions", () => {
  assert.deepEqual(agentLaunchArgs({ harness: "claude", model: "sonnet" }), ["claude", "--model", "sonnet"]);
  assert.deepEqual(agentLaunchArgs({ harness: "copilot", model: "ignored" }), ["copilot"]);
  assert.equal(agentSlashCommand({ harness: "opencode", command: "tools" }), "/mcp");
  assert.equal(agentSlashCommand({ harness: "codex", command: "sessions" }), "resume");
});

test("builds context attachments and review prompts", () => {
  assert.equal(attachmentText(["one.js", "", "two.js"]), "@one.js @two.js");
  assert.match(aiReviewPrompt({ root: "/repo", files: ["src/a.js"] }), /Repository: \/repo/u);
  assert.match(aiReviewPrompt({ files: [] }), /unstaged and staged/u);
});

test("keeps the latest transcript lines and removes blank lines", () => {
  const history = Array.from({ length: 100 }, (_, index) => `line ${index}`);
  assert.equal(sessionHistory(`${history.join("\n")}\n\n`).length, 80);
  assert.equal(sessionHistory(history.join("\n"))[0], "line 20");
});
