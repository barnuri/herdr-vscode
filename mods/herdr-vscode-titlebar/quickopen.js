import { div } from "gpui-kit";
import { v_flex, h_flex, Input, InputState } from "gpui-base";
import { theme, run, closeOverlay, props, shared, setShared, spaces, panes, readTextFile, commands, keys, window, exec, appHome, checking } from "herdr";
import { TERMINAL_ACTION_KEY, requestEditorSelection } from "./terminal-core.js";
import { toast } from "./log.js";
import { workspace, git, baseName, ctx, rootFor } from "./ws.js";
import { describeTab } from "./kinds.js";
import { spaceFor } from "./projects-web-core.js";
import { rankFiles, matchPath, runsOf, parseQuery, symbolsOf, workspaceSymbols, commandLabel, keyLabel, actionToRun, prepareFiles, scoreSlice, topFiles, queryWords, withRecent, FIND_FILES_SCRIPT, parseFindFiles, rankedFilesFor, currentQuickRow, discoverableFiles, addPaletteCommands, withoutMissingRecent, mergeRecent, withRecentFolder, RECENT_FOLDERS_KEY } from "./quickopen-core.js";
import { paletteAction, parseManifests } from "./keybindings-core.js";
import { grepArgs, parseGrep, matchSnippet, searchExcludeMap } from "./search-core.js";
import { CHECK_SIBLINGS_SCRIPT, excludeMatcher, excludedPath, hasSiblingExcludes, probeSiblings, requiredSiblings } from "./tree-core.js";
import { Icon, FileIcon, tint } from "./ui.js";
import * as blockedHost from "herdr";
import { installBlockedFeatureHost, installBlockedFeatureToggle } from "./blocked-features.js";
import { featureEnabled, getSetting } from "./settings.js";
import { filesPreparedCommands } from "./blocked-feature-palettes.js";

export const QO_ROW = 24;
export const QO_ROWS = 18;
export const QO_HEAD = 38;
export const QUICK_FILE_KEY = "herdr-vscode.goto.openFile";
const RECENT_KEY = "herdr-vscode.goto.recent";
const CMD_RECENT_KEY = "herdr-vscode.cmd.recent";
const PLACEHOLDER = "Search files by name, or type a path (/abs, ~/x, ../x) (append : to go to line or @ to go to symbol)";
const PATH_SCRIPT = 'p="$1"; case "$p" in "~"|"~/"*) p="$HOME${p#\\~}";; /*) ;; *) p="$2/$p";; esac; d=$(dirname -- "$p") && [ -f "$p" ] && cd -- "$d" && printf "%s/%s" "$(pwd -P)" "$(basename -- "$p")"';
// Prints the 1-based index of each path argument that does not exist.
const RECENT_CHECK_SCRIPT = 'n=0; for p in "$@"; do n=$((n+1)); [ -e "$p" ] || printf "%s\\n" "$n"; done';
const SLICE = 2500;
const MAX_FILE_HITS = 200;
const MAX_TEXT_HITS = 200;
const MAX_COMMANDS = 300;
const MAX_RECENT_FILES = 50;
const MAX_RECENT_HITS = 20;
const MAX_RECENT_COMMANDS = 12;
const TEXT_SEARCH_DELAY_MS = 250;
const DISCOVERY_SETTINGS_MS = 300;
const TEXT_SEARCH_TIMEOUT_MS = 15000;
const SNIPPET = { before: 20, width: 90 };
const KEY_SECTIONS = ["layout:herdr-vscode", "global"];
const MIN_THUMB_HEIGHT = 18;
// Prints the folder name of every installed mod with a mod.json (as keybindings-editor does).
const MANIFEST_LIST_SCRIPT = 'for d in "$1"/*/; do if [ -f "$d$2" ]; then basename "$d"; fi; done; exit 0';
const MANIFEST_SCAN_TIMEOUT_MS = 10000;

/** @typedef {{ name: string, path: string, on?: string|null }} QuickRoot */
/** @typedef {{ root: QuickRoot, rel: string, on?: any }} QuickFile */
/** @typedef {{ text: string, hit: boolean }} TextRun */
/** @typedef {{ text: string, file?: QuickFile, line?: number|null, col?: number|null, kind?: string, key?: string, group?: string|null, label?: TextRun[], desc?: TextRun[], icon?: any, right?: string, tip?: string, keys?: string, prefix?: string, action?: string, recent?: boolean }} QuickRow */
/** @typedef {{root: QuickRoot, paths: string[]}} QuickListing */

// herdr-vscode's own commands. The installed mods' mod.json palette entries are added at runtime
// (loadManifests), since mods' commands aren't in commands().
const VX_COMMANDS = [
  ["herdr-vscode-titlebar.goto", "Go to File…"],
  ["herdr-vscode-activity.explorer", "View: Show Explorer"],
  ["herdr-vscode-activity.search", "View: Show Search"],
  ["herdr-vscode-activity.scm", "View: Show Source Control"],
  ["herdr-vscode-activity.ci", "View: Show CI / CD"],
  ["herdr-vscode-activity.spaces", "View: Show Spaces"],
  ["herdr-vscode-activity.agents", "View: Show Agents"],
  ["herdr-vscode-activity.panel", "View: Toggle Panel"],
  ["herdr-vscode-activity.zen", "View: Toggle Zen Mode"],
  ["herdr-vscode-activity.problems", "View: Show Problems"],
  ["herdr-vscode-activity.output", "View: Show Output"],
  ["herdr-vscode-activity.terminal", "View: Show Terminal"],
  ["herdr-vscode-activity.ports", "View: Show Ports"],
  ["herdr-vscode-activity.tests", "View: Show Testing"],
  ["herdr-vscode-activity.runtests", "Test: Run All Tests"],
  ["herdr-vscode-activity.rerunfailed", "Test: Rerun Failed Tests"],
  ["herdr-vscode-activity.newterm", "Terminal: Create New Terminal in the Panel"],
  ["herdr-vscode-panel.clear", "Terminal: Clear"],
  ["herdr-vscode-panel.kill", "Terminal: Kill Active Terminal"],
  ["herdr-vscode-panel.split", "Terminal: Split Terminal"],
  ["herdr-vscode-panel.restart", "Terminal: Restart Active Terminal"],
  ["herdr-vscode-panel.duplicate", "Terminal: Duplicate Active Terminal"],
  ["herdr-vscode-panel.runFile", "Terminal: Run Active File In Active Terminal"],
  ["herdr-vscode-titlebar.runSelectedText", "Terminal: Run Selected Text In Active Terminal"],
  ["herdr-vscode-panel.recent", "Terminal: Run Recent Command…"],
  ["herdr-vscode-panel.recentDir", "Terminal: Go to Recent Directory…"],
  ["herdr-vscode-panel.terminal.selectAll", "Terminal: Select All"],
  ["herdr-vscode-panel.terminal.copy", "Terminal: Copy Selection"],
  ["herdr-vscode-panel.terminal.copyAndClear", "Terminal: Copy and Clear Selection"],
  ["herdr-vscode-panel.terminal.selectLeft", "Terminal: Extend Selection Left"],
  ["herdr-vscode-panel.terminal.selectRight", "Terminal: Extend Selection Right"],
  ["herdr-vscode-panel.terminal.selectUp", "Terminal: Select to Previous Line"],
  ["herdr-vscode-panel.terminal.selectDown", "Terminal: Select to Next Line"],
  ["herdr-vscode-panel.terminal.selectPageUp", "Terminal: Select to Previous Page"],
  ["herdr-vscode-panel.terminal.selectPageDown", "Terminal: Select to Next Page"],
  ["herdr-vscode-panel.terminal.selectLineStart", "Terminal: Select to Start of Line"],
  ["herdr-vscode-panel.terminal.selectLineEnd", "Terminal: Select to End of Line"],
  ["herdr-vscode-panel.terminal.clearSelection", "Terminal: Clear Selection"],
  ["herdr-vscode-panel.terminal.rightClickProgram", "Terminal: Send Right Click to Program"],
  ["herdr-vscode-panel.terminal.rightClickMenu", "Terminal: Show Right-Click Menu"],
  ["herdr-vscode-panel.terminal.scrollTop", "Terminal: Scroll to Top"],
  ["herdr-vscode-panel.terminal.scrollBottom", "Terminal: Scroll to Bottom"],
  ["herdr-vscode-panel.quickChat", "Chat: Open Quick Chat"],
  ["herdr-vscode-activity.checks", "Problems: Run Checks (typecheck + lint)"],
  ["herdr-vscode-tabs.switch", "View: Quick Open Previous Tab"],
  ["herdr-vscode-tabs.list", "View: Show All Tabs"],
  ["herdr-vscode-files.edit", "File: Edit / Stop Editing"],
  ["herdr-vscode-files.save", "File: Save"],
  ["herdr-vscode-titlebar.saveAll", "File: Save All"],
  ["herdr-vscode-files.revertFile", "File: Revert File"],
  ["herdr-vscode-files.saveWithoutFormatting", "File: Save Without Formatting"],
  ["herdr-vscode-files.find", "File: Find"],
  ["herdr-vscode-files.replace", "File: Replace"],
  ["herdr-vscode-titlebar.symbols", "Go to Symbol in Editor…"],
  ["herdr-vscode-titlebar.workspaceSymbols", "Go to Symbol in Workspace…"],
  ["herdr-vscode-titlebar.line", "Go to Line…"],
  ["herdr-vscode-tabs.back", "Go Back"],
  ["herdr-vscode-tabs.forward", "Go Forward"],
  ["herdr-vscode-tabs.reopenClosed", "Reopen Closed Editor"],
  ["herdr-vscode-activity.settings", "Preferences: Open Settings (UI)"],
  ["herdr-vscode-activity.settingsJson", "Preferences: Open User Settings (JSON)"],
  ["herdr-vscode-activity.keybindings", "Preferences: Open Keyboard Shortcuts"],
  ["herdr-vscode-activity.keybindingsJson", "Preferences: Open Keyboard Shortcuts (JSON)"],
  // VS Code names for Herdr's app commands (herdr.d.ts: app.zoom_in, app.welcome, app.whats_new, app.settings {section}).
  ["app.zoom_in", "View: Zoom In"],
  ["app.zoom_out", "View: Zoom Out"],
  ["app.zoom_reset", "View: Reset Zoom"],
  ["app.settings:look", "Preferences: Color Theme"],
  ["app.welcome", "Help: Welcome"],
  ["app.whats_new", "Help: Release Notes"],
  ["herdr-vscode-activity.secondary", "View: Toggle Secondary Side Bar Visibility"],
  ["herdr-vscode-activity.moveview", "View: Move View to Secondary Side Bar"],
  ["herdr-vscode-activity.moveback", "View: Move View to Primary Side Bar"],
  ["herdr-vscode-activity.panelleft", "View: Move Panel Left"],
  ["herdr-vscode-activity.panelright", "View: Move Panel Right"],
  ["herdr-vscode-activity.panelbottom", "View: Move Panel To Bottom"],
  ["herdr-vscode-tabs.splitright", "View: Split Editor Right"],
  ["herdr-vscode-tabs.splitdown", "View: Split Editor Down"],
  ["pane.go:left", "View: Focus Left Editor Group"],
  ["pane.go:right", "View: Focus Right Editor Group"],
  ["pane.go:up", "View: Focus Editor Group Above"],
  ["pane.go:down", "View: Focus Editor Group Below"],
  ["pane.swap:left", "View: Move Editor Group Left"],
  ["pane.swap:right", "View: Move Editor Group Right"],
  ["pane.swap:up", "View: Move Editor Group Up"],
  ["pane.swap:down", "View: Move Editor Group Down"],
  ["pane.zoom", "View: Toggle Maximize Editor Group"],
  ["pane.close", "View: Close Editor Group"],
];
const HELP = [
  ["", "Go to File"],
  [":", "Go to Line"],
  ["@", "Go to Symbol in Editor"],
  ["#", "Go to Symbol in Workspace"],
  [">", "Show and Run Commands"],
  ["%", "Search for Text"],
];
const SYMBOL_LOOK = {
  class: ["◆", "ansi3"], interface: ["◇", "ansi4"], enum: ["E", "ansi3"], type: ["T", "ansi4"],
  function: ["ƒ", "ansi5"], method: ["ƒ", "ansi5"], variable: ["x", "ansi6"], heading: ["#", "muted"],
};
const DEFAULT_SYMBOL_LOOK = ["•", "muted"];

// A command matches on its label and on its mod.json `words`; only label letters are highlighted.
const matchCommand = (/** @type {any} */ command, /** @type {string} */ text) => {
  const found = matchPath(`${command.label} ${command.words ?? ""}`, text);
  return found && { score: found.score, at: found.at.filter((/** @type {number} */ index) => index < command.label.length) };
};
const sameFile = (/** @type {any} */ a, /** @type {any} */ b) => (a.root.on ?? a.on ?? null) === (b.root.on ?? b.on ?? null) && a.root.path === b.root.path && a.rel === b.rel;
const plain = (/** @type {any} */ text) => [{ text, hit: false }];
const note = (/** @type {any} */ text, /** @type {any} */ desc = []) => [{ kind: "note", key: "n", label: plain(text), desc }];
const isFileMode = (/** @type {any} */ kind) => kind === "preview" || kind === "diff";
const withoutFile = (/** @type {any} */ list, /** @type {any} */ file) => list.filter((/** @type {any} */ entry) => !(entry?.root?.path === file.root.path && entry.rel === file.rel));

/** @type {any} */
export const quickMethods = {
  initQuick(/** @type {any} */ options, /** @type {any} */ cx) {
    this.quick = true;
    this.recentOnly = Boolean(options.goto?.recent);
    this.editorTarget = options.goto?.pane ?? null;
    const panel = /** @type {{shown?:string|null}|null} */ (shared("herdr-vscode.panel"));
    this.terminalTarget = options.goto?.terminal ?? panel?.shown ?? null;
    /** @type {QuickListing[] | null} */
    this.files = null;
    this.discoveryGeneration = 0;
    this.discoverySignature = null;
    this.discoveryRules = new Map();
    this.cursor = 0;
    this.hovered = null;
    this.focusHandle = cx.focus_handle();
    this.top = 0;
    this.wheel = 0;
    this.textGen = 0;
    this.rankGen = 0;
    this.pathGen = 0;
    this.pathHit = null;
    this.prepared = null;
    this.fileHits = null;
    this.rowsCache = [];
    this.query = InputState.new({ placeholder: PLACEHOLDER });
    const start = options.goto?.query ?? "";
    if (start) {
      this.query.set_value(start);
      this.query.set_selected_range({ start: start.length, end: start.length });
    }
    this.query.on("change", (/** @type {any} */ _e, /** @type {any} */ cx) => this.changed(cx));
    this.query.on("submit", (/** @type {any} */ e, /** @type {any} */ cx) => {
      this.choose(this.cursor, this.renderedRows?.[this.cursor], this.renderedQuery, cx, Boolean(e?.secondary));
    });
    this.query.focus();
    this.current = this.currentFile();
    this.manifests = [];
    this.loadFiles(cx);
    this.pruneRecent(cx);
    this.loadManifests(cx);
    this.changed(cx);
    cx.timer.every(DISCOVERY_SETTINGS_MS, (/** @type {any} */ cx) => this.applyDiscoverySettings(cx));
  },

  roots() {
    const roots = workspace()?.roots ?? [];
    if (roots.length) {
      return roots;
    }
    const context = ctx();
    return context.cwd ? [{ name: baseName(context.cwd), path: context.cwd, on: context.on ?? null }] : [];
  },

  loadFiles(/** @type {any} */ cx) {
    const roots = this.roots();
    cx.spawn(async (/** @type {any} */ cx) => {
      const lists = await Promise.all(roots.map(async (/** @type {any} */ root) => {
        const gitFiles = await git(["ls-files", "-z", "-co", "--exclude-standard"], { cwd: root.path, on: root.on ?? null }).catch(/** @returns {any} */ () => null);
        let paths = gitFiles?.code === 0 ? gitFiles.stdout.split("\0").filter(Boolean) : null;
        if (!paths) {
          const found = await exec("sh", ["-c", FIND_FILES_SCRIPT, "herdr-vscode-qo", root.path], { on: root.on ?? null }).catch(/** @returns {any} */ () => null);
          paths = found?.code === 0 ? parseFindFiles(found.stdout) : [];
        }
        return { root, paths };
      }));
      this.files = lists;
      this.applyDiscoverySettings(cx);
    });
  },

  // Removes recent files that were deleted or moved since they were opened. One shell call per remote host.
  pruneRecent(/** @type {any} */ cx) {
    const entries = /** @type {any[]} */ (shared(RECENT_KEY) ?? []);
    if (!entries.length || checking()) {
      return;
    }
    /** @type {Map<string|null, any[]>} */
    const byHost = new Map();
    for (const entry of entries) {
      const on = entry?.on ?? null;
      byHost.set(on, [...(byHost.get(on) ?? []), entry]);
    }
    cx.spawn(async (/** @type {any} */ cx) => {
      const missing = (await Promise.all([...byHost].map(async ([on, group]) => {
        const paths = group.map((/** @type {any} */ entry) => `${entry.root.path}/${entry.rel}`);
        const result = await exec("sh", ["-c", RECENT_CHECK_SCRIPT, "herdr-vscode-recent", ...paths], { on }).catch(/** @returns {any} */ () => null);
        if (result?.code !== 0) {
          return [];
        }
        return String(result.stdout).split("\n").map((/** @type {string} */ line) => group[Number(line) - 1]).filter(Boolean);
      }))).flat();
      if (!missing.length) {
        return;
      }
      setShared(RECENT_KEY, withoutMissingRecent(/** @type {any[]} */ (shared(RECENT_KEY) ?? []), missing));
      this.refresh(cx);
    });
  },

  // Reads the palette of every installed mod (`palette` in its mod.json) once; the rows appear when it is read.
  loadManifests(/** @type {any} */ cx) {
    if (checking()) {
      return;
    }
    cx.spawn(async (/** @type {any} */ cx) => {
      const listing = await exec("sh", ["-c", MANIFEST_LIST_SCRIPT, "herdr-vscode-mods", `${appHome()}/mods`, "mod.json"], { timeout: MANIFEST_SCAN_TIMEOUT_MS }).catch(/** @returns {null} */ () => null);
      const mods = (listing?.stdout ?? "").split("\n").filter(Boolean);
      const files = await Promise.all(mods.map(async (/** @type {string} */ mod) => ({ mod, text: await readTextFile(`${appHome()}/mods/${mod}/mod.json`).catch(/** @returns {null} */ () => null) })));
      this.manifests = parseManifests(files).palettes;
      this.refresh(cx);
    });
  },

  discoveryMap(/** @type {QuickRoot} */ root) {
    const context = { path: root.path, on: root.on ?? null };
    return searchExcludeMap(getSetting("files", "exclude", {}, context), getSetting("search", "exclude", {}, context));
  },

  applyDiscoverySettings(/** @type {any} */ cx) {
    /** @type {QuickListing[] | null} */
    const files = this.files;
    if (!files) {
      return;
    }
    const maps = files.map(({ root }) => this.discoveryMap(root));
    const signature = JSON.stringify(maps);
    if (signature === this.discoverySignature) {
      return;
    }
    this.discoverySignature = signature;
    const generation = ++this.discoveryGeneration;
    this.rankGen++;
    this.prepared = null;
    this.fileHits = null;
    this.discoveryRules = new Map();
    this.refresh(cx);
    cx.spawn(async (/** @type {any} */ taskCx) => {
      const lists = await Promise.all(files.map(async ({ root, paths }, index) => {
        const map = maps[index];
        const matches = excludeMatcher(map);
        const recent = this.recentFiles().filter((/** @type {QuickFile} */ file) => file.root.path === root.path && (file.on ?? null) === (root.on ?? null));
        const needed = hasSiblingExcludes(map) ? requiredSiblings(matches, [...paths, ...recent.map((/** @type {QuickFile} */ file) => file.rel)]) : [];
        const hasSibling = await probeSiblings(needed, (batch) => exec("sh", ["-c", CHECK_SIBLINGS_SCRIPT, "herdr-vscode-siblings", ...batch], { cwd: root.path, on: root.on ?? null }).then((result) => result.stdout, () => ""));
        return { root, matches, hasSibling, paths: discoverableFiles(paths, map, hasSibling) };
      }));
      if (generation !== this.discoveryGeneration) {
        return;
      }
      this.discoveryRules = new Map(lists.map((list) => [JSON.stringify([list.root.path, list.root.on ?? null]), list]));
      this.prepared = prepareFiles(lists.flatMap(({ root, paths }) => paths.map((rel) => ({ root, rel, on: root.on ?? null }))));
      const query = parseQuery(this.query.value());
      if (query.mode === "files" && query.text) {
        this.rankAsync(query.text, taskCx);
      }
      this.refresh(taskCx);
    });
  },

  // The file in the active tab (a preview or a diff), for : and @.
  currentFile() {
    const space = spaces().find((s) => s.active);
    const tab = space?.tabs?.find((t) => t.active);
    if (!tab) {
      return null;
    }
    const described = describeTab(tab, space.id);
    const value = described.value;
    const rel = value?.rel ?? value?.path;
    if (!isFileMode(described.kind) || !value?.root || !rel) {
      return null;
    }
    const root = rootFor(value.root, workspace()?.roots) ?? { name: baseName(value.root), path: value.root };
    return { root, rel, on: value.on ?? null };
  },

  changed(/** @type {any} */ cx, keepCursor = false) {
    if (!keepCursor) {
      this.cursor = 0;
    }
    const query = parseQuery(this.query.value());
    this.textGen++;
    const needsText = query.mode === "symbols" || query.mode === "line";
    if (needsText && this.current && this.currentText === undefined) {
      this.loadCurrentText(cx);
    }
    if (query.mode === "text") {
      this.searchText(query.text, cx);
    }
    if (query.mode === "workspaceSymbols") {
      this.searchSymbols(query.text, cx);
    }
    if (query.mode === "files" && query.text && this.prepared) {
      this.rankAsync(query.text, cx);
    }
    if (query.mode === "files" && query.text) {
      this.resolvePath(query.text, cx);
    }
    this.refresh(cx);
  },

  // A typed path is relative to the current folder (`..` and `~` work), or absolute. It opens
  // even outside the workspace; the row exists only when the file exists.
  resolvePath(/** @type {any} */ text, /** @type {any} */ cx) {
    const gen = ++this.pathGen;
    cx.spawn(async (/** @type {any} */ cx) => {
      const file = await this.resolvePathQuery(text);
      if (gen !== this.pathGen) {
        return;
      }
      this.pathHit = { text, file };
      this.refresh(cx);
    });
  },

  async resolvePathQuery(/** @type {any} */ text) {
    const context = ctx();
    const on = context.on ?? null;
    const active = { path: context.cwd ?? "", on };
    const scoped = /^(?:~(?:\/|$)|\/|\.{1,2}\/)/.test(text);
    const roots = this.roots();
    const targets = scoped ? [active] : [active, ...roots.filter((/** @type {QuickRoot} */ root) => root.path !== active.path || (root.on ?? null) !== on)];
    const results = await Promise.all(targets.map(async (target) => {
      if (!target.path && !scoped) {
        return null;
      }
      const result = await exec("sh", ["-c", PATH_SCRIPT, "herdr-vscode-path", text, target.path], { on: target.on ?? null }).catch(/** @returns {any} */ () => null);
      const abs = result?.code === 0 ? result.stdout : "";
      if (!abs) {
        return null;
      }
      const root = rootFor(abs, roots.filter((/** @type {QuickRoot} */ root) => (root.on ?? null) === (target.on ?? null)));
      if (root) {
        return { root, rel: abs.slice(root.path.replace(/\/$/, "").length + 1), on: target.on ?? null };
      }
      const slash = abs.lastIndexOf("/");
      const dir = abs.slice(0, slash) || "/";
      return { root: { name: baseName(dir) || "/", path: dir }, rel: abs.slice(slash + 1), on: target.on ?? null };
    }));
    return results.find(Boolean) ?? null;
  },

  loadCurrentText(/** @type {any} */ cx) {
    this.currentText = null;
    const file = this.current;
    cx.spawn(async (/** @type {any} */ cx) => {
      this.currentText = (await readTextFile(`${file.root.path}/${file.rel}`, { on: file.on }).catch(/** @returns {any} */ () => null)) ?? "";
      this.refresh(cx);
    });
  },

  refresh(/** @type {any} */ cx) {
    this.rowsQuery = this.query.value();
    this.rowsCache = this.rows(parseQuery(this.rowsQuery));
    this.cursor = Math.min(this.cursor, Math.max(0, this.rowsCache.length - 1));
    this.reveal();
    cx.notify();
  },

  // Keep the selected row inside the drawn window.
  reveal() {
    const count = this.rowsCache.length;
    if (this.cursor < this.top) {
      this.top = this.cursor;
    }
    if (this.cursor >= this.top + QO_ROWS) {
      this.top = this.cursor - QO_ROWS + 1;
    }
    this.top = Math.max(0, Math.min(this.top, Math.max(0, count - QO_ROWS)));
  },

  scrollBy(/** @type {any} */ event, /** @type {any} */ cx) {
    const count = this.rowsCache.length;
    if (count <= QO_ROWS) {
      return;
    }
    this.wheel += event.delta_lines ? event.delta_lines.y * QO_ROW : event.delta?.y ?? 0;
    let moved = false;
    while (Math.abs(this.wheel) >= QO_ROW) {
      this.top -= Math.sign(this.wheel);
      this.wheel -= Math.sign(this.wheel) * QO_ROW;
      moved = true;
    }
    this.top = Math.max(0, Math.min(this.top, count - QO_ROWS));
    if (moved) {
      cx.notify();
    }
  },

  // Ranks in slices between frames so typing stays responsive on large repos.
  rankAsync(/** @type {any} */ text, /** @type {any} */ cx) {
    const gen = ++this.rankGen;
    const prepared = this.prepared;
    const words = queryWords(text);
    /** @type {any[]} */
    const scored = [];
    const step = /** @returns {any} */ (/** @type {any} */ from, /** @type {any} */ cx) => {
      if (gen !== this.rankGen) {
        return;
      }
      const to = Math.min(from + SLICE, prepared.length);
      scoreSlice(prepared, words, from, to, scored);
      if (to < prepared.length) {
        return void cx.timer.after(0, (/** @type {any} */ cx) => step(to, cx));
      }
      this.fileHits = { text, list: topFiles(prepared, scored, text, MAX_FILE_HITS) };
      this.refresh(cx);
    };
    step(0, cx);
  },

  searchText(/** @type {any} */ text, /** @type {any} */ cx) {
    const gen = ++this.textGen;
    if (!text) {
      this.textHits = [];
      return;
    }
    this.textHits = null;
    cx.timer.after(TEXT_SEARCH_DELAY_MS, (/** @type {any} */ cx) => {
      if (gen !== this.textGen) {
        return;
      }
      cx.spawn(async (/** @type {any} */ cx) => {
        const hits = await this.grepRoots(text);
        if (gen !== this.textGen) {
          return;
        }
        this.textHits = hits;
        this.refresh(cx);
      });
    });
  },

  // # prefix: grep the workspace for the name, keep lines that define a symbol (no language server).
  searchSymbols(/** @type {any} */ text, /** @type {any} */ cx) {
    const gen = ++this.textGen;
    if (!text) {
      this.symbolHits = [];
      return;
    }
    this.symbolHits = null;
    cx.timer.after(TEXT_SEARCH_DELAY_MS, (/** @type {any} */ cx) => {
      if (gen !== this.textGen) {
        return;
      }
      cx.spawn(async (/** @type {any} */ cx) => {
        const hits = await this.grepRoots(text, { word: false });
        if (gen !== this.textGen) {
          return;
        }
        this.symbolHits = workspaceSymbols(hits, text, MAX_TEXT_HITS);
        this.refresh(cx);
      });
    });
  },

  workspaceSymbolRows(/** @type {any} */ query) {
    if (!query.text) {
      return note("Type the name of a symbol to open it (searches every repo of the workspace).");
    }
    if (!this.symbolHits) {
      return note("Searching…");
    }
    if (!this.symbolHits.length) {
      return note("No matching workspace symbols.");
    }
    const multi = this.roots().length > 1;
    return this.symbolHits.map((/** @type {any} */ hit, /** @type {any} */ index) => {
      const [glyph, color] = /** @type {Record<string, any>} */ (SYMBOL_LOOK)[hit.kind] ?? DEFAULT_SYMBOL_LOOK;
      return {
        kind: "line", key: `w:${hit.root.path}:${hit.rel}:${hit.line}`, file: { root: hit.root, rel: hit.rel }, line: hit.line,
        group: index === 0 ? `workspace symbols (${this.symbolHits.length})` : null, icon: { glyph, color },
        label: runsOf(hit.name, hit.at), desc: plain(`${multi ? `${hit.root.name} • ` : ""}${hit.rel}:${hit.line}`),
      };
    });
  },

  async grepRoots(/** @type {any} */ text, /** @type {any} */ options = {}) {
    const args = grepArgs(text, options);
    const groups = await Promise.all(this.roots().map(async (/** @type {any} */ root) => {
      const result = await git(args, { cwd: root.path, on: root.on ?? null, timeout: TEXT_SEARCH_TIMEOUT_MS }).catch(/** @returns {any} */ () => null);
      return { root, ...parseGrep(result?.code === 0 ? result.stdout : "", { maxMatches: MAX_TEXT_HITS }) };
    }));
    return groups
      .flatMap((group) => group.files.flatMap((/** @type {any} */ file) => file.matches.map((/** @type {any} */ match) => ({ root: group.root, rel: file.rel, on: group.root.on ?? null, ...match }))))
      .slice(0, MAX_TEXT_HITS);
  },

  recentFiles() {
    const live = new Map(this.roots().map((/** @type {any} */ root) => [root.path, root]));
    return /** @type {any[]} */ (shared(RECENT_KEY) ?? []).filter((/** @type {any} */ entry) => entry?.root?.path && entry.rel && (live.size === 0 || live.has(entry.root.path)))
      .map((/** @type {any} */ entry) => ({ root: rootFor(entry.root.path, workspace()?.roots) ?? live.get(entry.root.path) ?? entry.root, rel: entry.rel, on: live.get(entry.root.path)?.on ?? entry.on ?? null, at: entry.at ?? 0 }));
  },

  // The rows for the current query: { kind, group?, label runs, description runs, icon, … }.
  rows(/** @type {ReturnType<typeof parseQuery>} */ query) {
    /** @type {Record<string, () => any>} */
    const builders = {
      help: () => this.helpRows(),
      commands: () => this.commandRows(query),
      line: () => this.lineRows(query),
      symbols: () => this.symbolRows(query),
      text: () => this.textRows(query),
      workspaceSymbols: () => this.workspaceSymbolRows(query),
    };
    return (builders[query.mode] ?? (() => this.fileRows(query)))();
  },

  fileRow(/** @type {any} */ item, /** @type {any} */ group, /** @type {any} */ at, /** @type {ReturnType<typeof parseQuery>} */ query) {
    const multi = this.roots().length > 1;
    const name = baseName(item.rel);
    const cut = item.rel.length - name.length;
    const dir = cut > 0 ? item.rel.slice(0, cut - 1) : "";
    return {
      kind: "file", key: `f:${item.root.path}:${item.rel}`, file: item, group, line: query.line ?? null, col: query.col ?? null,
      icon: { file: item.rel }, label: runsOf(name, at, cut),
      desc: [...(multi ? [{ text: item.root.name, hit: false }] : []), ...(multi && dir ? [{ text: " • ", hit: false }] : []), ...runsOf(dir, at, 0)],
    };
  },

  helpRows() {
    return HELP.map(([prefix, what]) => ({ kind: "help", key: `h:${prefix}`, prefix, icon: { glyph: prefix || "…", color: "accent" }, label: plain(what), desc: /** @type {any[]} */ ([]) }));
  },

  commandItems(/** @type {any} */ list, /** @type {any} */ bound) {
    const items = new Map();
    for (const [action, label] of VX_COMMANDS) {
      items.set(action, { action, label });
    }
    installBlockedFeatureToggle(featureEnabled);
    installBlockedFeatureHost("languageIntelligence", blockedHost);
    for (const command of filesPreparedCommands()) {
      items.set(`herdr-vscode-files.${command.id}`, { action: `herdr-vscode-files.${command.id}`, label: command.title });
    }
    for (const command of list) {
      if (!command.args.some((/** @type {any} */ arg) => arg.required) && !items.has(command.name)) {
        items.set(command.name, { action: command.name, label: commandLabel(command.name), about: command.about });
      }
    }
    for (const binding of bound) {
      if (binding.action.includes(":") && !items.has(binding.action) && actionToRun(binding.action, list)) {
        items.set(binding.action, { action: binding.action, label: commandLabel(binding.action) });
      }
    }
    return addPaletteCommands(items, this.manifests ?? [], paletteAction);
  },

  commandRows(/** @type {any} */ query) {
    const list = commands() ?? [];
    const bound = keys() ?? [];
    const keyFor = (/** @type {any} */ action) => bound.find((binding) => binding.action === action && KEY_SECTIONS.includes(binding.section))?.keys ?? null;
    const items = this.commandItems(list, bound);
    const recent = (/** @type {any[]} */ (shared(CMD_RECENT_KEY) ?? [])).filter((/** @type {any} */ action) => items.has(action));
    const all = [...items.values()];
    const scored = query.text
      ? all.map((command) => ({ command, match: matchCommand(command, query.text) })).filter((entry) => entry.match).sort((a, b) => b.match.score - a.match.score)
      : [
        ...recent.map((/** @type {any} */ action) => items.get(action)).filter(Boolean).map((/** @type {any} */ command) => ({ command, match: /** @type {any} */ (null) })),
        ...all.filter((command) => !recent.includes(command.action)).sort((a, b) => a.label.localeCompare(b.label)).map((command) => ({ command, match: /** @type {any} */ (null) })),
      ];
    const groupAt = (/** @type {any} */ index) => {
      if (query.text || !recent.length) {
        return null;
      }
      if (index === 0) {
        return "recently used";
      }
      return index === recent.length ? "other commands" : null;
    };
    return scored.slice(0, MAX_COMMANDS).map(({ command, match }, index) => ({
      kind: "command", key: `c:${command.action}`, action: command.action, group: groupAt(index),
      label: runsOf(command.label, match?.at ?? []), desc: /** @type {any[]} */ ([]), tip: command.about, keys: keyFor(command.action),
    }));
  },

  lineRows(/** @type {any} */ query) {
    const file = this.current;
    if (!file) {
      return note("Open a file in the editor first, then go to a line.");
    }
    const lineCount = this.currentText ? this.currentText.split("\n").length : null;
    if (!query.line) {
      return note(`Type a line number${lineCount ? ` between 1 and ${lineCount}` : ""} to navigate to.`, plain(file.rel));
    }
    const line = lineCount ? Math.min(query.line, lineCount) : query.line;
    const label = `Go to line ${line}${query.col ? `, character ${query.col}` : ""}.`;
    return [{ kind: "line", key: "l", file, line, col: query.col, icon: { ui: "arrow-down" }, label: plain(label), desc: plain(baseName(file.rel)) }];
  },

  symbolRows(/** @type {any} */ query) {
    const file = this.current;
    if (!file) {
      return note("Open a file in the editor first, then go to a symbol.");
    }
    if (this.currentText === null || this.currentText === undefined) {
      return note("Reading symbols…");
    }
    const symbols = symbolsOf(this.currentText, undefined, file.rel);
    const hits = query.text
      ? symbols.map((symbol) => ({ symbol, match: matchPath(symbol.name, query.text) })).filter((entry) => entry.match).sort((a, b) => b.match.score - a.match.score)
      : symbols.map((symbol) => ({ symbol, match: /** @type {any} */ (null) }));
    if (!hits.length) {
      return note(symbols.length ? "No matching symbols." : "No symbols found in this file.");
    }
    return hits.map(({ symbol, match }, index) => {
      const [glyph, color] = /** @type {Record<string, any>} */ (SYMBOL_LOOK)[symbol.kind] ?? DEFAULT_SYMBOL_LOOK;
      return {
        kind: "line", key: `s:${symbol.line}:${symbol.name}`, file, line: symbol.line, group: index === 0 ? `symbols (${hits.length})` : null,
        icon: { glyph, color }, label: runsOf(symbol.name, match?.at ?? []), desc: plain(symbol.kind), right: `Ln ${symbol.line}`,
      };
    });
  },

  textRows(/** @type {any} */ query) {
    if (!query.text) {
      return note("Type to search for text in every repo of the workspace.");
    }
    if (!this.textHits) {
      return note("Searching…");
    }
    if (!this.textHits.length) {
      return note("No results found.");
    }
    const multi = this.roots().length > 1;
    return this.textHits.map((/** @type {any} */ hit, /** @type {any} */ index) => {
      const snippet = matchSnippet(hit.text, hit.col, query.text.length, SNIPPET);
      return {
        kind: "file", key: `t:${hit.root.path}:${hit.rel}:${hit.line}:${hit.col}`, file: { root: hit.root, rel: hit.rel, on: hit.on ?? null }, line: hit.line, col: hit.col,
        group: index === 0 ? "text results" : null, icon: { file: hit.rel },
        label: [{ text: snippet.head, hit: false }, { text: snippet.hit, hit: true }, { text: snippet.tail, hit: false }],
        desc: plain(`${multi ? `${hit.root.name} • ` : ""}${hit.rel}:${hit.line}`),
      };
    });
  },

  // File: Open Recent: the last 10 files and folders together, newest first.
  recentRows(/** @type {QuickFile[]} */ files, /** @type {any} */ query) {
    const rows = mergeRecent(files, shared(RECENT_FOLDERS_KEY) ?? []);
    if (!rows.length) {
      return note("No recently opened files or folders.");
    }
    return rows.map((/** @type {any} */ row, /** @type {number} */ index) => {
      const group = index === 0 ? "recently opened" : null;
      if (row.kind === "folder") {
        return { kind: "folder", key: row.key, folder: row.entry, group, icon: { ui: "folder" }, label: plain(row.entry.name ?? baseName(row.entry.path)), desc: plain(row.entry.path), recent: true };
      }
      return { ...this.fileRow(row.entry, group, [], query), recent: true };
    });
  },

  fileRows(/** @type {any} */ query) {
    const recent = this.recentFiles().filter((/** @type {QuickFile} */ file) => {
      const rule = this.discoveryRules.get(JSON.stringify([file.root.path, file.on ?? null]));
      const matches = rule?.matches ?? excludeMatcher(this.discoveryMap(file.root));
      return !excludedPath(matches, file.rel, true, rule?.hasSibling ?? (() => false));
    });
    if (!query.text) {
      if (this.recentOnly) {
        return this.recentRows(recent, query);
      }
      if (!recent.length) {
        return note("No recently opened files. Type to search every repo, or ? for help.");
      }
      return recent.slice(0, MAX_RECENT_FILES)
        .map((/** @type {any} */ item, /** @type {any} */ index) => ({ ...this.fileRow(item, index === 0 ? "recently opened" : null, [], query), recent: true }));
    }
    // A typed path that exists comes first, even outside the workspace.
    const pathFile = this.pathHit?.text === query.text ? this.pathHit.file : null;
    const pathRows = pathFile ? [this.fileRow(pathFile, "path", [], query)] : [];
    const recentHits = rankFiles(recent, query.text, MAX_RECENT_HITS);
    const others = rankedFilesFor(this.fileHits, query.text).filter((item) => !recentHits.some((hit) => sameFile(hit, item)) && !(pathFile && sameFile(pathFile, item)));
    const out = [
      ...pathRows,
      ...recentHits.map((item, index) => ({ ...this.fileRow(item, index === 0 && !pathRows.length ? "recently opened" : null, item.at, query), recent: true })),
      ...others.map((item, index) => this.fileRow(item, index === 0 && !pathRows.length && !recentHits.length ? "file results" : null, item.at, query)),
    ];
    const ranking = !this.prepared || this.fileHits?.text !== query.text;
    if (!out.length) {
      return note(ranking ? "Searching…" : "No matching results");
    }
    return out;
  },

  close() {
    closeOverlay(props()?.overlay);
  },

  remember(/** @type {any} */ file) {
    const rest = withoutFile(shared(RECENT_KEY) ?? [], file);
    setShared(RECENT_KEY, [{ root: { name: file.root.name, path: file.root.path }, rel: file.rel, on: file.on ?? null, at: Date.now() }, ...rest].slice(0, MAX_RECENT_FILES));
  },

  forget(/** @type {any} */ file, /** @type {any} */ cx) {
    setShared(RECENT_KEY, withoutFile(shared(RECENT_KEY) ?? [], file));
    this.refresh(cx);
  },

  // The same action as Projects: the space already working in the folder, else a new space.
  openFolder(/** @type {any} */ folder) {
    setShared(RECENT_FOLDERS_KEY, withRecentFolder(shared(RECENT_FOLDERS_KEY) ?? [], { path: folder.path, name: folder.name ?? baseName(folder.path) }, Date.now()));
    const space = spaceFor(folder, spaces());
    if (space) {
      run("space.select", { id: space.id });
      return;
    }
    run("space.new", { folder: folder.path, name: folder.name ?? baseName(folder.path) });
  },

  openFile(/** @type {any} */ file, /** @type {any} */ line, /** @type {any} */ col, /** @type {any} */ side) {
    this.remember(file);
    const value = { root: file.root.path, on: file.on ?? null, rel: file.rel, line, col };
    const space = spaces().find((s) => s.active);
    setShared(QUICK_FILE_KEY, { value, name: baseName(file.rel), space: space?.id, side });
    run("herdr-vscode-titlebar.openQuickFile");
  },

  choose(/** @type {number} */ index, /** @type {QuickRow|undefined} */ rendered, /** @type {string|undefined} */ query, /** @type {any} */ cx, side = false) {
    const row = currentQuickRow(this.rowsCache, index, rendered, this.query.value(), query);
    if (!row || row.kind === "note") {
      return;
    }
    if (row.kind === "help") {
      this.query.set_value(row.prefix);
      this.query.set_selected_range({ start: row.prefix.length, end: row.prefix.length });
      this.changed(cx);
      return;
    }
    this.close();
    if (row.kind === "file" || row.kind === "line") {
      return this.openFile(row.file, row.line, row.col, side);
    }
    if (row.kind === "folder") {
      return this.openFolder(row.folder);
    }
    if (row.kind !== "command") {
      return;
    }
    setShared(CMD_RECENT_KEY, withRecent(/** @type {string[]} */ (shared(CMD_RECENT_KEY) ?? []), row.action, MAX_RECENT_COMMANDS));
    const target = actionToRun(row.action, commands() ?? []);
    const address = this.terminalTarget;
    if (row.action === "herdr-vscode-titlebar.runSelectedText") {
      requestEditorSelection(this.editorTarget, address, panes(), setShared, (title) => toast("herdr-vscode-titlebar", { title, level: "warning" }));
      return;
    }
    const panelAction = /^herdr-vscode-panel\.(split|kill|restart|duplicate|clear|runFile|recent|recentDir|terminal\..+)$/.exec(row.action)?.[1];
    if (panelAction) {
      setShared(TERMINAL_ACTION_KEY, { command: panelAction, address });
      run("herdr-vscode-panel.targeted");
      return;
    }
    if (target) {
      run(target.name, target.args);
    }
  },

  move(/** @type {any} */ to, /** @type {any} */ count, /** @type {any} */ cx) {
    if (!count) {
      return;
    }
    this.cursor = ((to % count) + count) % count;
    this.reveal();
    cx.notify();
  },

  // Rows are cached and elements are single-use, so rows keep a description and drawing makes the element.
  iconEl(/** @type {any} */ t, /** @type {any} */ icon) {
    if (icon.file) {
      return FileIcon(this.icons, icon.file, { size: 16 });
    }
    if (icon.ui) {
      return Icon(icon.ui, 14).text_color(t.dim);
    }
    return div().text_color(t[icon.color] ?? t.muted).font_medium().child(icon.glyph);
  },

  drawRow(/** @type {any} */ t, /** @type {any} */ row, /** @type {any} */ index, /** @type {any} */ cur, /** @type {any} */ mac, /** @type {string} */ query) {
    const runsEl = (/** @type {any} */ runs, /** @type {any} */ base, /** @type {any} */ size) => h_flex().flex_none().min_w(0).overflow_hidden().whitespace_nowrap().text_size(size)
      .children(runs.filter((/** @type {any} */ part) => part.text).map((/** @type {any} */ part) => div().flex_none().whitespace_nowrap().text_color(part.hit ? t.accent : base).when(part.hit, (el) => el.font_semibold()).child(part.text)));
    const selected = index === cur && row.kind !== "note";
    const showActions = (selected || this.hovered === row.key) && (row.kind === "file" || row.kind === "line");
    const action = (/** @type {any} */ id, /** @type {any} */ icon, /** @type {any} */ tip, /** @type {any} */ handler) => div().id(`qa-${id}-${index}`).size(18).flex_none().flex().items_center().justify_center().rounded(3)
      .text_color(t.foreground).hover((s) => s.bg(/** @type {`#${string}`} */ (tint(t.foreground, "22")))).tooltip(tip)
      .on_click((_e, cx) => { cx.stop_propagation(); handler(cx); }).child(Icon(icon, 13));
    return h_flex().id(`qo-${row.key}`).h(QO_ROW).w_full().px(5)
      .child(h_flex().id(`qi-${row.key}`).size_full().pl(6).pr(4).gap(6).items_center().rounded(4)
        .when(Boolean(row.group) && index > 0, (el) => el.border_t(1).border_color(t.border))
        .when(selected, (el) => el.bg(t.selected))
        .when(!selected && row.kind !== "note", (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)))
        .when(Boolean(row.tip), (el) => el.tooltip(row.tip))
        .on_hover((hovering, cx) => this.hoverRow(row.key, hovering, cx))
        .on_click((e, cx) => this.choose(index, row, query, cx, Boolean(e?.modifiers?.platform || e?.modifiers?.control)))
        .when(Boolean(row.icon), (el) => el.child(div().w(16).flex_none().flex().items_center().justify_center().child(this.iconEl(t, row.icon))))
        .child(runsEl(row.label, row.kind === "note" ? t.muted : t.foreground, 13))
        .child(h_flex().flex_1().min_w(0).overflow_hidden().child(runsEl(row.desc, t.dim, 12)))
        .when(Boolean(row.right), (el) => el.child(div().flex_none().text_size(12).text_color(t.dim).child(row.right)))
        .when(Boolean(row.keys), (el) => el.child(div().flex_none().px(5).h(18).flex().items_center().rounded(3).border_1().border_color(t.border).bg(t.raised).text_size(11).text_color(t.muted).child(keyLabel(row.keys, mac))))
        .when(Boolean(row.group), (el) => el.child(div().flex_none().text_size(12).text_color(t.dim).child(row.group)))
        .when(showActions, (el) => el
          .child(action("side", "split", "Open to the Side (⌘Enter)", (/** @type {any} */ cx) => this.choose(index, row, query, cx, true)))
          .when(Boolean(row.recent), (inner) => inner.child(action("forget", "x", "Remove from Recently Opened", (/** @type {any} */ cx) => this.forget(row.file, cx))))));
  },

  hoverRow(/** @type {any} */ key, /** @type {any} */ hovering, /** @type {any} */ cx) {
    let next = this.hovered;
    if (hovering) {
      next = key;
    } else if (this.hovered === key) {
      next = null;
    }
    if (next === this.hovered) {
      return;
    }
    this.hovered = next;
    cx.notify();
  },

  onQuickKey(/** @type {any} */ event, /** @type {any} */ cur, /** @type {any} */ count, /** @type {any} */ cx) {
    /** @type {Record<string, () => any>} */
    const targets = {
      down: () => cur + 1,
      up: () => cur - 1,
      pagedown: () => Math.min(count - 1, cur + QO_ROWS - 1),
      pageup: () => Math.max(0, cur - QO_ROWS + 1),
    };
    if (targets[event.key]) {
      cx.stop_propagation();
      this.move(targets[event.key](), count, cx);
      return;
    }
    if (event.key === "escape") {
      cx.stop_propagation();
      this.close();
    }
  },

  renderQuick() {
    const t = /** @type {any} */ (theme());
    const rows = this.rowsCache;
    const query = this.rowsQuery;
    this.renderedRows = rows;
    this.renderedQuery = query;
    const cur = Math.min(this.cursor, Math.max(0, rows.length - 1));
    const mac = window()?.platform === "macos";
    const shown = Math.max(1, Math.min(rows.length, QO_ROWS));
    const listHeight = shown * QO_ROW;
    const top = Math.max(0, Math.min(this.top, Math.max(0, rows.length - QO_ROWS)));
    return v_flex().id("herdr-vscode-quick").w_full().bg(t.popover ?? t.surface).text_color(t.foreground)
      .track_focus(this.focusHandle)
      .on_key_down((event, cx) => this.onQuickKey(event, cur, rows.length, cx))
      .child(div().flex_none().p(6)
        .child(h_flex().h(26).px(6).items_center().rounded(4).border_1().border_color(t.accent).bg(t.canvas ?? t.background)
          .child(Input.new(this.query).flex_1().h(24).text_size(13))))
      .child(v_flex().id("qo-rows").flex_none().w_full().h(listHeight).mb(6).relative().overflow_hidden()
        .on_scroll_wheel((event, cx) => this.scrollBy(event, cx))
        .children(rows.slice(top, top + QO_ROWS).map((/** @type {any} */ row, /** @type {any} */ offset) => this.drawRow(t, row, top + offset, cur, mac, query)))
        .when(rows.length > QO_ROWS, (el) => el.child(div().absolute().right(1).w(6).rounded(3).bg(/** @type {`#${string}`} */ (tint(t.foreground, "30")))
          .top(Math.round((top / rows.length) * listHeight)).h(Math.max(MIN_THUMB_HEIGHT, Math.round((QO_ROWS / rows.length) * listHeight))))));
  },
};
