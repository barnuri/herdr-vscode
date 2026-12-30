import { filterRunningPanes, groupRunning, sortFolders, buildTree, CLOSE_MODES, interruptArgs, planClose, DEFAULT_PREFS, SORTS, GROUPINGS, pickPrefs } from "./running-web-core.js";
import { allScripts, pmOf } from "./scripts-core.js";
import { fuzzyFilter, sortProjects, normalizeConfig, discovered, mergeProjects, pickCache, discoveryPlan, findArgs, findMatches, baseName, CACHE_FILE, addManualProject, removeManualProject } from "./projects-web-core.js";
import { PENDING_BADGE_KEY, nextPendingBadge, parseAudit, resolvePendingRoot, scanSettingsOf, summaryText } from "./pending-web-core.js";
import { UPDATE_TOGGLES, UPDATE_DEFAULTS, readUpdateConfig, appPlan, corePlan, waitingNotes, busyAgents } from "./updates-core.js";

function baseState() {
  return { busy: false, error: null, updatedAt: 0 };
}

function messageOf(error) {
  return String(error instanceof Error ? error.message : error);
}

export function createRunningVm(host) {
  const state = { ...baseState(), prefs: { ...DEFAULT_PREFS }, folders: [], tree: [] };
  const listeners = new Set();
  const emit = () => listeners.forEach((listener) => listener(state));
  const panes = () => host.terminals.list().filter((terminal) => terminal.live).map((terminal) => ({
    pane: terminal.address,
    terminal: terminal.address,
    tab: null,
    space: null,
    cwd: terminal.cwd,
    title: terminal.name ?? "",
    status: terminal.status,
    program: terminal.agent ? { name: terminal.name ?? "agent", shell: false } : null,
    branch: null,
    focused: false,
  }));
  return {
    state,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    async refresh() {
      state.busy = true;
      state.error = null;
      emit();
      try {
        await host.settings.whenReady();
        state.prefs = pickPrefs({
          sort: host.settings.get("running", "sort", DEFAULT_PREFS.sort),
          grouping: host.settings.get("running", "grouping", DEFAULT_PREFS.grouping),
          spacing: host.settings.get("running", "spacing", DEFAULT_PREFS.spacing),
          confirmKill: host.settings.get("running", "confirmKill", DEFAULT_PREFS.confirmKill),
          collapsible: host.settings.get("running", "collapsible", DEFAULT_PREFS.collapsible),
          collapsed: host.settings.get("running", "collapsed", DEFAULT_PREFS.collapsed),
          cardBackgrounds: host.settings.get("running", "cardBackgrounds", DEFAULT_PREFS.cardBackgrounds),
          hideOrchTerminals: host.settings.get("running", "hideOrchTerminals", DEFAULT_PREFS.hideOrchTerminals),
        });
        // list() is the cache from the last read, so the first refresh of a new view would draw stale rows.
        await host.terminals.refresh?.().catch(() => {});
        const rows = filterRunningPanes(panes(), state.prefs.hideOrchTerminals);
        state.folders = sortFolders(groupRunning({ panes: rows }), state.prefs.sort);
        state.tree = state.prefs.grouping === "tree" ? buildTree(state.folders) : [];
        state.updatedAt = Date.now();
      } catch (error) {
        state.error = messageOf(error);
      } finally {
        state.busy = false;
        emit();
      }
    },
    setPref(patch) {
      state.prefs = { ...state.prefs, ...patch };
      for (const [key, value] of Object.entries(patch)) void host.settings.set("running", key, value);
      emit();
    },
    cycleSort() { this.setPref({ sort: SORTS[(SORTS.indexOf(state.prefs.sort) + 1) % SORTS.length] }); },
    cycleGrouping() { this.setPref({ grouping: GROUPINGS[(GROUPINGS.indexOf(state.prefs.grouping) + 1) % GROUPINGS.length] }); },
    close(mode) {
      if (!CLOSE_MODES.includes(mode)) {
        throw new Error(`unknown close mode ${mode}`);
      }
      for (const row of planClose(state.folders, mode)) {
        if (row.terminal) host.terminals.kill(row.terminal);
      }
      void this.refresh();
    },
    open(row) {
      host.terminals.open({ folder: row.cwd });
    },
    async interrupt(row) {
      const result = await host.exec("hc", interruptArgs(row));
      if (result.code !== 0) {
        throw new Error(result.stderr.trim() || result.stdout.trim() || `hc exited with code ${result.code}`);
      }
      await this.refresh();
    },
  };
}

function scriptStore(host) {
  return host.shared.get("herdr-vscode.scripts") ?? { chosen: {}, recent: {}, pm: {} };
}

export function createScriptsVm(host) {
  const state = { ...baseState(), project: null, query: "", pm: "npm" };
  const listeners = new Set();
  const emit = () => listeners.forEach((listener) => listener(state));
  return {
    state,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    async refresh(root) {
      state.busy = true;
      state.error = null;
      emit();
      try {
        const terminal = host.terminals.list().find((candidate) => candidate.live && candidate.cwd);
        const start = root ?? terminal?.cwd ?? host.shared.get("herdr-vscode.active")?.root;
        state.project = start ? await loadScriptsProject(host, start) : null;
        state.pm = state.project ? pmOf(state.project, scriptStore(host).pm?.[state.project.root]) : "npm";
        state.updatedAt = Date.now();
      } catch (error) {
        state.error = messageOf(error);
      } finally {
        state.busy = false;
        emit();
      }
    },
    setQuery(query) { state.query = query; emit(); },
    entries() {
      const query = state.query.trim().toLowerCase();
      return state.project ? allScripts(state.project).filter((entry) => [entry.s.name, entry.s.cmd, entry.g.rel ?? ""].some((text) => text.toLowerCase().includes(query))) : [];
    },
    choosePm(pm) {
      if (!state.project || !state.project.installed.includes(pm)) return;
      const saved = scriptStore(host);
      host.shared.set("herdr-vscode.scripts", { ...saved, pm: { ...saved.pm, [state.project.root]: pm } });
      state.pm = pm;
      emit();
    },
    run(entry, beside = false) {
      if (!state.project) return;
      const saved = scriptStore(host);
      host.shared.set("herdr-vscode.scripts", { ...saved, chosen: { ...saved.chosen, [state.project.root]: entry.key }, recent: { ...saved.recent, [state.project.root]: [entry.key, ...(saved.recent?.[state.project.root] ?? []).filter((key) => key !== entry.key)].slice(0, 3) } });
      host.terminals.open({ folder: entry.g.dir, argv: [state.pm, "run", entry.s.name], place: beside ? "right" : "tab" });
    },
  };
}

async function loadScriptsProject(host, start) {
  let dir = start;
  for (let level = 0; dir && level <= 6; level++) {
    const text = await host.fs.read(`${dir}/package.json`).catch(() => null);
    let pkg = null;
    try { pkg = text ? JSON.parse(text) : null; } catch { pkg = null; }
    if (pkg && pkg.scripts && Object.keys(pkg.scripts).length) {
      const groups = [{ name: pkg.name ?? baseName(dir), dir, scripts: Object.entries(pkg.scripts).map(([name, cmd]) => ({ name, cmd: String(cmd) })) }];
      return { root: dir, name: groups[0].name, detected: "npm", declared: false, installed: ["npm", "pnpm", "bun", "yarn"], groups };
    }
    if (dir === "/") break;
    dir = dir.replace(/\/[^/]+\/?$/, "") || "/";
  }
  return null;
}

// A project root may take minutes to walk (`find` over a large folder), so each lookup gets this long.
const DISCOVERY_TIMEOUT_MS = 300_000;

export function createProjectsVm(host) {
  const state = { ...baseState(), projects: [], query: "" };
  const listeners = new Set();
  const emit = () => listeners.forEach((listener) => listener(state));
  const home = host.shared.get("herdr-vscode.home");
  return {
    state,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    shown() { return fuzzyFilter(sortProjects(state.projects), state.query); },
    setQuery(query) { state.query = query; emit(); },
    async refresh() {
      state.busy = true;
      state.error = null;
      emit();
      try {
        const cached = pickCache(JSON.parse(await host.fs.read(`${home}/${CACHE_FILE}`) ?? "null"));
        if (!state.projects.length && cached.length) state.projects = cached;
        await host.settings.whenReady();
        const raw = Object.fromEntries(["globs", "excludes", "projects", "autoOpen"].map((key) => [key, host.settings.get("projects", key, undefined)]));
        const config = normalizeConfig(raw, home);
        const plan = discoveryPlan(config.globs, config.excludes, home);
        // One lookup per root: a slow or failing root must not fail the others, so each settles on its own.
        const lookups = [
          ...plan.finds.map((find) => ({ root: find.root, run: async () => findMatches((await host.exec("find", findArgs(find.root, plan.prunes), { timeout: DISCOVERY_TIMEOUT_MS })).stdout, find.glob) })),
          ...plan.shell.map((glob) => ({ root: glob, run: async () => (await host.exec("zsh", ["-fc", "setopt null_glob extended_glob; print -rl -- ${~1}", "projects", glob], { timeout: DISCOVERY_TIMEOUT_MS })).stdout.split("\n").filter(Boolean) })),
        ];
        const settled = await Promise.allSettled(lookups.map((lookup) => lookup.run()));
        const failures = settled.flatMap((result, index) => (result.status === "rejected" ? [`Discovery failed: ${lookups[index].root}: ${messageOf(result.reason)}`] : []));
        const found = settled.flatMap((result) => (result.status === "fulfilled" ? result.value : []));
        // Every root failed: keep the list shown before (the cache), and report why.
        if (lookups.length && failures.length === lookups.length) {
          state.error = failures.join("\n");
          return;
        }
        state.projects = mergeProjects(config.projects, discovered(found, config.excludes, home));
        state.error = failures.length ? failures.join("\n") : null;
        state.updatedAt = Date.now();
      } catch (error) {
        state.error = messageOf(error);
      } finally {
        state.busy = false;
        emit();
      }
    },
    async edit(path, remove = false) {
      const raw = Object.fromEntries(["globs", "excludes", "projects", "autoOpen"].map((key) => [key, host.settings.get("projects", key, undefined)]));
      const next = /** @type {{ projects: unknown[] }} */ (remove ? removeManualProject(raw, path) : addManualProject(raw, path, baseName(path)));
      await host.settings.set("projects", "projects", next.projects);
      await this.refresh();
    },
    open(project) {
      host.terminals.open({ folder: project.path });
    },
  };
}

const pendingVms = new WeakMap();

export function createPendingVm(host) {
  const existing = pendingVms.get(host);
  if (existing) return existing;
  const state = { ...baseState(), result: { repos: [], scanned: 0 }, root: null, ran: false, stale: false };
  const listeners = new Set();
  const emit = () => listeners.forEach((listener) => listener(state));
  let inFlight = null;
  let last = null;

  const vm = {
    state,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    refresh() {
      if (inFlight) return inFlight;
      state.busy = true;
      state.error = null;
      emit();
      inFlight = (async () => {
        let selectedRoot = state.root;
        try {
          const home = host.shared.get("herdr-vscode.home");
          const appCwd = host.app?.cwd;
          const userRoot = host.settings.get("pending", "root", "");
          let modRoot = "";
          let modScript = "";
          if (appCwd) {
            const text = await host.fs.read(`${appCwd}/mods/herdr-vscode-pending/mod.json`);
            try {
              const settings = JSON.parse(text ?? "{}").settings ?? {};
              modRoot = String(settings.root ?? "");
              modScript = String(settings.auditScript ?? "");
            } catch {
              modRoot = "";
              modScript = "";
            }
          }
          const scriptSetting = String(host.settings.get("pending", "auditScript", "") ?? "").trim() || modScript;
          const { script } = scanSettingsOf({ script: scriptSetting, home, appCwd });
          const picked = await resolvePendingRoot({
            userRoot,
            modRoot,
            home,
            probe: async (path) => host.exec("test", ["-d", path], { timeout: 5000 }),
          });
          selectedRoot = picked.root;
          state.root = selectedRoot;
          if (!picked.ok) {
            state.error = picked.error;
            applyBadge({ root: selectedRoot, ok: false, transient: picked.transient, repoCount: 0 });
            return;
          }
          const result = await host.exec("python3", ["-I", script, "--json", "--root", picked.root], { timeout: 60000 });
          const parsed = result.code === 0 ? parseAudit(result.stdout) : { error: result.stderr.trim() || `repo-pending-audit exited ${result.code}` };
          state.error = parsed.error ?? null;
          if (parsed.error) {
            applyBadge({ root: selectedRoot, ok: false, transient: true, repoCount: 0 });
            return;
          }
          state.result = parsed;
          state.updatedAt = Date.now();
          state.ran = true;
          applyBadge({ root: selectedRoot, ok: true, transient: false, repoCount: parsed.repos.length });
        } catch (error) {
          state.error = messageOf(error);
          applyBadge({ root: selectedRoot, ok: false, transient: true, repoCount: 0 });
        } finally {
          state.busy = false;
          inFlight = null;
          emit();
        }
      })();
      return inFlight;
    },
    summary() { return summaryText(state.result); },
    open(repo) { host.terminals.open({ folder: repo.path }); },
    async copy(repo) { await host.clipboard.write(repo.path); host.notify({ title: "Path copied", body: repo.path }); },
    async sync(repo) {
      if (repo.sync === "pull") await host.exec("git", ["pull"], { cwd: repo.path });
      await host.exec("git", ["push"], { cwd: repo.path });
      await vm.refresh();
    },
  };

  function applyBadge({ root, ok, transient, repoCount }) {
    const next = nextPendingBadge({ last, root, ok, transient, repoCount });
    last = { root: next.root, count: next.count };
    state.stale = next.stale;
    if (!ok && !next.keepResult) {
      state.result = { repos: [], scanned: 0 };
      state.ran = false;
    }
    if (host.shared.get(PENDING_BADGE_KEY) !== next.count) host.shared.set(PENDING_BADGE_KEY, next.count);
  }

  pendingVms.set(host, vm);
  return vm;
}


export function createUpdatesVm(host) {
  const state = { ...baseState(), config: readUpdateConfig(null), info: {} };
  const listeners = new Set();
  const emit = () => listeners.forEach((listener) => listener(state));
  return {
    state,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    async refresh() {
      state.busy = true;
      state.error = null;
      emit();
      try {
        await host.settings.whenReady();
        const stored = {
          autoUpdateMajors: host.settings.get("updates", "autoUpdateMajors", UPDATE_DEFAULTS.autoUpdateMajors),
          autoUpdateMinors: host.settings.get("updates", "autoUpdateMinors", UPDATE_DEFAULTS.autoUpdateMinors),
          autoUpdatePatches: host.settings.get("updates", "autoUpdatePatches", UPDATE_DEFAULTS.autoUpdatePatches),
          checkIntervalMinutes: host.settings.get("updates", "checkIntervalMinutes", UPDATE_DEFAULTS.checkIntervalMinutes),
          autoUpdateApp: host.settings.get("updates", "autoUpdateApp", UPDATE_DEFAULTS.autoUpdateApp),
          autoUpdateCore: host.settings.get("updates", "autoUpdateCore", UPDATE_DEFAULTS.autoUpdateCore),
        };
        state.config = readUpdateConfig(JSON.stringify(stored));
        state.info = host.shared.get("herdr-vscode.updates.info") ?? {};
        state.updatedAt = Date.now();
      } catch (error) {
        state.error = messageOf(error);
      } finally {
        state.busy = false;
        emit();
      }
    },
    plans() {
      const agents = Array.from(host.shared.get("herdr-vscode.agents") ?? []);
      return { app: appPlan(state.info, state.config.config, agents), core: corePlan(state.info, state.config.config), busy: busyAgents(agents).length, notes: waitingNotes(state.info) };
    },
    async toggle(key) {
      if (!UPDATE_TOGGLES.includes(key)) return;
      await host.settings.set("updates", key, !state.config.config[key]);
      await this.refresh();
    },
    async action(action, ask = confirmInBrowser) {
      const question = UPDATE_CONFIRMS[action];
      if (question && !ask(question)) return;
      await host.exec("herdr-app", ["do", action]);
    },
  };
}

const UPDATE_CONFIRMS = {
  "app.update": "Restart into the new app version now?",
  "app.update_core": "Update herdr-core now?",
};

// Denies when no browser confirm exists, so a missing prompt never runs an update.
function confirmInBrowser(question) {
  return globalThis.confirm?.(question) ?? false;
}
