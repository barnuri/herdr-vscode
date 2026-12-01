// Task detection for Tasks: Run Task / Run Build Task / Run Test Task: package.json scripts,
// Makefile targets, justfile recipes, Cargo and Go. Pure: callers read the files and pass the text.

/**
 * @typedef {"build" | "test" | null} TaskGroup
 * @typedef {{ id: string, source: string, name: string, label: string, detail: string, argv: string[], cwd: string, group: TaskGroup, isDefault?: boolean, dependsOn?: string[], dependsOrder?: "parallel" | "sequence", rel?: string | null, script?: { key: string, g: any, s: any } }} Task
 */

export const MAKEFILES = ["GNUmakefile", "makefile", "Makefile"];
export const JUSTFILES = ["justfile", "Justfile", ".justfile"];
export const CARGO_FILE = "Cargo.toml";
export const GO_FILE = "go.mod";
export const SOURCE_ORDER = ["workspace", "npm", "make", "just", "rust", "go"];
export const TASK_REVEAL_VALUES = ["always", "silent", "never"];
export const TASK_PANEL_VALUES = ["shared", "dedicated", "new"];
export const TASK_RUN_ON_VALUES = ["default", "folderOpen"];
export const TASK_PRESENTATION = {
  reveal: "always",
  panel: "shared",
  clear: false,
  focus: false,
  showReuseMessage: true,
};

// The npm extension's rule (extensions/npm/src/tasks.ts): a name with build / compile / watch is a
// build task, a name equal to "test" is a test task.
const BUILD_WORDS = ["build", "compile", "watch"];
const TEST_NAMES = ["test"];
const MAKE_DEFAULT_BUILD = "all";

const MAKE_RULE = /^([^\s:#=%][^:#=%]*?)\s*::?(?!=)/;
const MAKE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.\-/]*$/;
const JUST_RECIPE = /^@?([A-Za-z_][A-Za-z0-9_-]*)((?:\s+[^:]*)?)\s*:(?!=)/;
const JUST_KEYWORDS = new Set(["set", "alias", "export", "import", "mod", "unexport"]);

/** @param {string} name @returns {TaskGroup} */
export function groupOf(name) {
  const lower = name.toLowerCase();
  if (TEST_NAMES.includes(lower)) {
    return "test";
  }
  return BUILD_WORDS.some((word) => lower.includes(word)) ? "build" : null;
}

// Make targets in file order: explicit rules only, no special (.PHONY), pattern (%) or variable targets.
/** @param {string | null | undefined} text @returns {string[]} */
export function parseMakeTargets(text) {
  const names = [];
  for (const line of String(text ?? "").split("\n")) {
    if (/^\s/.test(line)) {
      continue;
    }
    const match = MAKE_RULE.exec(line);
    if (!match || match[1].includes("$(") || match[1].includes("${")) {
      continue;
    }
    names.push(...match[1].split(/\s+/).filter((name) => MAKE_NAME.test(name)));
  }
  return [...new Set(names)];
}

// justfile recipes in file order; "_name" and [private] recipes are hidden, as `just --list` does.
/** @param {string | null | undefined} text @returns {{ name: string, params: string[] }[]} */
export function parseJustRecipes(text) {
  const recipes = [];
  let hidden = false;
  for (const line of String(text ?? "").split("\n")) {
    if (/^\[.*\bprivate\b.*\]\s*$/.test(line)) {
      hidden = true;
      continue;
    }
    if (/^\s/.test(line) || line.startsWith("#") || line.startsWith("[") || !line.trim()) {
      continue;
    }
    const match = JUST_RECIPE.exec(line);
    const wasHidden = hidden;
    hidden = false;
    if (!match || JUST_KEYWORDS.has(match[1]) || match[1].startsWith("_") || wasHidden) {
      continue;
    }
    const params = match[2].trim().split(/\s+/).filter(Boolean).map((param) => param.replace(/^[+*$]/, ""));
    recipes.push({ name: match[1], params });
  }
  return recipes;
}

/** @param {string} dir @param {string} root @returns {string} */
const relOf = (dir, root) => (dir === root || !dir.startsWith(`${root}/`) ? "" : dir.slice(root.length + 1));

/** @param {string} source @param {string} name @param {string} dir @param {string} root */
const idOf = (source, name, dir, root) => `${source}:${relOf(dir, root)}:${name}`;

// Labels follow VS Code's detected tasks: "npm: build", "npm: build - packages/app".
/** @param {string} source @param {string} name @param {string} rel */
const labelOf = (source, name, rel) => `${source}: ${name}${rel ? ` - ${rel}` : ""}`;

/** @param {any} project @param {string} pm @returns {Task[]} */
export function npmTasks(project, pm) {
  if (!project) {
    return [];
  }
  return project.groups.flatMap((/** @type {any} */ group) => group.scripts.map((/** @type {any} */ script) => {
    const rel = group.rel ?? "";
    return {
      id: `npm:${rel}:${script.name}`,
      source: "npm",
      name: script.name,
      label: labelOf("npm", script.name, rel),
      detail: script.cmd,
      argv: [pm, "run", script.name],
      cwd: group.dir,
      group: groupOf(script.name),
      rel: rel || null,
      script: { key: `${rel}::${script.name}`, g: group, s: script },
    };
  }));
}

/** @param {string | null | undefined} text @param {string} dir @param {string} root @returns {Task[]} */
export function makeTasks(text, dir, root) {
  const rel = relOf(dir, root);
  return parseMakeTargets(text).map((name) => ({
    id: idOf("make", name, dir, root),
    source: "make",
    name,
    label: labelOf("make", name, rel),
    detail: `make ${name}`,
    argv: ["make", name],
    cwd: dir,
    group: name === MAKE_DEFAULT_BUILD ? "build" : groupOf(name),
    rel: rel || null,
  }));
}

/** @param {string | null | undefined} text @param {string} dir @param {string} root @returns {Task[]} */
export function justTasks(text, dir, root) {
  const rel = relOf(dir, root);
  return parseJustRecipes(text).map(({ name, params }) => ({
    id: idOf("just", name, dir, root),
    source: "just",
    name,
    label: labelOf("just", name, rel),
    detail: `just ${name}${params.length ? ` ${params.map((param) => `<${param.split("=")[0]}>`).join(" ")}` : ""}`,
    argv: ["just", name],
    cwd: dir,
    group: groupOf(name),
    rel: rel || null,
  }));
}

// rust-analyzer's detected tasks: "rust: cargo build" (build group), check (build), test (test),
// clean, and run for a package (a workspace-only manifest has no run).
/** @param {string | null | undefined} text @param {string} dir @param {string} root @returns {Task[]} */
export function cargoTasks(text, dir, root) {
  if (text == null) {
    return [];
  }
  const isPackage = /^\s*\[package\]/m.test(text);
  const isWorkspace = /^\s*\[workspace\]/m.test(text);
  const rel = relOf(dir, root);
  /** @type {[string, TaskGroup][]} */
  const commands = [["build", "build"], ["check", "build"], ["test", "test"], ["clean", null]];
  if (isPackage) {
    commands.push(["run", null]);
  }
  const extra = isWorkspace ? ["--workspace"] : [];
  return commands.map(([command, group]) => {
    const argv = ["cargo", command, ...(command === "run" || command === "clean" ? [] : extra)];
    return { id: idOf("rust", command, dir, root), source: "rust", name: `cargo ${command}`, label: labelOf("rust", `cargo ${command}`, rel), detail: argv.join(" "), argv, cwd: dir, group, rel: rel || null };
  });
}

// The Go extension's tasks for the module: build, test and vet of every package (./...).
/** @param {string | null | undefined} text @param {string} dir @param {string} root @returns {Task[]} */
export function goTasks(text, dir, root) {
  if (text == null || !/^\s*module\s+\S+/m.test(text)) {
    return [];
  }
  const rel = relOf(dir, root);
  /** @type {[string, string, TaskGroup][]} */
  const commands = [["build workspace", "build", "build"], ["test workspace", "test", "test"], ["vet workspace", "vet", null]];
  return commands.map(([name, command, group]) => {
    const argv = ["go", command, "./..."];
    return { id: idOf("go", name, dir, root), source: "go", name, label: labelOf("go", name, rel), detail: argv.join(" "), argv, cwd: dir, group, rel: rel || null };
  });
}

/**
 * Every detected task, by source in SOURCE_ORDER. `files` holds what the caller read: the nearest
 * Makefile / justfile / Cargo.toml / go.mod (text and folder), each optional.
 * @param {{ root: string, project?: any, pm?: string, make?: { text: string, dir: string } | null, just?: { text: string, dir: string } | null, cargo?: { text: string, dir: string } | null, go?: { text: string, dir: string } | null }} found
 * @returns {Task[]}
 */
export function detectTasks(found) {
  const { root } = found;
  return [
    ...npmTasks(found.project, found.pm ?? "npm"),
    ...(found.make ? makeTasks(found.make.text, found.make.dir, root) : []),
    ...(found.just ? justTasks(found.just.text, found.just.dir, root) : []),
    ...(found.cargo ? cargoTasks(found.cargo.text, found.cargo.dir, root) : []),
    ...(found.go ? goTasks(found.go.text, found.go.dir, root) : []),
  ];
}

/**
 * What Run Build Task / Run Test Task does: run the only task of the group, ask when there are
 * several (VS Code's "Select the build task to run"), or report none.
 * @param {Task[]} tasks @param {"build" | "test"} group
 * @returns {{ run: Task } | { choose: Task[] } | { none: true }}
 */
export function pickGroupTask(tasks, group) {
  const inGroup = tasks.filter((task) => task.group === group);
  if (!inGroup.length) {
    return { none: true };
  }
  const preferred = inGroup.find((task) => task.isDefault);
  if (preferred) {
    return { run: preferred };
  }
  return inGroup.length === 1 ? { run: inGroup[0] } : { choose: inGroup };
}

/** @param {Task[]} tasks @param {string} query @returns {Task[]} */
export function filterTasks(tasks, query) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) {
    return tasks;
  }
  return tasks.filter((task) => {
    const text = `${task.label} ${task.detail}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

// The picker's sections: recently used tasks first (most recent first), then one section per source.
/** @param {Task[]} tasks @param {string[]} recentIds @returns {{ title: string, tasks: Task[] }[]} */
export function taskSections(tasks, recentIds) {
  const recent = recentIds.map((id) => tasks.find((task) => task.id === id)).filter((task) => task != null);
  const sections = recent.length ? [{ title: "recently used", tasks: recent }] : [];
  const rest = tasks.filter((task) => !recent.includes(task));
  for (const source of SOURCE_ORDER) {
    const ofSource = rest.filter((task) => task.source === source);
    if (ofSource.length) {
      sections.push({ title: source, tasks: ofSource });
    }
  }
  return sections;
}

/** @param {string[]} recentIds @param {string} id @param {number} max @returns {string[]} */
export const withRecent = (recentIds, id, max) => [id, ...recentIds.filter((other) => other !== id)].slice(0, max);

/** @param {Record<string, unknown> | undefined} value */
export function taskPresentation(value = {}) {
  const reveal = TASK_REVEAL_VALUES.includes(/** @type {string} */ (value.reveal)) ? value.reveal : TASK_PRESENTATION.reveal;
  const panel = TASK_PANEL_VALUES.includes(/** @type {string} */ (value.panel)) ? value.panel : TASK_PRESENTATION.panel;
  return {
    ...TASK_PRESENTATION,
    ...value,
    reveal,
    panel,
    clear: Boolean(value.clear),
    echo: value.echo !== false,
    focus: Boolean(value.focus),
    showReuseMessage: value.showReuseMessage !== false,
  };
}

/** @param {string} command @param {ReturnType<typeof taskPresentation>} presentation @returns {string} */
export function taskCommandLine(command, presentation) {
  const displayed = presentation.echo ? `printf '\\n$ %s\\n' ${JSON.stringify(command)}; ` : "";
  const cleared = presentation.clear ? "clear; " : "";
  return `${displayed}${cleared}${command}`;
}

/** @param {{ runOptions?: { runOn?: string }, presentation?: Record<string, unknown> }[]} tasks */
export function tasksOnOpen(tasks) {
  return tasks.filter((task) => task.runOptions?.runOn === TASK_RUN_ON_VALUES[1]);
}

/** @param {{ id: string, active?: boolean }[]} running @param {{ id: string, presentation?: Record<string, unknown> }} task */
export function taskReuse(running, task) {
  const presentation = taskPresentation(task.presentation);
  const existing = running.find((entry) => entry.id === task.id && entry.active !== false);
  if (!existing || presentation.panel === "new") {
    return { reuse: false, entry: null };
  }
  return { reuse: presentation.panel !== "dedicated", entry: existing };
}

// The folders to search for a Makefile / justfile / Cargo.toml / go.mod: from `start` up to `top`.
/** @param {string} start @param {string | null | undefined} top @param {number} maxLevels @returns {string[]} */
export function searchDirs(start, top, maxLevels) {
  const dirs = [start];
  if (!top || start === top || !start.startsWith(`${top}/`)) {
    return dirs;
  }
  let dir = start;
  for (let level = 0; level < maxLevels && dir !== top; level++) {
    dir = dir.replace(/\/[^/]+\/?$/, "") || "/";
    dirs.push(dir);
  }
  return dirs;
}
