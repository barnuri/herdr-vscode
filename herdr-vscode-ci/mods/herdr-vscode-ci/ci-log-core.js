// A CI job log (GitHub Actions or GitLab) as rows for the log viewer tab.
//   row = { text, kind: "group" | "error" | "warning" | "command" | "plain" }
// GitHub lines start with an ISO timestamp and carry ##[group] / ##[endgroup] / ##[error] / ##[warning]
// / [command] markers. GitLab traces carry section_start / section_end markers, \r progress
// rewrites and ANSI colours; a red line is an error, a yellow one a warning.

// oxlint-disable-next-line no-control-regex -- matches the ANSI escape byte on purpose
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07/g;
// oxlint-disable-next-line no-control-regex -- matches the ANSI escape byte on purpose
const ANSI_RED = /\x1b\[(?:[0-9;]*;)?(?:31|91)(?:;[0-9;]*)?m/;
// oxlint-disable-next-line no-control-regex -- matches the ANSI escape byte on purpose
const ANSI_YELLOW = /\x1b\[(?:[0-9;]*;)?(?:33|93)(?:;[0-9;]*)?m/;
const GITHUB_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z ?/;
const GITHUB_MARK = /^##\[(group|endgroup|error|warning|notice|debug|section)\](.*)$/;
const GITHUB_COMMAND = "[command]";
const GITHUB_STEP = "Run ";
const GITLAB_SECTION = /^section_(start|end):\d+:([^\r\s[]+)(?:\[[^\]]*\])?\r?/;
const GITLAB_ERROR = /^ERROR: /;
const GITLAB_WARNING = /^WARNING: /;
const BOM = /^\uFEFF/;
const TAB = /\t/g;
const TAB_SPACES = "    ";

/** @typedef {{ text: string, kind: "group" | "error" | "warning" | "command" | "plain" }} LogRow */
/** @typedef {{ rows: LogRow[], errors: number[], warnings: number[], failedStep: number }} JobLog */

/** @param {string} text */
const stripAnsi = (text) => text.replace(ANSI, "");

/** @param {string} raw @returns {LogRow | null} */
function githubRow(raw) {
  const line = raw.replace(GITHUB_TIME, "");
  const mark = GITHUB_MARK.exec(line);
  if (mark) {
    const [, name, rest] = mark;
    if (name === "endgroup") {
      return null;
    }
    const text = stripAnsi(rest);
    if (name === "group" || name === "section") {
      return { text, kind: "group" };
    }
    if (name === "error" || name === "warning") {
      return { text, kind: name };
    }
    return { text, kind: "plain" };
  }
  if (line.startsWith(GITHUB_COMMAND)) {
    return { text: stripAnsi(line.slice(GITHUB_COMMAND.length)), kind: "command" };
  }
  return colourRow(line);
}

/** @param {string} line @returns {LogRow} */
function colourRow(line) {
  const text = stripAnsi(line);
  if (ANSI_RED.test(line)) {
    return { text, kind: "error" };
  }
  if (ANSI_YELLOW.test(line)) {
    return { text, kind: "warning" };
  }
  return { text, kind: "plain" };
}

/** @param {string} raw @returns {LogRow | null} */
function gitlabRow(raw) {
  let line = raw;
  const section = GITLAB_SECTION.exec(line);
  if (section) {
    line = line.slice(section[0].length);
    if (section[1] === "end") {
      return null;
    }
    const title = stripAnsi(line.split("\r").pop() ?? "").trim();
    return { text: title || section[2], kind: "group" };
  }
  // A \r rewrites the line in a terminal: keep what was written last.
  const shown = line.split("\r").filter((part) => stripAnsi(part).length).pop() ?? "";
  const row = colourRow(shown);
  if (GITLAB_ERROR.test(row.text)) {
    return { ...row, kind: "error" };
  }
  if (GITLAB_WARNING.test(row.text) && row.kind === "plain") {
    return { ...row, kind: "warning" };
  }
  return row;
}

// The row to jump to for "the failed step": the step header above the first error.
// GitHub steps start with a "Run …" group; GitLab with a section. Falls back to the error itself.
/** @param {LogRow[]} rows @param {number} firstError @param {"github" | "gitlab"} provider */
function failedStepOf(rows, firstError, provider) {
  if (firstError < 0) {
    return -1;
  }
  let anyGroup = -1;
  for (let index = firstError; index >= 0; index--) {
    if (rows[index].kind !== "group") {
      continue;
    }
    if (provider === "gitlab" || rows[index].text.startsWith(GITHUB_STEP)) {
      return index;
    }
    if (anyGroup < 0) {
      anyGroup = index;
    }
  }
  return anyGroup >= 0 ? anyGroup : firstError;
}

/** @param {string | null | undefined} text @param {"github" | "gitlab"} provider @returns {JobLog} */
export function parseJobLog(text, provider) {
  const lines = String(text ?? "").replace(BOM, "").replace(/\r\n/g, "\n").split("\n");
  if (lines.at(-1) === "") {
    lines.pop();
  }
  /** @type {LogRow[]} */
  const rows = [];
  for (const raw of lines) {
    const row = provider === "gitlab" ? gitlabRow(raw) : githubRow(raw);
    if (row) {
      rows.push({ ...row, text: row.text.replace(TAB, TAB_SPACES) });
    }
  }
  /** @type {number[]} */
  const errors = [];
  /** @type {number[]} */
  const warnings = [];
  rows.forEach((row, index) => {
    if (row.kind === "error") {
      errors.push(index);
    } else if (row.kind === "warning") {
      warnings.push(index);
    }
  });
  return { rows, errors, warnings, failedStep: failedStepOf(rows, errors[0] ?? -1, provider) };
}

// The next (direction 1) or previous (-1) error row from `from`, wrapping around; -1 when there is none.
/** @param {number[]} errors @param {number} from @param {1 | -1} direction */
export function nextError(errors, from, direction) {
  if (!errors.length) {
    return -1;
  }
  if (direction > 0) {
    return errors.find((index) => index > from) ?? errors[0];
  }
  for (let at = errors.length - 1; at >= 0; at--) {
    if (errors[at] < from) {
      return errors[at];
    }
  }
  return errors[errors.length - 1];
}

// The widest row in characters, so the list can scroll sideways instead of clipping.
/** @param {LogRow[]} rows */
export function widestRow(rows) {
  let widest = 0;
  for (const row of rows) {
    widest = Math.max(widest, row.text.length);
  }
  return widest;
}
