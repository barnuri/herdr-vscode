import { workspaceProblems, countProblems, parsePorts } from "./panel-core.js";
import { portVisible } from "./ports-core.js";
import { channelLines, outputPath, OUTPUT_MAX_LINES } from "./output-core.js";
import { mergeLspChecks } from "./lsp-core.js";
import { PENDING_BADGE_KEY } from "./pending-web-core.js";

export const ACTIVITY_ITEMS = Object.freeze([
  { id: "explorer", icon: "files", title: "Explorer (⌘⇧E)", name: "Explorer" },
  { id: "search", icon: "search", title: "Search (⌘⇧F)", name: "Search" },
  { id: "scm", icon: "source-control", title: "Source Control (⌘⇧G)", name: "Source Control" },
  { id: "history", icon: "history", title: "Git History", name: "Git History" },
  { id: "ci", icon: "ci", title: "CI / CD", name: "CI / CD" },
  { id: "running", icon: "play", title: "Running (⌘⇧R)", name: "Running" },
  { id: "projects", icon: "folder", title: "Projects", name: "Projects" },
  { id: "spaces", icon: "layers", title: "Spaces", name: "Spaces" },
  { id: "agents", icon: "bot", title: "Agents", name: "Agents" },
]);

export const PANEL_ITEMS = Object.freeze([
  { id: "problems", title: "Problems" },
  { id: "terminal", title: "Terminal" },
  { id: "ports", title: "Ports" },
  { id: "output", title: "Output" },
]);

// Panel tab bar entries [id, title]: PANEL_ITEMS already holds Output, so only Testing is added.
export function panelViewTabs() {
  return [...PANEL_ITEMS.map((item) => [item.id, item.title]), ["tests", "Testing"]];
}

export const EMPTY_SHORTCUTS = Object.freeze([
  { id: "goto", label: "Quick Open", keys: "⌘ P", action: "goto" },
  { id: "newterm", label: "New Terminal", keys: "⌃ `", action: "newterm" },
  { id: "untitled", label: "New Untitled File", keys: "Double-click tab bar", action: "untitled" },
  { id: "projects", label: "Open Project", keys: "Projects view", action: "projects" },
]);

export const ICON_SAMPLES = Object.freeze([
  ["src", true], [".github/workflows", true], ["package.json", false],
  ["main.ts", false], ["main.spec.ts", false], ["Dockerfile", false],
]);

// Web activity button ids whose app id differs: the web "changes" button is the app's "scm" view, and so on.
const WEB_TO_APP_ACTIVITY = Object.freeze({ changes: "scm", graph: "history", pending: "ext-pending", updates: "ext-updates" });

/**
 * Activity buttons in activity.order, without activity.hidden. An id missing from activity.order keeps its
 * built-in position after the ordered ids. Hidden and order use the app ids (ext-pending, scm, history).
 * @param {readonly string[]} ids web button ids in built-in order
 * @param {{ order?: unknown, hidden?: unknown }} prefs the activity section of the settings
 * @returns {string[]}
 */
export function orderActivity(ids, prefs) {
  const order = Array.isArray(prefs.order) ? prefs.order : [];
  const hidden = new Set(Array.isArray(prefs.hidden) ? prefs.hidden : []);
  const appId = (/** @type {string} */ id) => WEB_TO_APP_ACTIVITY[/** @type {keyof typeof WEB_TO_APP_ACTIVITY} */ (id)] ?? id;
  const position = (/** @type {string} */ id) => {
    const index = order.indexOf(appId(id));
    return index === -1 ? order.length + ids.indexOf(id) : index;
  };
  return ids.filter((id) => !hidden.has(appId(id))).toSorted((left, right) => position(left) - position(right));
}

/** @param {import("./host.js").Host} host */
export function activityPrefs(host) {
  return { order: host.settings.get("activity", "order", []), hidden: host.settings.get("activity", "hidden", []) };
}

const BADGE_MAX = 999;
const GIT_STATUS_KEY = "herdr-vscode.git";
const CI_KEY = "herdr-vscode.ci.summary";
const CHECKS_KEY = "herdr-vscode.checks";
const LSP_KEY = "herdr-vscode.lsp.diagnostics";

/**
 * Activity bar badges. The web client has no app git state, so it passes `live` ({ changed }) from its own git RPC.
 * @param {import("./host.js").Host} host
 * @param {{ changed?: number } | null} [live]
 */
export function activityModel(host, live = null) {
  const roots = /** @type {Array<{ path: string }>} */ (host.shared.get("herdr-vscode.workspace")?.roots ?? []);
  const git = /** @type {Record<string, { changed?: number }>} */ (host.shared.get(GIT_STATUS_KEY) ?? {});
  const appRoots = roots.filter((root) => git[root.path]);
  const changed = appRoots.length
    ? appRoots.reduce((total, root) => total + (git[root.path]?.changed ?? 0), 0)
    : Number(live?.changed ?? 0) || 0;
  const ci = /** @type {Record<string, { kind?: string }>} */ (host.shared.get(CI_KEY) ?? {});
  const failed = roots.some((root) => ci[root.path]?.kind === "failure");
  const running = roots.some((root) => ci[root.path]?.kind === "running");
  const pending = Number(host.shared.get(PENDING_BADGE_KEY)) || 0;
  const agents = host.terminals.list().filter((terminal) => terminal.live && terminal.agent).length;
  return {
    views: ACTIVITY_ITEMS,
    badges: {
      scm: changed ? String(changed > BADGE_MAX ? `${BADGE_MAX}+` : changed) : null,
      ci: failed ? "error" : running ? "running" : null,
      pending: pending > 0 ? String(pending > BADGE_MAX ? `${BADGE_MAX}+` : pending) : null,
      running: agents ? String(agents) : null,
      agents: agents ? String(agents) : null,
    },
  };
}

/**
 * Change count label for the status bar: null while the count is unknown, "clean" for 0, else "N changes".
 * @param {number | null | undefined} changed
 */
export function changesLabel(changed) {
  if (changed === null || changed === undefined || !Number.isFinite(Number(changed))) {
    return null;
  }
  const count = Number(changed);
  if (count === 0) {
    return "clean";
  }
  return `${count} ${count === 1 ? "change" : "changes"}`;
}

/**
 * @param {import("./host.js").Host} host
 * @param {{ branch?: string | null, ahead?: number, behind?: number, changed?: number } | null} [live] git state read by the web client when the app has not written GIT_STATUS_KEY
 */
export function statusModel(host, live = null) {
  const roots = /** @type {Array<{ name?: string, path: string }>} */ (host.shared.get("herdr-vscode.workspace")?.roots ?? []);
  const git = /** @type {Record<string, any>} */ (host.shared.get(GIT_STATUS_KEY) ?? {});
  const ci = /** @type {Record<string, any>} */ (host.shared.get(CI_KEY) ?? {});
  const checks = mergeLspChecks(/** @type {Record<string, any>} */ (host.shared.get(CHECKS_KEY) ?? {}), /** @type {Record<string, any>} */ (host.shared.get(LSP_KEY) ?? {}));
  const problems = countProblems(workspaceProblems(roots, git, ci), checks);
  const root = roots[0];
  const repo = root ? (git[root.path] ?? live) : null;
  const ports = Number(host.shared.get("herdr-vscode.ports") ?? 0) || 0;
  return {
    folder: root?.name ?? null,
    branch: repo?.branch ?? null,
    ahead: Number(repo?.ahead ?? 0) || 0,
    behind: Number(repo?.behind ?? 0) || 0,
    changed: repo?.changed === undefined || repo?.changed === null ? null : Number(repo.changed) || 0,
    errors: problems.errors,
    warnings: problems.warnings,
    ports,
  };
}

/** @param {import("./host.js").Host} host */
export function titlebarModel(host) {
  const workspace = /** @type {{ name?: string } | null} */ (host.shared.get("herdr-vscode.workspace"));
  return {
    label: workspace?.name ?? "Herdr",
    panelVisible: host.settings.get("panel", "visible", true) !== false,
    sidebarVisible: host.settings.get("activity", "visible", true) !== false,
  };
}

/**
 * Bottom panel layout from the panel and terminal settings: height in px, and the terminal list side and width.
 * terminal.scope is not returned: TerminalInfo carries no space, so the web cannot filter by space.
 * @param {import("./host.js").Host} host
 */
export function panelLayoutModel(host) {
  const side = host.settings.get("terminal", "tabs.location", "left") === "right" ? "right" : "left";
  return {
    height: clampedNumber(host.settings.get("panel", "height", 260), 80, 2000, 260),
    terminalTabs: { location: side, width: clampedNumber(host.settings.get("terminal", "tabs.width", 170), 40, 600, 170) },
  };
}

/** @param {unknown} value @param {number} min @param {number} max @param {number} fallback */
function clampedNumber(value, min, max, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
}

/** @param {import("./host.js").Host} host */
export async function panelModel(host) {
  const roots = /** @type {Array<{ name: string, path: string }>} */ (host.shared.get("herdr-vscode.workspace")?.roots ?? []);
  const git = /** @type {Record<string, any>} */ (host.shared.get(GIT_STATUS_KEY) ?? {});
  const ci = /** @type {Record<string, any>} */ (host.shared.get(CI_KEY) ?? {});
  const checks = mergeLspChecks(/** @type {Record<string, any>} */ (host.shared.get(CHECKS_KEY) ?? {}), /** @type {Record<string, any>} */ (host.shared.get(LSP_KEY) ?? {}));
  const problems = workspaceProblems(roots, git, ci);
  for (const [root, entry] of Object.entries(checks)) {
    for (const item of /** @type {{ rel: string, line?: number, level?: string, message?: string }[]} */ (entry?.items ?? [])) {
      problems.push({ id: `${root}:${item.rel}:${item.line ?? 0}`, root: { name: roots.find((candidate) => candidate.path === root)?.name ?? root, path: root }, level: item.level ?? "error", text: `${item.rel}:${item.line ?? 1} ${item.message ?? "Check failed"}`, view: "files" });
    }
  }
  const portResult = await host.exec("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-F", "pcn"]).catch(() => null);
  const visible = host.settings.get("ports", "visible", []);
  const home = String(host.shared.get("herdr-vscode.home") ?? "");
  const outputChannel = String(host.settings.get("panel", "outputChannel", "git"));
  const outputResult = await host.fs.read(`${home}/${outputPath(outputChannel)}`).catch(() => null);
  return {
    problems,
    ports: parsePorts(portResult?.stdout).filter((port) => portVisible(visible, { ...port, pid: port.pid ?? 0, cmd: port.cmd ?? "" })),
    outputChannel,
    output: channelLines(typeof outputResult === "string" ? outputResult : "", outputChannel, OUTPUT_MAX_LINES),
    ...panelLayoutModel(host),
  };
}

/** @param {import("./host.js").Host} host @param {{ panel?: string, view?: string }} action */
export async function runWebAction(host, action) {
  if (action.panel) {
    await host.settings.set("panel", "view", action.panel);
    return;
  }
  if (action.view === "files") {
    await host.pickFolder();
  }
}
