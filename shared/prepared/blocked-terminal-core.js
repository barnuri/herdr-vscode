const COMMAND_START = "commandStart";
const COMMAND_END = "commandEnd";
const EXIT_CODE = "exitCode";
const OUTPUT = "output";
export const TERMINAL_EVENT_TYPES = Object.freeze([COMMAND_START, COMMAND_END, EXIT_CODE, OUTPUT]);

/** @param {{ type?: unknown, terminal?: unknown, command?: unknown, code?: unknown, text?: unknown }} event */
export function parseTerminalEvent(event) {
  const type = typeof event?.type === "string" ? event.type : "";
  if (!TERMINAL_EVENT_TYPES.includes(type) || typeof event?.terminal !== "string" || !event.terminal) {
    return null;
  }
  return {
    type,
    terminal: event.terminal,
    command: typeof event.command === "string" ? event.command : null,
    code: typeof event.code === "number" ? event.code : null,
    text: typeof event.text === "string" ? event.text : "",
  };
}

/** @param {{ status?: string, command?: string | null, marks?: string[] }} state @param {ReturnType<typeof parseTerminalEvent>} event */
export function reduceTerminalEvent(state = {}, event) {
  if (!event) {
    return { ...state };
  }
  const marks = Array.isArray(state.marks) ? state.marks : [];
  if (event.type === COMMAND_START) {
    return { ...state, status: "running", command: event.command, marks };
  }
  if (event.type === COMMAND_END || event.type === EXIT_CODE) {
    return { ...state, status: event.code === 0 ? "success" : "error", exitCode: event.code, marks: [...marks, event.type] };
  }
  return { ...state };
}

/** @param {string[]} patterns @param {string} output */
export function terminalQuickFixes(patterns, output) {
  return patterns.flatMap(/** @returns {string[]} */ (pattern) => String(output).match(new RegExp(pattern, "gi")) ?? []);
}
