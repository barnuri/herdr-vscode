// package.json scripts for a repo: the project and its workspace packages, the package manager
// (packageManager, else the lockfile, else npm; switchable per project), and running a script.
import { readTextFile, exec, run, shared, setShared, home, spaces } from "herdr";
import { baseName } from "./ws.js";
import { MAKEFILES, JUSTFILES, CARGO_FILE, GO_FILE, searchDirs, detectTasks, withRecent, taskPresentation, taskCommandLine, taskReuse, tasksOnOpen } from "./tasks-core.js";
import { TASKS_FILE, parseTasksJson, taskShellLine } from "./tasksjson-core.js";
import { getSetting, featureEnabled } from "./settings.js";
import { workspaceTrusted } from "./parity-workarounds.js";

const MOD = "herdr-vscode-scripts";
const STORE_KEY = "herdr-vscode.scripts";
const MAX_LEVELS_UP = 6;
const MAX_WORKSPACE_PACKAGES = 60;
const MAX_RECENT = 3;
const DEFAULT_PM = "npm";
const PREFERRED_SCRIPTS = ["dev", "start", "serve"];
export const PMS = ["npm", "pnpm", "bun", "yarn"];
/** @param {string} pm */
export const PM_ICON = (pm) => `mods/herdr-vscode-icons/icons/${pm}.svg`;
const DECLARED_PM = /^(npm|pnpm|yarn|bun)@/;
const LOCKFILE_SCRIPT = 'for f in bun.lock bun.lockb pnpm-lock.yaml yarn.lock package-lock.json; do [ -e "$1/$f" ] && { printf "%s" "$f"; exit 0; }; done; exit 0';
/** @type {Record<string, string>} */
const PM_BY_LOCKFILE = { "bun.lock": "bun", "bun.lockb": "bun", "pnpm-lock.yaml": "pnpm", "yarn.lock": "yarn", "package-lock.json": "npm" };
const INSTALLED_SCRIPT = 'for p in npm pnpm bun yarn; do command -v "$p" >/dev/null 2>&1 && printf "%s\\n" "$p"; done; exit 0';
// Workspace package folders: each pattern's matches that hold a package.json ($1 root, then patterns).
const EXPAND_SCRIPT = 'cd -- "$1" && shift && for pat in "$@"; do for d in $pat; do [ -f "$d/package.json" ] && printf "%s\\n" "$d"; done; done; exit 0';
const PNPM_PACKAGE_LINE = /^\s*-\s*['"]?([^'"\n#]+?)['"]?\s*$/gm;

/** @typedef {{chosen?: Record<string, string>, recent?: Record<string, string[]>, pm?: Record<string, string>}} ScriptsStore */
/** @returns {ScriptsStore} */
export const store = () => /** @type {ScriptsStore} */ (shared(STORE_KEY) ?? { chosen: {}, recent: {}, pm: {} });
/** @param {Record<string, unknown>} patch */
/** @param {Partial<ScriptsStore>} patch */
export const save = (patch) => setShared(STORE_KEY, { ...store(), ...patch });

/** @param {string} dir @param {string | null | undefined} on @returns {Promise<any>} */
async function readPackage(dir, on) {
  const text = await readTextFile(`${dir}/package.json`, { on }).catch(() => /** @type {any} */ (null));
  if (!text) {
    return null;
  }
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** @param {any} pkg @returns {{ name: string, cmd: string }[]} */
const scriptsOf = (pkg) => Object.entries(pkg?.scripts ?? {}).map(([name, cmd]) => ({ name, cmd: String(cmd) }));

/** @param {string[]} args @param {string | null | undefined} on @returns {Promise<any>} */
const execQuiet = (args, on) => exec("sh", args, { on }).catch(() => /** @type {any} */ (null));

/** @param {any} pkg @param {string} dir @param {string | null | undefined} on */
async function detectPackageManager(pkg, dir, on) {
  const declared = DECLARED_PM.exec(pkg.packageManager ?? "")?.[1] ?? null;
  const lock = await execQuiet(["-c", LOCKFILE_SCRIPT, MOD, dir], on);
  const detected = declared ?? PM_BY_LOCKFILE[lock?.stdout?.trim()] ?? DEFAULT_PM;
  const installedRun = await execQuiet(["-lc", INSTALLED_SCRIPT], on);
  const installed = (installedRun?.stdout ?? "").split("\n").filter((/** @type {string} */ pm) => PMS.includes(pm));
  return { detected, declared: Boolean(declared), installed: installed.length ? installed : [detected] };
}

// npm / yarn / bun "workspaces", else pnpm-workspace.yaml "packages".
/** @param {any} pkg @param {string} dir @param {string | null | undefined} on @returns {Promise<string[]>} */
async function workspacePatterns(pkg, dir, on) {
  const patterns = Array.isArray(pkg.workspaces) ? pkg.workspaces : pkg.workspaces?.packages ?? [];
  if (patterns.length) {
    return patterns;
  }
  const yaml = await readTextFile(`${dir}/pnpm-workspace.yaml`, { on }).catch(() => /** @type {any} */ (null));
  return [...(yaml ?? "").matchAll(PNPM_PACKAGE_LINE)].map((match) => match[1]);
}

/** @param {any} pkg @param {string} dir @param {string | null | undefined} on @returns {Promise<any[]>} */
async function workspaceGroups(pkg, dir, on) {
  const patterns = await workspacePatterns(pkg, dir, on);
  if (!patterns.length) {
    return [];
  }
  const globs = patterns.map((/** @type {string} */ pattern) => pattern.replace(/\/\*\*$/, "/*"));
  const expanded = await execQuiet(["-c", EXPAND_SCRIPT, MOD, dir, ...globs], on);
  const folders = [...new Set((expanded?.stdout ?? "").split("\n").filter(Boolean))].slice(0, MAX_WORKSPACE_PACKAGES);
  const groups = [];
  for (const rel of folders) {
    const sub = await readPackage(`${dir}/${rel}`, on);
    if (scriptsOf(sub).length) {
      groups.push({ name: sub.name ?? rel, dir: `${dir}/${rel}`, rel, scripts: scriptsOf(sub) });
    }
  }
  return groups;
}

/** @param {any} pkg @param {string} dir @param {string | null | undefined} on */
async function projectAt(pkg, dir, on) {
  const pm = await detectPackageManager(pkg, dir, on);
  const groups = [{ name: pkg.name ?? baseName(dir), dir, scripts: scriptsOf(pkg) }, ...(await workspaceGroups(pkg, dir, on))];
  if (!groups.some((group) => group.scripts.length)) {
    return null;
  }
  return { root: dir, on, name: groups[0].name, ...pm, groups };
}

/** @param {string} start @param {string | null | undefined} on */
export async function findProject(start, on) {
  let dir = start;
  for (let level = 0; dir && level <= MAX_LEVELS_UP; level++) {
    const pkg = await readPackage(dir, on);
    if (pkg && (scriptsOf(pkg).length || pkg.workspaces)) {
      return projectAt(pkg, dir, on);
    }
    if (dir === home() || dir === "/") {
      break;
    }
    dir = dir.replace(/\/[^/]+\/?$/, "") || "/";
  }
  return null;
}

/** @param {any} project @returns {string} */
export const pmOf = (project) => {
  const pick = store().pm?.[project.root];
  return pick && project.installed.includes(pick) ? pick : project.detected;
};
/** @param {any} group @param {any} script @returns {string} */
export const keyOf = (group, script) => `${group.rel ?? ""}::${script.name}`;
/** @param {any} project @returns {{ g: any, s: any, key: string }[]} */
export const allScripts = (project) => project.groups.flatMap((/** @type {any} */ group) => group.scripts.map((/** @type {any} */ script) => ({ g: group, s: script, key: keyOf(group, script) })));

/** @param {any} project */
export function chosenOf(project) {
  const all = allScripts(project);
  const pick = store().chosen?.[project.root];
  const preferred = PREFERRED_SCRIPTS.map((name) => all.find((entry) => !entry.g.rel && entry.s.name === name)).find(Boolean);
  return all.find((entry) => entry.key === pick) ?? preferred ?? all[0];
}

/** @param {any} project @param {{ key: string, g: any, s: any }} entry @param {boolean} [beside] */
export function runScript(project, entry, beside = false) {
  const saved = store();
  const recent = [entry.key, ...(saved.recent?.[project.root] ?? []).filter((/** @type {string} */ key) => key !== entry.key)].slice(0, MAX_RECENT);
  save({ chosen: { ...saved.chosen, [project.root]: entry.key }, recent: { ...saved.recent, [project.root]: recent } });
  const argv = [pmOf(project), "run", entry.s.name];
  if (beside) {
    run("pane.split", { direction: "right", argv, folder: entry.g.dir });
    return;
  }
  const name = entry.g.rel ? `${baseName(entry.g.rel)}:${entry.s.name}` : entry.s.name;
  run("tab.new", { name, folder: entry.g.dir, argv, space: spaces().find((/** @type {any} */ space) => space.active)?.id });
}

// Tasks (Run Task / Run Build Task / Run Test Task): package.json scripts plus the nearest
// Makefile, justfile, Cargo.toml and go.mod from `start` up to the repo top (tasks-core.js).
const TASK_STORE_KEY = "herdr-vscode.tasks";
const MAX_RECENT_TASKS = 5;
const TASK_OPEN_KEY = "herdr-vscode.tasks.opened";

/** @param {string[]} dirs @param {string[]} names @param {string | null | undefined} on @returns {Promise<{ text: string, dir: string } | null>} */
async function nearestFile(dirs, names, on) {
  for (const dir of dirs) {
    for (const name of names) {
      const text = await readTextFile(`${dir}/${name}`, { on }).catch(() => /** @type {any} */ (null));
      if (typeof text === "string") {
        return { text, dir };
      }
    }
  }
  return null;
}

/** @param {string} start @param {string | null | undefined} top @param {string | null | undefined} on */
export async function findTasks(start, top, on) {
  const dirs = searchDirs(start, top, MAX_LEVELS_UP);
  const project = await findProject(start, on);
  const found = {
    root: top ?? start,
    project,
    pm: project ? pmOf(project) : DEFAULT_PM,
    make: await nearestFile(dirs, MAKEFILES, on),
    just: await nearestFile(dirs, JUSTFILES, on),
    cargo: await nearestFile(dirs, [CARGO_FILE], on),
    go: await nearestFile(dirs, [GO_FILE], on),
  };
  const tasksJson = await readTextFile(`${found.root}/${TASKS_FILE}`, { on }).catch(() => /** @type {any} */ (null));
  const workspaceTasks = typeof tasksJson === "string" ? parseTasksJson(tasksJson, { root: found.root, context: { cwd: start } }) : [];
  const result = { root: found.root, on, project, start, workspaceTasks, tasks: [.../** @type {any[]} */ (workspaceTasks), ...detectTasks(found)] };
  const opened = /** @type {Record<string, any>} */ (shared(TASK_OPEN_KEY) ?? {});
  if (!opened[found.root]) {
    setShared(TASK_OPEN_KEY, { ...opened, [found.root]: Date.now() });
    for (const task of tasksOnOpen(workspaceTasks)) {
      runTask(result, /** @type {any} */ (task));
    }
  }
  return result;
}

// Tasks started from Run Task, newest last: { [task id]: { id, label, start, root, on, at, log?,
// cwd, matchers, isBackground } }. Restart Running Task (TK-10) reruns the newest; the Problems
// view reads the log of each one with problem matchers (TK-07, PB-01).
export const TASKS_RUNNING_KEY = "herdr-vscode.tasks.running";
const MAX_RUNNING = 5;

/** @returns {Record<string, any>} */
export const runningTasks = () => /** @type {Record<string, any>} */ (shared(TASKS_RUNNING_KEY) ?? {});

/** @param {any} entry */
function rememberRun(entry) {
  const same = Object.values(runningTasks()).filter((other) => other.id !== entry.id);
  const kept = same.sort((a, b) => a.at - b.at).slice(1 - MAX_RUNNING);
  setShared(TASKS_RUNNING_KEY, Object.fromEntries([...kept, entry].map((item) => [item.id, item])));
}

/** @param {string} root @returns {string[]} */
export const recentTasks = (root) => /** @type {Record<string, string[]>} */ (shared(TASK_STORE_KEY) ?? {})[root] ?? [];

/** @param {{ root: string, project: any, start?: string, on?: string | null, workspaceTasks?: any[] }} found @param {import("./tasks-core.js").Task} task */
export function runTask(found, task) {
  if (featureEnabled("workspaceTrust") && !workspaceTrusted(getSetting("security", "trustedFolders", []), found.root)) {
    setShared("herdr-vscode.workspace.trust", { root: found.root, at: Date.now() });
    return;
  }
  const saved = /** @type {Record<string, string[]>} */ (shared(TASK_STORE_KEY) ?? {});
  setShared(TASK_STORE_KEY, { ...saved, [found.root]: withRecent(recentTasks(found.root), task.id, MAX_RECENT_TASKS) });
  const presentation = taskPresentation(/** @type {any} */ (task).presentation);
  const reuse = taskReuse(Object.values(runningTasks()), task);
  const focus = presentation.focus || presentation.reveal === "always";
  if (reuse.reuse) {
    if (presentation.showReuseMessage) {
      setShared("herdr-vscode.tasks.reuse", { id: task.id, at: Date.now() });
    }
    return;
  }
  const entry = { id: task.id, label: task.label, start: found.start ?? found.root, root: found.root, on: found.on ?? null, at: Date.now(), active: true };
  if (task.source === "workspace") {
    const workspaceTask = /** @type {any} */ (task);
    const log = workspaceTask.matchers?.length && !found.on ? `/tmp/herdr-vscode-task-${entry.at}.log` : "";
    rememberRun({ ...entry, log, cwd: task.cwd, matchers: workspaceTask.matchers ?? [], isBackground: Boolean(workspaceTask.isBackground), presentation });
    const line = taskCommandLine(taskShellLine(found.workspaceTasks ?? [task], task.label, { log }), presentation);
    if (presentation.reveal !== "never") {
      run("tab.new", { name: task.label, folder: task.cwd, argv: ["sh", "-c", line], space: spaces().find((/** @type {any} */ space) => space.active)?.id, focus });
    }
    return;
  }
  rememberRun({ ...entry, presentation });
  if (task.script && found.project) {
    runScript(found.project, task.script);
    return;
  }
  if (presentation.reveal !== "never") {
    const argv = presentation.clear || presentation.echo ? ["sh", "-c", taskCommandLine(task.argv.map((arg) => JSON.stringify(arg)).join(" "), presentation)] : task.argv;
    run("tab.new", { name: task.label, folder: task.cwd, argv, space: spaces().find((/** @type {any} */ space) => space.active)?.id, focus });
  }
}

// Tasks: Restart Running Task (TK-10): closes the newest task's tab, then runs it again with the
// tasks it depends on. Returns false when no task ran yet.
export async function restartTask() {
  const last = Object.values(runningTasks()).sort((a, b) => b.at - a.at)[0];
  if (!last) {
    return false;
  }
  const found = await findTasks(last.start, last.root, last.on);
  const task = found.tasks.find((/** @type {any} */ item) => item.id === last.id);
  if (!task) {
    return false;
  }
  const space = spaces().find((/** @type {any} */ item) => item.active);
  const tab = space?.tabs?.find((/** @type {any} */ item) => item.name === task.label);
  if (tab) {
    run("tab.close", { id: tab.id, confirmed: true });
  }
  runTask(found, task);
  return true;
}
