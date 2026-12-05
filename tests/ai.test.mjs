import assert from "node:assert/strict";
import test from "node:test";
import { agentLaunchArgs, agentSessions, agentSlashCommand, aiReviewPrompt, attachmentText, harnessOf, sessionHistory, installedAgents, knownAgentArgv, agentOrder, attentionBadge } from "../shared/ai-core.js";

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

test("Quick Chat picker lists only installed agents, the configured harness first", () => {
  const known = [
    { key: "claude", name: "Claude Code", run: ["claude"], installed: true },
    { key: "codex", name: "Codex", run: ["codex"], installed: false },
    { key: "opencode", name: "OpenCode", run: ["opencode"], installed: true },
    { key: "empty", name: "No command", run: [], installed: true },
  ];
  assert.deepEqual(installedAgents(known, "opencode").map((agent) => agent.key), ["opencode", "claude"]);
  assert.deepEqual(installedAgents(known, "codex").map((agent) => agent.key), ["claude", "opencode"]);
  assert.deepEqual(installedAgents(null), []);
  assert.deepEqual(knownAgentArgv(known[0], " opus "), ["claude", "--model", "opus"]);
  assert.deepEqual(knownAgentArgv({ key: "copilot", run: ["copilot"] }, "x"), ["copilot"]);
});

test("agent order follows the Running view rows, flat or tree", () => {
  const row = (terminal, kind = "agent") => ({ terminal, kind });
  const folders = [{ rows: [row("b"), row("sh", "terminal"), row("a")] }, { rows: [row("c"), row("a")] }];
  assert.deepEqual(agentOrder(folders), ["b", "a", "c"]);
  const tree = [{ type: "dir", children: [{ type: "folder", folder: folders[1], children: [] }, { type: "folder", folder: folders[0], children: [] }] }];
  assert.deepEqual(agentOrder(folders, tree), ["c", "a", "b"]);
});

test("badge counts blocked agents and clears at zero", () => {
  assert.equal(attentionBadge([{ status: "blocked" }, { status: "working" }, { status: "blocked" }]), "2");
  assert.equal(attentionBadge([{ status: "done" }, { status: null }]), "");
  assert.equal(attentionBadge([]), "");
});
