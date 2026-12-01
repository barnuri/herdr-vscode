// .vscode/tasks.json support (TK-05), variable substitution (TK-11), problem matchers (TK-07) and
// watch-mode cycles (PB-01). Pure: callers read the file and pass the text. Tasks use the Task
// shape of shared/tasks-core.js, with source "workspace".

import { parseJsonc } from "./jsonc.js";

/** @typedef {{ regexp: string, file?: number, line?: number, column?: number, severity?: number, message?: number, code?: number, loop?: boolean }} MatcherPattern */
/** @typedef {{ owner?: string, severity?: string, fileLocation?: string | string[], pattern: MatcherPattern | MatcherPattern[], background?: { beginsPattern?: string | { regexp: string }, endsPattern?: string | { regexp: string } } }} Matcher */

export const TASKS_FILE = ".vscode/tasks.json";

// VS Code's built-in matchers (src/vs/workbench/contrib/tasks/common/problemMatcher.ts).
/** @type {Record<string, Matcher>} */
export const BUILTIN_MATCHERS = {
  $tsc: { owner: "typescript", fileLocation: "relative", pattern: { regexp: "^([^\\s].*)[\\(:](\\d+)[,:](\\d+)(?:\\):\\s+|\\s+-\\s+)(error|warning|info)\\s+TS(\\d+)\\s*:\\s*(.*)$", file: 1, line: 2, column: 3, severity: 4, code: 5, message: 6 } },
  "$tsc-watch": {
    owner: "typescript",
    fileLocation: "relative",
    pattern: { regexp: "^([^\\s].*)[\\(:](\\d+)[,:](\\d+)(?:\\):\\s+|\\s+-\\s+)(error|warning|info)\\s+TS(\\d+)\\s*:\\s*(.*)$", file: 1, line: 2, column: 3, severity: 4, code: 5, message: 6 },
    background: { beginsPattern: "^\\s*(?:message TS6032:|\\[?\\D*.{1,2}[:.].{1,2}[:.].{1,2}\\D*(├\\D*\\d{1,2}\\D+┤)?(?:\\]| -)) (Starting compilation in watch mode|File change detected\\. Starting incremental compilation)\\.\\.\\.", endsPattern: "^\\s*(?:message TS6042:|\\[?\\D*.{1,2}[:.].{1,2}[:.].{1,2}\\D*(├\\D*\\d{1,2}\\D+┤)?(?:\\]| -)) (?:Compilation complete\\.|Found \\d+ errors?\\.) Watching for file changes\\." },
  },
  "$eslint-compact": { owner: "eslint", fileLocation: "absolute", pattern: { regexp: "^(.+):\\sline\\s(\\d+),\\scol\\s(\\d+),\\s(Error|Warning|Info)\\s-\\s(.+)\\s\\((.+)\\)$", file: 1, line: 2, column: 3, severity: 4, message: 5, code: 6 } },
  "$eslint-stylish": {
    owner: "eslint",
    fileLocation: "absolute",
    pattern: [
      { regexp: "^((?:[a-zA-Z]:)*[./\\\\]+.*?)$", file: 1 },
      { regexp: "^\\s+(\\d+):(\\d+)\\s+(error|warning|info)\\s+(.+?)(?:\\s\\s+(.*))?$", line: 1, column: 2, severity: 3, message: 4, code: 5, loop: true },
    ],
  },
  $gcc: { owner: "cpp", fileLocation: "relative", pattern: { regexp: "^(.*?):(\\d+):(\\d*):?\\s+(?:fatal\\s+)?(warning|error):\\s+(.*)$", file: 1, line: 2, column: 3, severity: 4, message: 5 } },
  $go: { owner: "go", fileLocation: "relative", pattern: { regexp: "^([^:]*: )?((.:)?[^:]*):(\\d+)(:(\\d+))?: (.*)$", file: 2, line: 4, column: 6, message: 7 } },
};

/**
 * @typedef {{ id: string, source: string, name: string, label: string, detail: string, argv: string[], cwd: string, group: "build" | "test" | null, isDefault: boolean, isBackground: boolean, matchers: Matcher[], dependsOn: string[], dependsOrder?: string, env: Record<string, string>, presentation?: Record<string, unknown>, runOptions?: Record<string, unknown> }} WorkspaceTask
 */

// Variables a task may use (TK-11): ${workspaceFolder}, ${file}, ${env:NAME}, ...
/** @param {string} text @param {{ workspaceFolder?: string, file?: string, lineNumber?: number, selectedText?: string, env?: Record<string, string | undefined>, cwd?: string, pathSeparator?: string }} context */
export function substitute(text, context = {}) {
  const folder = context.workspaceFolder ?? "";
  const file = context.file ?? "";
  const rel = folder && file.startsWith(`${folder}/`) ? file.slice(folder.length + 1) : file;
  const base = file.split("/").pop() ?? "";
  const dot = base.lastIndexOf(".");
  const dir = file.slice(0, file.lastIndexOf("/"));
  /** @type {Record<string, string>} */
  const values = {
    workspaceFolder: folder,
    workspaceRoot: folder,
    workspaceFolderBasename: folder.split("/").pop() ?? "",
    file,
    relativeFile: rel,
    relativeFileDirname: rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "",
    fileBasename: base,
    fileBasenameNoExtension: dot > 0 ? base.slice(0, dot) : base,
    fileExtname: dot > 0 ? base.slice(dot) : "",
    fileDirname: dir,
    fileDirnameBasename: dir.split("/").pop() ?? "",
    lineNumber: context.lineNumber ? String(context.lineNumber) : "",
    selectedText: context.selectedText ?? "",
    cwd: context.cwd ?? folder,
    pathSeparator: context.pathSeparator ?? "/",
    "/": context.pathSeparator ?? "/",
  };
  return String(text).replace(/\$\{([^}]+)\}/g, (all, name) => {
    if (name.startsWith("env:")) {
      return context.env?.[name.slice(4)] ?? "";
    }
    return name in values ? values[name] : all;
  });
}

/** @param {string} arg */
const shellQuote = (arg) => (/^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, "'\\''")}'`);

/** @param {unknown} value @returns {string} */
const argText = (value) => (typeof value === "object" && value ? String(/** @type {any} */ (value).value ?? "") : String(value ?? ""));

// The argv of one task entry: "shell" tasks run through sh -c, "process" tasks run directly.
/** @param {any} entry @param {(text: string) => string} sub */
function taskArgv(entry, sub) {
  const command = sub(argText(entry.command));
  const args = (Array.isArray(entry.args) ? entry.args : []).map((/** @type {unknown} */ arg) => sub(argText(arg)));
  if (entry.type === "process") {
    return [command, ...args];
  }
  if (entry.type === "npm" && entry.script) {
    return ["npm", "run", sub(String(entry.script))];
  }
  return ["sh", "-c", [command, ...args.map(shellQuote)].join(" ").trim()];
}

/** @param {any} value @returns {Matcher[]} */
function matchersOf(value) {
  const list = value == null ? [] : Array.isArray(value) ? value : [value];
  return list
    .map((item) => {
      if (typeof item === "string") {
        return BUILTIN_MATCHERS[item] ?? null;
      }
      if (item && typeof item === "object") {
        const base = typeof item.base === "string" ? BUILTIN_MATCHERS[item.base] : null;
        return { ...base, ...item, pattern: item.pattern ?? base?.pattern };
      }
      return null;
    })
    .filter((matcher) => matcher?.pattern);
}

/** @param {any} group @returns {{ group: "build" | "test" | null, isDefault: boolean }} */
function groupOf(group) {
  const kind = typeof group === "string" ? group : group?.kind;
  return { group: kind === "build" || kind === "test" ? kind : null, isDefault: Boolean(group?.isDefault) };
}

// Tasks in a tasks.json text, with variables substituted. Bad JSON gives [].
/** @param {string} text @param {{ root: string, platform?: "osx" | "linux" | "windows", context?: Parameters<typeof substitute>[1] }} options @returns {WorkspaceTask[]} */
export function parseTasksJson(text, { root, platform = "osx", context = {} }) {
  /** @type {any} */
  let doc;
  try {
    doc = parseJsonc(text);
  } catch {
    return [];
  }
  const ctx = { workspaceFolder: root, ...context };
  const sub = (/** @type {string} */ value) => substitute(value, ctx);
  /** @type {WorkspaceTask[]} */
  const tasks = [];
  for (const raw of Array.isArray(doc?.tasks) ? doc.tasks : []) {
    const entry = { ...doc, tasks: undefined, ...raw, ...raw?.[platform], options: { ...doc?.options, ...raw?.options, ...raw?.[platform]?.options } };
    const label = String(entry.label ?? entry.taskName ?? entry.script ?? entry.command ?? "");
    if (!label || (!entry.command && !(entry.type === "npm" && entry.script) && !entry.dependsOn)) {
      continue;
    }
    const cwd = entry.options.cwd ? sub(String(entry.options.cwd)) : root;
    /** @type {Record<string, string>} */
    const env = {};
    for (const [key, value] of Object.entries(entry.options.env ?? {})) {
      env[key] = sub(String(value));
    }
    const dependsOn = (Array.isArray(entry.dependsOn) ? entry.dependsOn : entry.dependsOn ? [entry.dependsOn] : []).map((/** @type {any} */ item) => String(typeof item === "object" ? item.label ?? "" : item));
    tasks.push({
      id: `workspace:${root}:${label}`,
      source: "workspace",
      name: label,
      label,
      detail: String(entry.detail ?? (entry.command ? sub(argText(entry.command)) : "")),
      argv: entry.command || entry.script ? taskArgv(entry, sub) : [],
      cwd,
      ...groupOf(entry.group),
      isBackground: Boolean(entry.isBackground),
      matchers: matchersOf(entry.problemMatcher),
      dependsOn,
      dependsOrder: entry.dependsOrder === "parallel" ? "parallel" : "sequence",
      env,
      presentation: typeof entry.presentation === "object" && entry.presentation ? { ...entry.presentation } : {},
      runOptions: typeof entry.runOptions === "object" && entry.runOptions ? { ...entry.runOptions } : {},
    });
  }
  return tasks;
}

const SEVERITIES = { error: "error", warning: "warning", warn: "warning", info: "info", information: "info", hint: "info" };

/** @param {string | undefined} text @param {string} fallback */
const severityOf = (text, fallback) => SEVERITIES[/** @type {keyof typeof SEVERITIES} */ (String(text ?? "").toLowerCase())] ?? fallback;

/** @param {string} file @param {Matcher} matcher @param {string} cwd */
function locate(file, matcher, cwd) {
  const mode = Array.isArray(matcher.fileLocation) ? matcher.fileLocation[0] : matcher.fileLocation ?? "relative";
  const base = Array.isArray(matcher.fileLocation) && matcher.fileLocation[1] ? matcher.fileLocation[1] : cwd;
  if (file.startsWith("/") || mode === "absolute") {
    return file;
  }
  return `${base}/${file.replace(/^\.\//, "")}`;
}

const ANSI_ESCAPE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]`, "g");
/** @param {string} text */
const stripAnsi = (text) => text.replace(ANSI_ESCAPE, "");

// Problems a matcher finds in output: [{ file (absolute), line, col, level, message, rule, owner }].
/** @param {string} output @param {Matcher} matcher @param {{ cwd: string }} options */
export function matchProblems(output, matcher, { cwd }) {
  const patterns = (Array.isArray(matcher.pattern) ? matcher.pattern : [matcher.pattern]).map((pattern) => ({ ...pattern, re: new RegExp(pattern.regexp) }));
  /** @type {{ file: string, line: number, col: number, level: string, message: string, rule: string, owner: string }[]} */
  const problems = [];
  const lines = stripAnsi(String(output ?? "")).split(/\r?\n/);
  const fallback = severityOf(matcher.severity, "error");
  /** @type {Record<string, string>} */
  let carry = {};
  let step = 0;
  for (const line of lines) {
    const pattern = patterns[step];
    const match = pattern.re.exec(line);
    if (!match) {
      // A loop pattern ends at the first line it does not match; a multi-line match restarts.
      step = 0;
      carry = {};
      const first = patterns.length > 1 ? patterns[0].re.exec(line) : null;
      if (first) {
        carry = pick(patterns[0], first, {});
        step = 1;
      }
      continue;
    }
    const fields = pick(pattern, match, carry);
    if (step < patterns.length - 1) {
      carry = fields;
      step += 1;
      continue;
    }
    if (fields.file && fields.message) {
      problems.push({
        file: locate(fields.file, matcher, cwd),
        line: Number(fields.line) || 1,
        col: Number(fields.column) || 1,
        level: severityOf(fields.severity, fallback),
        message: fields.message.trim(),
        rule: fields.code ?? "",
        owner: matcher.owner ?? "",
      });
    }
    if (!pattern.loop) {
      step = 0;
      carry = {};
    }
  }
  return problems;
}

/** @param {MatcherPattern} pattern @param {RegExpExecArray} match @param {Record<string, string>} carry */
function pick(pattern, match, carry) {
  const fields = { ...carry };
  for (const key of /** @type {const} */ (["file", "line", "column", "severity", "message", "code"])) {
    const index = pattern[key];
    if (typeof index === "number" && match[index] !== undefined) {
      fields[key] = match[index];
    }
  }
  return fields;
}

/** @param {string | { regexp: string } | undefined} pattern */
const regexOf = (pattern) => (pattern ? new RegExp(typeof pattern === "string" ? pattern : pattern.regexp, "m") : null);

// Watch mode (PB-01, W-G7): the output of the last finished cycle of a background task, between
// its last begins line and the ends line after it. null while a cycle is still running.
/** @param {string} output @param {Matcher} matcher @returns {string | null} */
export function lastWatchCycle(output, matcher) {
  const begins = regexOf(matcher.background?.beginsPattern);
  const ends = regexOf(matcher.background?.endsPattern);
  const lines = stripAnsi(String(output ?? "")).split(/\r?\n/);
  if (!begins || !ends) {
    return lines.join("\n");
  }
  let start = -1;
  /** @type {string | null} */
  let done = null;
  lines.forEach((line, index) => {
    if (begins.test(line)) {
      start = index;
    } else if (start !== -1 && ends.test(line)) {
      done = lines.slice(start + 1, index).join("\n");
      start = -1;
    }
  });
  return start === -1 ? done : null;
}

// Restart Running Task (TK-10): the labels to run again, the task and the tasks it depends on,
// dependencies first, each once.
/** @param {WorkspaceTask[]} tasks @param {string} label @returns {WorkspaceTask[]} */
export function runOrder(tasks, label) {
  const byLabel = new Map(tasks.map((task) => [task.label, task]));
  /** @type {WorkspaceTask[]} */
  const order = [];
  const seen = new Set();
  const visiting = new Set();
  /** @param {string} name */
  const visit = (name) => {
    const task = byLabel.get(name);
    if (!task || seen.has(name) || visiting.has(name)) {
      return;
    }
    visiting.add(name);
    task.dependsOn.forEach(visit);
    visiting.delete(name);
    seen.add(name);
    order.push(task);
  };
  visit(label);
  return order;
}

/** @param {WorkspaceTask[]} tasks @param {string} label @returns {WorkspaceTask[][]} */
export function taskGraph(tasks, label) {
  const ordered = runOrder(tasks, label);
  const target = ordered.at(-1);
  if (!target) {
    return [];
  }
  if (target.dependsOrder !== "parallel") {
    return ordered.map((task) => [task]);
  }
  const levels = new Map();
  const emitted = new Set();
  /** @param {WorkspaceTask} task @returns {number} */
  const levelOf = (task) => {
    if (levels.has(task.id)) {
      return /** @type {number} */ (levels.get(task.id));
    }
    const level = task.dependsOn.reduce((max, name) => {
      const dependency = ordered.find((item) => item.label === name);
      return dependency ? Math.max(max, levelOf(dependency) + 1) : max;
    }, 0);
    levels.set(task.id, level);
    return level;
  };
  /** @type {WorkspaceTask[][]} */
  const stages = [];
  for (const task of ordered) {
    if (emitted.has(task.id)) {
      continue;
    }
    emitted.add(task.id);
    const level = levelOf(task);
    stages[level] ??= [];
    stages[level].push(task);
  }
  return stages.filter(Boolean);
}

// The shell line that runs a workspace task the way VS Code does (TK-05, TK-10): its dependsOn
// tasks first, each in its own folder with its env, stopping at the first failure. With `log`,
// the output also goes to that file, so the Problems view can match it (TK-07, PB-01).
/** @param {WorkspaceTask[]} tasks @param {string} label @param {{ log?: string }} [options] @returns {string} */
export function taskShellLine(tasks, label, { log = "" } = {}) {
  const graphs = taskGraph(tasks, label);
  const commandOf = (/** @type {WorkspaceTask} */ task) => {
    const env = Object.entries(task.env).map(([key, value]) => `${key}=${shellQuote(value)}`);
    return `cd ${shellQuote(task.cwd)} && ${[...env, ...task.argv.map(shellQuote)].join(" ")}`;
  };
  const stages = graphs.map((tasksInStage) => {
    const steps = tasksInStage.filter((task) => task.argv.length).map(commandOf);
    if (!steps.length) {
      return "true";
    }
    if (steps.length === 1) {
      return steps[0];
    }
    return `{ pids=''; for command in ${steps.map(shellQuote).join(" ")}; do sh -c "$command" & pids="$pids $!"; done; status=0; for pid in $pids; do wait "$pid" || status=$?; done; exit "$status"; }`;
  });
  const line = stages.length > 1 ? stages.map((stage) => `(${stage})`).join(" && ") : stages[0] ?? "true";
  return log ? `{ ${line}; } 2>&1 | tee ${shellQuote(log)}` : line;
}

// The problems a task's matchers find in its output so far, with paths relative to `root`.
// A watch task (isBackground) reports its last finished cycle; null while the first cycle runs.
/** @param {string} output @param {{ matchers: Matcher[], isBackground: boolean, cwd: string }} task @param {string} root */
export function taskProblems(output, task, root) {
  /** @type {{ rel: string, line: number, col: number, level: string, message: string, rule: string }[]} */
  const items = [];
  let anyCycle = !task.isBackground;
  for (const matcher of task.matchers) {
    const text = task.isBackground ? lastWatchCycle(output, matcher) : output;
    if (text === null) {
      continue;
    }
    anyCycle = true;
    for (const problem of matchProblems(text, matcher, { cwd: task.cwd })) {
      const rel = problem.file.startsWith(`${root}/`) ? problem.file.slice(root.length + 1) : problem.file;
      items.push({ rel, line: problem.line, col: problem.col, level: problem.level, message: problem.message, rule: problem.rule });
    }
  }
  return anyCycle ? items : null;
}
