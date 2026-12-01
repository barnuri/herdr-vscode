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
