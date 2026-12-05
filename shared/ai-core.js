export const HARNESS_COMMANDS = Object.freeze({
  opencode: Object.freeze({ argv: ["opencode"], model: ["/model"], sessions: ["/sessions"], tools: ["/mcp"] }),
  claude: Object.freeze({ argv: ["claude"], model: ["/model"], sessions: ["/resume"], tools: ["/mcp"] }),
  codex: Object.freeze({ argv: ["codex"], model: ["--help"], sessions: ["resume"], tools: ["--help"] }),
  copilot: Object.freeze({ argv: ["copilot"], model: ["/model"], sessions: ["/resume"], tools: ["/mcp"] }),
});

/** @param {unknown} value */
export function harnessOf(value) {
  const text = String(value ?? "").toLowerCase();
  return Object.keys(HARNESS_COMMANDS).find((name) => text.includes(name)) ?? "opencode";
}

/** @param {unknown[]} terminals */
export function agentSessions(terminals) {
  return terminals
    .filter((terminal) => {
      const item = /** @type {any} */ (terminal ?? {});
      const identity = String(item.app ?? item.agent ?? item.program?.name ?? item.name ?? item.title ?? "").toLowerCase();
      return item.live !== false && Boolean(item.agent || item.status || item.program?.agent || Object.keys(HARNESS_COMMANDS).some((name) => identity.includes(name)));
    })
    .map((terminal) => {
      const item = /** @type {any} */ (terminal);
      const address = String(item.address ?? item.terminal ?? "");
      const harness = harnessOf(item.app ?? item.agent ?? item.program?.name ?? item.name ?? item.title);
      return {
        address,
        cwd: item.cwd ?? null,
        title: String(item.title ?? item.name ?? item.program?.name ?? harness),
        status: item.status ?? null,
        harness,
      };
    })
    .filter((session) => session.address);
}

/** @param {string} harness */
export function agentHarness(harness) {
  const commands = /** @type {Record<string, typeof HARNESS_COMMANDS[keyof typeof HARNESS_COMMANDS]>} */ (HARNESS_COMMANDS);
  return commands[harness] ?? HARNESS_COMMANDS.opencode;
}

/** @param {{harness?: string, model?: string}} input */
export function agentLaunchArgs({ harness = "opencode", model = "" } = {}) {
  const selected = agentHarness(harness);
  const args = [...selected.argv];
  const chosen = String(model).trim();
  if (chosen && harness === "opencode") {
    args.push("--model", chosen);
  } else if (chosen && harness === "claude") {
    args.push("--model", chosen);
  } else if (chosen && harness === "codex") {
    args.push("--model", chosen);
  }
  return args;
}

/** @param {{harness: string, command: "model"|"sessions"|"tools"}} input */
export function agentSlashCommand({ harness, command }) {
  const words = agentHarness(harness)[command];
  return words.join(" ");
}

/** @param {string[]} paths */
export function attachmentText(paths) {
  return paths.filter(Boolean).map((path) => `@${path}`).join(" ");
}

/** @param {{files?: string[], root?: string}} input */
export function aiReviewPrompt({ files = [], root = "" } = {}) {
  const scope = files.filter(Boolean).map((path) => `- ${path}`).join("\n");
  return [
    "Review the current AI changes before commit.",
    root ? `Repository: ${root}` : "",
    scope ? `Focus files:\n${scope}` : "Focus on the current unstaged and staged changes.",
    "Run the relevant diff and tests. Report bugs first, with exact file and line.",
  ].filter(Boolean).join("\n");
}

/** @param {unknown} text */
export function sessionHistory(text) {
  return String(text ?? "").split(/\r?\n/u).filter((line) => line.trim()).slice(-80);
}

const MODEL_FLAG_AGENTS = new Set(["opencode", "claude", "codex"]);

// The Quick Chat picker lists `knownAgents()` entries that are installed and start with a command.
// The agent of the "ai.harness" setting comes first, the rest keep Herdr's order (most picked first).
/** @param {{key?: string, name?: string, run?: string[], installed?: boolean}[]} known @param {string} [harness] */
export function installedAgents(known, harness = "") {
  const usable = (Array.isArray(known) ? known : []).filter((agent) => agent?.installed === true && Array.isArray(agent.run) && agent.run.length > 0);
  const preferred = usable.filter((agent) => agent.key === harness);
  return [...preferred, ...usable.filter((agent) => agent.key !== harness)];
}

/** @param {{key?: string, run?: string[]}} agent @param {string} [model] */
export function knownAgentArgv(agent, model = "") {
  const chosen = String(model ?? "").trim();
  return [...(agent.run ?? []), ...(chosen && MODEL_FLAG_AGENTS.has(agent.key ?? "") ? ["--model", chosen] : [])];
}

// Addresses of the agent rows in the order the Running view shows them: the folder tree when given, else the flat folders.
/** @param {any[]} folders @param {any[]} [tree] @returns {string[]} */
export function agentOrder(folders, tree = []) {
  /** @param {any[]} nodes @returns {string[]} */
  const walk = (nodes) => nodes.flatMap((node) => [...(node.type === "folder" ? folderAgents(node.folder) : []), ...walk(node.children ?? [])]);
  return [...new Set(tree.length ? walk(tree) : folders.flatMap(folderAgents))];
}

/** @param {any} folder @returns {string[]} */
function folderAgents(folder) {
  return folder.rows.filter((/** @type {any} */ row) => row.kind === "agent" && row.terminal).map((/** @type {any} */ row) => String(row.terminal));
}

// The Dock badge text: how many agents wait for the person ("blocked"), "" for none.
/** @param {{status?: string|null}[]} agents */
export function attentionBadge(agents) {
  const count = agents.filter((agent) => agent?.status === "blocked").length;
  return count > 0 ? String(count) : "";
}
