export const EDITOR_CAPABILITY_COMMANDS = Object.freeze([
  { id: "debug.toggleBreakpoint", title: "Toggle Breakpoint" },
  { id: "debug.toggleConditionalBreakpoint", title: "Toggle Conditional Breakpoint" },
  { id: "debug.runToCursor", title: "Run to Cursor" },
  { id: "testing.runAtCursor", title: "Run Test at Cursor" },
  { id: "testing.debugAtCursor", title: "Debug Test at Cursor" },
]);

/** @typedef {{ path: string, line: number, column: number, kind: "line" | "conditional" | "logpoint", condition?: string, enabled: boolean }} Breakpoint */

/** @param {Breakpoint[]} breakpoints @param {Pick<Breakpoint, "path" | "line" | "kind" | "condition">} candidate */
export function toggleBreakpoint(breakpoints, candidate) {
  const found = breakpoints.findIndex((item) => item.path === candidate.path && item.line === candidate.line && item.kind === candidate.kind && item.condition === candidate.condition);
  if (found >= 0) {
    return breakpoints.filter((_, index) => index !== found);
  }
  return [...breakpoints, { column: 1, enabled: true, ...candidate }];
}

/** @param {Array<{ line: number, executed?: number, covered?: boolean }>} lines */
export function coverageMarks(lines) {
  return lines.map((line) => ({ line: line.line, state: line.covered === false || line.executed === 0 ? "uncovered" : "covered" }));
}

/** @param {{ path: string, line: number, text: string }} failure */
export function failurePeek(failure) {
  return { path: failure.path, line: failure.line, message: failure.text, kind: "test-failure" };
}
