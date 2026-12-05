import { View, div } from "gpui-kit";
import { v_flex, h_flex, Input, InputState, v_virtual_list, Scrollbar } from "gpui-base";
import { theme, nextCommand, checking, readTextFile, writeTextFile, shared, setShared, spaces, panes, appHome, props } from "herdr";
import { workspace, rootExec, rootGit, rootOn, ctx, baseName } from "./ws.js";
import { grepArgs, parseGrep, matchSnippet, isMultiline, rgArgs, parseRgJson, openEditorPaths, filePathspecs, dismissSearchResult, searchEditorText, searchExcludeMap, searchPathFilter } from "./search-core.js";
import { CHECK_SIBLINGS_SCRIPT } from "./tree-core.js";
import { describeTab } from "./kinds.js";
import { buildPattern, findMatches, replaceAll, replaceOne } from "./find-core.js";
import { lexCached, sliceRuns, languageOf, syntaxColors } from "./syntax-core.js";
import { linksIn, watchLinks, linkedRunChildren } from "./links.js";
import { createFileEditor, showInViewer } from "./tabs.js";
import { TEXT, Icon, IconButton, FileIcon, RootIcon, tint, viewRoot } from "./ui.js";
import { toast } from "./log.js";
import { loadIcons } from "./icons.js";
import { getSetting, setSetting, whenSettings } from "./settings.js";
import { normalizeSearchHistory, rememberSearch, stepSearchHistory } from "./search-history-core.js";
import ContextMenu from "./context-menu.js";

/** @typedef {{caseSensitive: boolean, word: boolean, regex: boolean, ignoreFiles: boolean}} SearchOptions */
/** @typedef {{path: string, name: string, on?: string | null}} SearchRoot */
/** @typedef {{line: number, col: number, text: string, len?: number}} SearchMatch */
/** @typedef {{rel: string, matches: SearchMatch[]}} SearchFile */
/** @typedef {{root: SearchRoot, files: SearchFile[], total: number, truncated: boolean}} SearchGroup */
/** @typedef {{groups: SearchGroup[], total: number, files: number, truncated: boolean, q: string, opts: SearchOptions}} SearchResult */
/** @typedef {{kind: "root"|"file"|"match", key: string, g?: SearchGroup, f?: SearchFile, m?: SearchMatch, indent?: number}} SearchRow */

export default class HerdrVscodeSearch extends View {
  /** @type {{key: string, at: number} | null} */
  lastMatchClick = null;

  static DOUBLE_CLICK_MS = 500;
  static ROW_HEIGHT = 22;
  static MAX_MATCHES = 5000;
  // Caps each repo so one big repo can't fill the list.
  static MAX_MATCHES_PER_REPO = 1000;
  static DEBOUNCE_MS = 300;
  static SETTINGS_REFRESH_MS = 300;
  static GREP_TIMEOUT_MS = 20000;
  static GIT_USAGE_ERROR = 128;
  static INDENT_PX = 14;
  static ROW_PAD_PX = 8;
  static MATCH_EXTRA_PAD_PX = 18;
  static SNIPPET_CONTEXT = 12;
  static HIT_ALPHA = "40";
  static OPTION_ALPHA = "33";
  static OLD_OPTS_KEY = "opts";
  static HISTORY_KEY = "herdr-vscode.search.history";
  static SCOPE_KEY = "herdr-vscode.search.scope";
  static EDITOR_SCOPE_KEY = "herdr-vscode.search.editorScope";
  static EDITOR_RESULT_KEY = "herdr-vscode.search.editorResult";
  static MAX_HISTORY = 30;

  /** @param {string} text @returns {string} */
  static escapeRegex(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  /** @param {number} count @param {string} word @returns {string} */
  static plural(count, word) {
    return `${word}${count === 1 ? "" : "s"}`;
  }

  /** @param {{total: number, truncated: boolean, files: number}} result @returns {string} */
  static summary(result) {
    if (!result.total) {
      return "No results found.";
    }
    const more = result.truncated ? "+" : "";
    const cap = result.truncated ? " (up to 1,000 per repo: narrow the search)" : "";
    return `${result.total}${more} ${HerdrVscodeSearch.plural(result.total, "result")} in ${result.files} ${HerdrVscodeSearch.plural(result.files, "file")}${cap}`;
  }

  /** @param {string} rel @returns {string} */
  static dirOf(rel) {
    return rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";
  }

  /** @param {unknown} _props @param {any} cx @returns {void} */
  /** @param {unknown} _props @param {any} cx @returns {void} */
  /** @param {unknown} _props @param {any} cx @returns {void} */
  /** @param {unknown} _props @param {any} cx @returns {void} */
  init(given, cx) {
    const options = props() ?? given ?? {};
    if (options.menu) {
      this.menu = new ContextMenu(options.menu, HerdrVscodeSearch.fireMenu, cx);
      return;
    }
    /** @type {any} */
    this.icons = {};
    loadIcons(this, cx);
    /** @type {SearchOptions} */
    this.opts = { caseSensitive: false, word: false, regex: false, ignoreFiles: true };
    try {
      // Before settings.json the options lived in localStorage: still the defaults.
      Object.assign(this.opts, JSON.parse(localStorage.getItem(HerdrVscodeSearch.OLD_OPTS_KEY) ?? "{}"));
    } catch {}
    const fromSettings = () => {
      for (const key of /** @type {Array<keyof SearchOptions>} */ (Object.keys(this.opts))) {
        this.opts[key] = getSetting("search", key, this.opts[key]) === true;
      }
    };
    fromSettings();
    whenSettings(cx, fromSettings);
    this.collapsed = new Set();
    this.showInclude = false;
    this.showReplace = false;
    this.history = normalizeSearchHistory(shared(HerdrVscodeSearch.HISTORY_KEY));
    this.historyIndex = -1;
    this.active = null;
    this.confirmAll = false;
    /** @type {number} */
    this.scopeSeen = 0;
    this.viewMode = shared(HerdrVscodeSearch.EDITOR_SCOPE_KEY) === "list" ? "list" : "tree";
    this.openEditorsOnly = shared(HerdrVscodeSearch.EDITOR_SCOPE_KEY) === true;
    this.query = InputState.new({ placeholder: "Search" });
    this.replacement = InputState.new({ placeholder: "Replace" });
    this.include = InputState.new({ placeholder: "files to include, e.g. *.ts, src/" });
    this.exclude = InputState.new({ placeholder: "files to exclude, e.g. **/*.test.ts, dist" });
    this.query.on("change", (_e, cx) => this.schedule(cx));
    this.query.on("submit", (_e, cx) => this.runSearch(cx));
    this.include.on("change", (_e, cx) => this.schedule(cx));
    this.exclude.on("change", (_e, cx) => this.schedule(cx));
    this.replacement.on("change", (_e, cx) => {
      this.confirmAll = false;
      cx.notify();
    });
    this.replacement.on("submit", (_e, cx) => this.replaceAllAsk(cx));
    this.result = null;
    this.gen = 0;
    if (checking()) {
      return;
    }
    cx.timer.every(HerdrVscodeSearch.SETTINGS_REFRESH_MS, (/** @type {any} */ timerCx) => {
      if (this.query.value().trim() && this.exclusionSignature !== this.searchSignature(this.roots())) {
        this.runSearch(timerCx);
      }
    });
    if (getSetting("features", "search", true) !== false) {
      watchLinks(cx);
    }
    cx.spawn(async (/** @type {any} */ cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "replace") {
          this.showReplace = true;
        } else if (command === "nextResult" || command === "prevResult") {
          this.stepResult(command === "nextResult" ? 1 : -1, cx);
        } else if (command === "focus") {
          const scope = /** @type {{root?: string, rel?: string, at?: number}|null} */ (shared(HerdrVscodeSearch.SCOPE_KEY));
          if (scope?.at && scope.at !== this.scopeSeen) {
            this.scopeSeen = scope.at;
            this.include.set_value(scope.rel ? `${scope.rel}/**` : "");
            this.rootScope = scope.root ?? null;
            this.runSearch(cx);
          }
          this.query.focus();
        }
        cx.notify();
      }
    });
  }

  /** @param {keyof SearchOptions} key @param {any} cx @returns {void} */
  toggle(key, cx) {
    this.opts[key] = !this.opts[key];
    setSetting("search", key, this.opts[key]);
    this.runSearch(cx);
  }

  /** @param {any} cx @returns {void} */
  /** @param {any} cx @returns {void} */
  schedule(cx) {
    const gen = ++this.gen;
    cx.timer.after(HerdrVscodeSearch.DEBOUNCE_MS, (/** @type {any} */ cx) => {
      if (gen === this.gen) {
        this.runSearch(cx);
      }
    });
  }

  /** @returns {SearchRoot[]} */
  roots() {
    /** @type {{ roots?: SearchRoot[] } | null} */
    const workspaceState = workspace();
    const roots = workspaceState?.roots ?? [];
    if (this.rootScope) {
      const scoped = roots.find((root) => root.path === this.rootScope);
      if (scoped) {
        return [scoped];
      }
    }
    if (roots.length) {
      return roots;
    }
    const context = ctx();
    return context.cwd ? [{ name: baseName(context.cwd), path: context.cwd, on: context.on ?? null }] : [];
  }

  /** @param {SearchRoot} root */
  exclusionMap(root) {
    const context = { path: root.path, on: rootOn(root) };
    return searchExcludeMap(getSetting("files", "exclude", {}, context), getSetting("search", "exclude", {}, context), this.opts.ignoreFiles);
  }

  /** @param {SearchRoot[]} roots */
  searchSignature(roots) {
    return JSON.stringify(roots.map((root) => [root.path, rootOn(root), this.exclusionMap(root)]));
  }

  /** @returns {void} */
  clearResult() {
    /** @type {SearchResult | null} */
    this.result = null;
    /** @type {SearchRow[]} */
    this.rowsCache = [];
  }

  // Returns false (and records the error) when the query is an invalid regex.
  /** @param {string} query @returns {boolean} */
  /** @param {string} query @returns {boolean} */
  validateRegex(query) {
    this.badRegex = null;
    if (!this.opts.regex) {
      return true;
    }
    try {
      new RegExp(query);
      return true;
    } catch (error) {
      this.badRegex = String(/** @type {{message?: unknown}} */ (error).message ?? error);
      return false;
    }
  }

  /** @param {any} cx @returns {void} */
  runSearch(cx) {
    const query = this.query.value();
    const roots = this.roots();
    this.exclusionSignature = this.searchSignature(roots);
    if (query.trim()) {
      this.history = rememberSearch(this.history, query, HerdrVscodeSearch.MAX_HISTORY);
      this.historyIndex = -1;
      setShared(HerdrVscodeSearch.HISTORY_KEY, this.history);
    }
    const gen = ++this.gen;
    if (!query.trim()) {
      this.clearResult();
      this.searching = false;
      cx.notify();
      return;
    }
    if (!this.validateRegex(query)) {
      this.clearResult();
      cx.notify();
      return;
    }
    this.searching = true;
    cx.notify();
    const include = this.include.value();
    const exclude = this.exclude.value();
    const editorPaths = this.openEditorsOnly ? this.openEditorScopes(roots) : null;
    cx.spawn(async (/** @type {any} */ cx) => {
      const groups = await Promise.all(roots.map((root) => this.searchRoot(root, query, include, exclude, editorPaths?.find((entry) => entry.root.path === root.path)?.paths ?? null)));
      if (gen !== this.gen) {
        return;
      }
      this.showGroups(groups, query);
      cx.notify();
    });
  }

  /** @param {SearchRoot[]} roots */
  openEditorScopes(roots) {
    const space = spaces().find((candidate) => candidate.active);
    if (!space) {
      return roots.map((root) => ({ root, paths: /** @type {string[]} */ ([]) }));
    }
    const tabMap = new Map((space.tabs ?? []).map((tab) => [tab.id, tab]));
    const editors = panes().flatMap((pane) => {
      const tab = pane.tab ? tabMap.get(pane.tab) : null;
      if (!tab || tab.settled) {
        return [];
      }
      const value = describeTab(tab, space.id)?.value;
      return value?.root && value.rel ? [{ root: value.root, rel: value.rel }] : [];
    });
    return openEditorPaths(roots, editors);
  }

  /** @param {SearchRoot} root @param {string} query @param {string} include @param {string} exclude @param {string[] | null} paths @returns {Promise<SearchGroup>} */
  async searchRoot(root, query, include, exclude, paths = null) {
    if (paths && paths.length === 0) {
      return { root, files: [], total: 0, truncated: false };
    }
    const timeout = HerdrVscodeSearch.GREP_TIMEOUT_MS;
    const excludeMap = this.exclusionMap(root);
    const options = { ...this.opts, include, exclude, excludeMap };
    const maxMatches = HerdrVscodeSearch.MAX_MATCHES_PER_REPO;
    const grep = (/** @type {string[]} */ args) => rootGit(root, args, { timeout }).catch(/** @returns {null} */ () => null);
    const check = (/** @type {string[]} */ batch) => rootExec(root, "sh", ["-c", CHECK_SIBLINGS_SCRIPT, "herdr-vscode-siblings", ...batch], { timeout }).then((result) => result.code === 0 ? result.stdout : "", () => "");
    const pathspecs = paths ? filePathspecs(paths) : [];
    if (isMultiline(query, this.opts.regex)) {
      const rg = await rootExec(root, "rg", rgArgs(query, { ...options, paths: paths ?? [], filterInclude: true }), { timeout }).catch(/** @returns {null} */ () => null);
      if (rg && (rg.code === 0 || rg.code === 1)) {
        const stdout = rg.code === 0 ? rg.stdout : "";
        const accept = await searchPathFilter(stdout, true, excludeMap, check, include, exclude);
        return { root, ...parseRgJson(stdout, { maxMatches, accept }) };
      }
    }
    const gitOptions = { ...options, include: paths ? "" : include, relative: true };
    let result = await grep([...grepArgs(query, gitOptions), ...pathspecs]);
    // A git without PCRE gets the same search with POSIX extended regexes.
    if (result?.code === HerdrVscodeSearch.GIT_USAGE_ERROR && /perl|pcre/i.test(result.stderr ?? "")) {
      result = await grep([...grepArgs(query, { ...gitOptions, perl: false }), ...pathspecs]);
    }
    const stdout = result?.code === 0 ? result.stdout : "";
    const accept = await searchPathFilter(stdout, false, excludeMap, check, paths ? include : "");
    return { root, ...parseGrep(stdout, { maxMatches, accept }) };
  }

  /** @param {SearchGroup[]} groups @param {string} query @returns {void} */
  showGroups(groups, query) {
    let total = 0;
    let truncated = false;
    const shown = [];
    for (const group of groups.filter((candidate) => candidate.files.length)) {
      if (total >= HerdrVscodeSearch.MAX_MATCHES) {
        truncated = true;
        break;
      }
      total += group.total;
      truncated ||= group.truncated;
      shown.push(group);
    }
    const files = shown.reduce((count, group) => count + group.files.length, 0);
    this.result = { groups: shown, total, files, truncated, q: query, opts: { ...this.opts } };
    this.collapsed.clear();
    this.active = null;
    this.confirmAll = false;
    this.rowsCache = this.rows();
    this.resultGen = (this.resultGen ?? 0) + 1;
    this.searching = false;
  }

  // The flat row list the virtual list draws: repo headers, files and matches.
  /** @returns {SearchRow[]} */
  rows() {
    /** @type {SearchResult | null} */
    const result = this.result;
    if (!result) {
      return [];
    }
    /** @type {{ roots?: SearchRoot[] } | null} */
    const workspaceState = workspace();
    const multi = result.groups.length > 1 || (workspaceState?.roots ?? []).length > 1;
    /** @type {SearchRow[]} */
    const rows = [];
    for (const group of result.groups) {
      const groupKey = `g:${group.root.path}`;
      if (multi) {
        rows.push(/** @type {SearchRow} */ ({ kind: "root", key: groupKey, g: group }));
      }
      if (multi && this.collapsed.has(groupKey)) {
        continue;
      }
      rows.push(...this.fileRows(group, multi ? 1 : 0));
    }
    return rows;
  }

  /** @param {SearchGroup} group @param {number} indent @returns {SearchRow[]} */
  fileRows(group, indent) {
    /** @type {SearchRow[]} */
    const rows = [];
    for (const file of group.files) {
      if (this.viewMode === "list") {
        rows.push(...file.matches.map((match) => (/** @type {SearchRow} */ ({ kind: "match", key: `f:${group.root.path}:${file.rel}:${match.line}:${match.col}`, g: group, f: file, m: match, indent }))));
        continue;
      }
      const fileKey = `f:${group.root.path}:${file.rel}`;
      rows.push(/** @type {SearchRow} */ ({ kind: "file", key: fileKey, g: group, f: file, indent }));
      if (this.collapsed.has(fileKey)) {
        continue;
      }
      rows.push(...file.matches.map((match) => (/** @type {SearchRow} */ ({ kind: "match", key: `${fileKey}:${match.line}:${match.col}`, g: group, f: file, m: match, indent: indent + 1 }))));
    }
    return rows;
  }

  /** @param {string} text @param {number} col @param {number} [len] the length rg reported (multiline) @returns {number} */
  matchLength(text, col, len = 0) {
    if (len) {
      return len;
    }
    /** @type {SearchResult} */
    const result = this.result;
    try {
      const pattern = new RegExp(result.opts.regex ? result.q : HerdrVscodeSearch.escapeRegex(result.q), result.opts.caseSensitive ? "" : "i");
      const match = pattern.exec(text.slice(col - 1));
      return match && match.index === 0 ? Math.max(1, match[0].length) : result.q.length;
    } catch {
      return result.q.length;
    }
  }

  // The virtual list reports the clicked row's key, because rows can't carry handlers.
  /** @param {string} key @param {any} cx @returns {void} */
  clickRow(key, cx) {
    const row = this.rowsCache?.find((candidate) => candidate.key === key);
    if (!row) {
      return;
    }
    this.active = key;
    this.confirmAll = false;
    const now = Date.now();
    const last = this.lastMatchClick;
    const keep = Boolean(last && last.key === key && now - last.at <= HerdrVscodeSearch.DOUBLE_CLICK_MS);
    this.lastMatchClick = row.kind === "match" && !keep ? { key, at: now } : null;
    if (row.kind === "match") {
      cx.notify();
      HerdrVscodeSearch.openResult(row, false, keep);
      return;
    }
    if (this.collapsed.has(key)) {
      this.collapsed.delete(key);
    } else {
      this.collapsed.add(key);
    }
    this.rowsCache = this.rows();
    cx.notify();
  }

  /** @param {SearchRow} row @param {boolean} [side] @param {boolean} [keep] */
  static openResult(row, side = false, keep = false) {
    if (row.kind !== "match") {
      return;
    }
    const value = { root: row.g.root.path, on: rootOn(row.g.root), rel: row.f.rel, line: row.m.line, col: row.m.col };
    if (!side) {
      void showInViewer("herdr-vscode-files", value, baseName(row.f.rel), { keep });
      return;
    }
    const space = spaces().find((candidate) => candidate.active);
    void createFileEditor("pane.split", { direction: "right" }, { space: space?.id, fixed: true, file: value });
  }

  /** @param {{type: "side", row: SearchRow}} action @returns {void} */
  static fireMenu(action) {
    HerdrVscodeSearch.openResult(action.row, true);
  }

  /** @param {any} t @param {number} count @returns {any} */
  countBadge(t, count) {
    return div().px(5).rounded(8).bg(t.raised).text_size(TEXT.caption).text_color(t.muted).child(String(count));
  }

  /** @param {any} t @param {string} key @returns {any} */
  chevron(t, key) {
    return Icon(this.collapsed.has(key) ? "chevron-right" : "chevron-down", 13).text_color(t.muted);
  }

  /** @param {any} t @param {SearchRow} row @returns {any} */
  drawRootRow(t, row) {
    const count = row.g.files.reduce((sum, file) => sum + file.matches.length, 0);
    return h_flex().id(row.key).h(HerdrVscodeSearch.ROW_HEIGHT).w_full().px(6).gap(5).items_center().cursor_pointer().hover((style) => style.bg(t.hover))
      .child(this.chevron(t, row.key))
      .child(RootIcon(!this.collapsed.has(row.key), 14))
      .child(div().flex_1().min_w(0).truncate().font_medium().child(row.g.root.name))
      .child(this.countBadge(t, count));
  }

  /** @param {any} t @param {SearchRow} row @param {number} pad @returns {any} */
  drawFileRow(t, row, pad) {
    return h_flex().id(row.key).h(HerdrVscodeSearch.ROW_HEIGHT).w_full().pl(pad).pr(6).gap(5).items_center().cursor_pointer().hover((style) => style.bg(t.hover))
      .child(this.chevron(t, row.key))
      .child(FileIcon(this.icons, row.f.rel, { size: 14 }))
      .child(div().flex_none().max_w(170).truncate().child(baseName(row.f.rel)))
      .child(div().flex_1().min_w(0).truncate().text_size(TEXT.caption).text_color(t.dim).child(HerdrVscodeSearch.dirOf(row.f.rel)))
      .child(this.countBadge(t, row.f.matches.length));
  }

  /** @param {any} t @param {SearchRow} row @param {number} pad @returns {any} */
  drawMatchRow(t, row, pad) {
    const match = row.m;
    const snippet = matchSnippet(match.text, match.col, this.matchLength(match.text, match.col, match.len), { before: HerdrVscodeSearch.SNIPPET_CONTEXT });
    const part = () => div().flex_none().whitespace_nowrap();
    const runs = lexCached(match.text, languageOf(row.f.rel));
    const syntax = syntaxColors(t);
    const abs = `${row.g.root.path}/${row.f.rel}`;
    const links = linksIn(match.text, { fileDir: abs.slice(0, abs.lastIndexOf("/")), root: row.g.root.path });
    const colored = (/** @type {number} */ from, /** @type {number} */ to) => linkedRunChildren(sliceRuns(runs, from, to),
      links.map((link) => ({ ...link, start: link.start - from, end: link.end - from })), /** @type {any} */ ({
        idPrefix: `${row.key}-${from}`, colorOf: (/** @type {any} */ run) => (run.kind ? /** @type {`#${string}`} */ (syntax[/** @type {keyof typeof syntax} */ (run.kind)]) : /** @type {`#${string}`} */ (t.foreground)), linkColor: /** @type {`#${string}`} */ (t.accent),
      }));
    return h_flex().id(row.key).h(HerdrVscodeSearch.ROW_HEIGHT).w_full().pl(pad + HerdrVscodeSearch.MATCH_EXTRA_PAD_PX).pr(6).items_center().cursor_pointer().hover((style) => style.bg(t.hover))
      .child(h_flex().flex_1().min_w(0).overflow_hidden().whitespace_nowrap().text_size(TEXT.small)
        .when(snippet.ellipsis, (el) => el.child(part().text_color(t.dim).child("…")))
        .children(colored(snippet.headFrom, snippet.start))
        .child(part().rounded(2).when(this.showReplace, (el) => el.line_through()).bg(/** @type {`#${string}`} */ (tint(/** @type {`#${string}`} */ (this.showReplace ? t.ansi1 : t.ansi3), HerdrVscodeSearch.HIT_ALPHA))).text_color(/** @type {`#${string}`} */ (t.foreground)).child(snippet.hit))
        .when(this.showReplace, (el) => el.child(part().rounded(2).bg(/** @type {`#${string}`} */ (tint(/** @type {`#${string}`} */ (t.ansi2), HerdrVscodeSearch.HIT_ALPHA))).text_color(/** @type {`#${string}`} */ (t.foreground)).child(this.replacement.value())))
        .children(colored(snippet.end, snippet.tailEnd)))
      .child(div().flex_none().pl(6).text_size(TEXT.caption).text_color(t.dim).child(String(match.line)));
  }

  /** @param {any} t @param {SearchRow} row @returns {any} */
  drawRow(t, row) {
    const pad = HerdrVscodeSearch.ROW_PAD_PX + (row.indent ?? 0) * HerdrVscodeSearch.INDENT_PX;
    const drawn = row.kind === "root" ? this.drawRootRow(t, row) : row.kind === "file" ? this.drawFileRow(t, row, pad) : this.drawMatchRow(t, row, pad);
    return drawn.when(this.active === row.key, (/** @type {any} */ el) => el.bg(t.selected ?? t.hover));
  }

  // ---- Replace -------------------------------------------------------------------------------

  replacePattern() {
    const result = this.result;
    return result ? buildPattern(result.q, result.opts).pattern : null;
  }

  /** @param {SearchGroup} group @param {SearchFile} file @returns {Promise<number>} */
  async replaceInFile(group, file) {
    const abs = `${group.root.path}/${file.rel}`;
    const text = await readTextFile(abs);
    const pattern = this.replacePattern();
    if (text === null || text === undefined || !pattern) {
      return 0;
    }
    const done = replaceAll(text, pattern, this.replacement.value(), this.result.opts.regex);
    if (done.count) {
      await writeTextFile(abs, done.text, text);
    }
    return done.count;
  }

  /** @param {SearchGroup} group @param {SearchFile} file @param {SearchMatch} match @returns {Promise<number>} */
  async replaceInMatch(group, file, match) {
    const abs = `${group.root.path}/${file.rel}`;
    const text = await readTextFile(abs);
    const pattern = this.replacePattern();
    if (text === null || text === undefined || !pattern) {
      return 0;
    }
    const lines = text.split("\n");
    const lineText = lines[match.line - 1] ?? "";
    const hit = findMatches(lineText, pattern).find((candidate) => candidate.start === match.col - 1);
    if (!hit) {
      return 0;
    }
    const offset = lines.slice(0, match.line - 1).reduce((sum, line) => sum + line.length + 1, 0);
    const next = replaceOne(text, pattern, offset + hit.start, offset + hit.end, this.replacement.value(), this.result.opts.regex);
    await writeTextFile(abs, next, text);
    return 1;
  }

  // Runs the replacement, then searches again so the list shows what is left.
  /** @param {any} cx @param {() => Promise<{count: number, files?: number}>} job @returns {void} */
  runReplace(cx, job) {
    if (this.replacing) {
      return;
    }
    this.replacing = true;
    this.confirmAll = false;
    cx.notify();
    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        const done = await job();
        toast("herdr-vscode-search", /** @type {any} */ ({ title: `Replaced ${done.count} ${HerdrVscodeSearch.plural(done.count, "occurrence")}${done.files ? ` in ${done.files} ${HerdrVscodeSearch.plural(done.files, "file")}` : ""}`, level: done.count ? "success" : "info", timeout: 2500 }));
      } catch (error) {
        toast("herdr-vscode-search", /** @type {any} */ ({ title: "Replace failed", body: String(/** @type {{message?: unknown}} */ (error)?.message ?? error), level: "error", timeout: 6000 }));
      } finally {
        this.replacing = false;
      }
      this.runSearch(cx);
    });
  }

  activeRow() {
    return this.active ? this.rowsCache?.find((row) => row.key === this.active) ?? null : null;
  }

  /** @param {any} cx @param {boolean} wholeFile @returns {void} */
  replaceActive(cx, wholeFile) {
    const row = this.activeRow();
    if (!row || row.kind === "root") {
      return;
    }
    if (row.kind === "match" && !wholeFile) {
      this.runReplace(cx, async () => ({ count: await this.replaceInMatch(row.g, row.f, row.m), files: 0 }));
      return;
    }
    this.runReplace(cx, async () => ({ count: await this.replaceInFile(row.g, row.f), files: 1 }));
  }

  // The first click asks, the second replaces everything listed.
  /** @param {any} cx @returns {void} */
  replaceAllAsk(cx) {
    const result = this.result;
    if (!result || !result.total) {
      return;
    }
    if (result.truncated) {
      toast("herdr-vscode-search", /** @type {any} */ ({ title: "Too many results", body: "Narrow the search first, so Replace All covers every match.", level: "warning", timeout: 4000 }));
      return;
    }
    if (!this.confirmAll) {
      this.confirmAll = true;
      cx.notify();
      return;
    }
    this.runReplace(cx, async () => {
      let count = 0;
      let files = 0;
      for (const group of result.groups) {
        for (const file of group.files) {
          const done = await this.replaceInFile(group, file);
          count += done;
          files += done ? 1 : 0;
        }
      }
      return { count, files };
    });
  }

  /** @param {any} cx @returns {void} */
  collapseAll(cx) {
    const keys = (this.rowsCache ?? []).filter((row) => row.kind !== "match").map((row) => row.key);
    const everythingCollapsed = keys.length > 0 && keys.every((key) => this.collapsed.has(key));
    if (everythingCollapsed) {
      this.collapsed.clear();
    } else {
      const files = (this.result?.groups ?? []).flatMap((group) => group.files.map((file) => `f:${group.root.path}:${file.rel}`));
      files.forEach((key) => this.collapsed.add(key));
    }
    this.rowsCache = this.rows();
    this.resultGen = (this.resultGen ?? 0) + 1;
    cx.notify();
  }

  /** Next (step 1) or previous (step -1) match row in the visible results; opens it in the viewer like a click. Wraps around. @param {number} step @param {any} cx @returns {void} */
  stepResult(step, cx) {
    const matches = (this.rowsCache ?? []).filter((row) => row.kind === "match");
    if (!matches.length) {
      return;
    }
    const index = matches.findIndex((row) => row.key === this.active);
    const next = index === -1 ? matches[step > 0 ? 0 : matches.length - 1] : matches[(index + step + matches.length) % matches.length];
    this.active = next.key;
    this.confirmAll = false;
    cx.notify();
    HerdrVscodeSearch.openResult(next, false, false);
  }

  /** @param {any} cx @returns {void} */
  clearAll(cx) {
    this.query.set_value("");
    this.replacement.set_value("");
    this.include.set_value("");
    this.exclude.set_value("");
    this.clearResult();
    this.active = null;
    this.searching = false;
    cx.notify();
  }

  /** @param {any} t @param {string} id @param {string} label @param {string} tip @param {(cx: any) => void} onClick @param {boolean} [primary] @returns {any} */
  textButton(t, id, label, tip, onClick, primary = false) {
    return div().id(id).px(7).h(22).flex_none().flex().items_center().rounded(4).cursor_pointer().text_size(TEXT.caption).tooltip(tip)
      .when(primary, (el) => el.bg(t.solid ?? t.accent).text_color(t.solid_foreground ?? t.accent_foreground))
      .when(!primary, (el) => el.text_color(t.muted).hover((style) => style.bg(t.hover)))
      .on_click((_e, cx) => onClick(cx)).child(label);
  }

  /** @param {any} t @returns {any} */
  replaceBar(t) {
    const result = this.result;
    const row = this.activeRow();
    const all = this.confirmAll ? `Replace ${result?.total ?? 0} in ${result?.files ?? 0} ${HerdrVscodeSearch.plural(result?.files ?? 0, "file")}?` : "Replace All";
    return h_flex().gap(4).items_center().flex_wrap()
      .when(Boolean(row && row.kind === "match"), (el) => el.child(this.textButton(t, "s-rep-match", "Replace", "Replace this match", (cx) => this.replaceActive(cx, false))))
      .when(Boolean(row && row.kind !== "root"), (el) => el.child(this.textButton(t, "s-rep-file", "Replace in File", "Replace every match in the selected file", (cx) => this.replaceActive(cx, true))))
      .child(this.textButton(t, "s-rep-all", all, "Replace all matches in every listed file (Enter in the Replace box)", (cx) => this.replaceAllAsk(cx), this.confirmAll));
  }

  /** @param {any} cx */
  dismissActive(cx) {
    const row = this.activeRow();
    if (!row || row.kind === "root") {
      return;
    }
    this.result = dismissSearchResult(this.result, row.g.root.path, row.f.rel, row.kind === "match" ? row.m.line : null, row.kind === "match" ? row.m.col : null);
    this.active = null;
    this.rowsCache = this.rows();
    this.resultGen = (this.resultGen ?? 0) + 1;
    cx.notify();
  }

  /** @returns {any} */
  searchTools() {
    return h_flex().gap(0).items_center().flex_none()
      .when(Boolean(this.activeRow() && this.activeRow()?.kind !== "root"), (el) => el.child(IconButton({ id: "s-dismiss", icon: "close", label: "Dismiss Selected Result", size: 20, onClick: (cx) => this.dismissActive(cx) })))
      .child(IconButton({ id: "s-open-editors", icon: "layers", label: this.openEditorsOnly ? "Search Entire Workspace" : "Search Only Open Editors", size: 20, onClick: (cx) => {
        this.openEditorsOnly = !this.openEditorsOnly;
        setShared(HerdrVscodeSearch.EDITOR_SCOPE_KEY, this.openEditorsOnly);
        this.runSearch(cx);
      } }))
      .child(IconButton({ id: "s-view", icon: this.viewMode === "tree" ? "list" : "list-tree", label: this.viewMode === "tree" ? "View as List" : "View as Tree", size: 20, onClick: (cx) => this.toggleView(cx) }))
      .child(IconButton({ id: "s-editor", icon: "file", label: "Open Results in Editor", size: 20, onClick: (cx) => this.openSearchEditor(cx) }))
      .child(IconButton({ id: "s-refresh", icon: "refresh", label: "Refresh", size: 20, onClick: (cx) => this.runSearch(cx) }))
      .child(IconButton({ id: "s-collapse", icon: "collapse", label: "Collapse / Expand All", size: 20, onClick: (cx) => this.collapseAll(cx) }))
      .child(IconButton({ id: "s-clear", icon: "trash", label: "Clear Search Results", size: 20, onClick: (cx) => this.clearAll(cx) }));
  }

  /** @param {any} cx */
  toggleView(cx) {
    this.viewMode = this.viewMode === "tree" ? "list" : "tree";
    this.rowsCache = this.rows();
    this.resultGen = (this.resultGen ?? 0) + 1;
    cx.notify();
  }

  /** @param {any} cx */
  openSearchEditor(cx) {
    const result = this.result;
    const space = spaces().find((candidate) => candidate.active);
    if (!result || !space) {
      return;
    }
    const root = `${appHome()}/mods/herdr-vscode-search`;
    const rel = `results-${space.id.replace(/[^\w.-]+/g, "_")}.code-search`;
    const abs = `${root}/${rel}`;
    const text = searchEditorText(result);
    const documents = /** @type {Record<string, any>} */ (shared(HerdrVscodeSearch.EDITOR_RESULT_KEY) ?? {});
    setShared(HerdrVscodeSearch.EDITOR_RESULT_KEY, { ...documents, [space.id]: { result, rel, at: Date.now() } });
    cx.spawn(async () => {
      await writeTextFile(abs, text, await readTextFile(abs).catch(() => /** @type {null} */ (null)));
      void showInViewer("herdr-vscode-files", { root, rel, edit: false, virtual: true }, "Search Results");
    });
  }

  /** @returns {string} */
  note() {
    if (this.badRegex) {
      return `Invalid regular expression: ${this.badRegex}`;
    }
    if (this.searching) {
      return "Searching…";
    }
    return this.result ? HerdrVscodeSearch.summary(this.result) : "";
  }

  /** @param {any} t @param {keyof SearchOptions} key @param {string} label @param {string} tip @returns {any} */
  optionToggle(t, key, label, tip) {
    return div().id(`opt-${key}`).h(20).min_w(22).px(3).flex().items_center().justify_center().rounded(4).cursor_pointer()
      .text_size(TEXT.caption).font_medium().tooltip(tip)
      .when(this.opts[key], (el) => el.bg(/** @type {`#${string}`} */ (tint(/** @type {`#${string}`} */ (t.accent), HerdrVscodeSearch.OPTION_ALPHA))).border_1().border_color(/** @type {`#${string}`} */ (t.accent)).text_color(/** @type {`#${string}`} */ (t.foreground)))
      .when(!this.opts[key], (el) => el.text_color(t.muted).hover((style) => style.bg(t.hover)))
      .on_click((_e, cx) => this.toggle(key, cx)).child(label);
  }

  /** @param {any} t @param {any} state @param {number} [height] @returns {any} */
  field(t, state, height = 24) {
    return h_flex().flex_1().min_w(0).h(height).pl(6).pr(3).gap(2).items_center().rounded(5).border_1().border_color(t.border).bg(t.background)
      .child(Input.new(state).flex_1().h(height - 2).text_size(TEXT.small));
  }

  /** @param {any} event @param {any} cx */
  searchHistoryKey(event, cx) {
    if ((event.keystroke !== "up" && event.keystroke !== "down") || !this.history?.length) {
      return;
    }
    cx.stop_propagation();
    const next = stepSearchHistory(this.history, this.historyIndex, event.keystroke);
    this.historyIndex = next.index;
    this.query.set_value(next.query);
    cx.notify();
  }

  /** @param {any} t @returns {any} */
  historyButton(t) {
    return div().id("s-history").size(22).flex_none().flex().items_center().justify_center().rounded(4).cursor_pointer()
      .text_color(this.history?.length ? t.foreground : t.dim).hover((style) => style.bg(t.hover)).tooltip("Previous Searches")
      .on_click((_event, cx) => {
        if (this.history?.length) {
          this.historyIndex = 0;
          this.query.set_value(this.history[0]);
          this.runSearch(cx);
        }
      }).child(Icon("history", 14));
  }

  /** @param {any} t @returns {any} */
  searchBox(t) {
    const note = this.note();
    const caption = (/** @type {string} */ text) => div().text_size(TEXT.caption).text_color(t.dim).child(text);
    return v_flex().flex_none().px(8).pt(4).pb(6).gap(4)
      .child(h_flex().gap(4).items_start()
        .child(div().id("s-replace-mode").w(16).h(26).flex_none().flex().items_center().justify_center().rounded(4).cursor_pointer().hover((style) => style.bg(t.hover))
          .tooltip("Toggle Replace").on_click((_e, cx) => {
            this.showReplace = !this.showReplace;
            this.confirmAll = false;
            cx.notify();
          }).child(Icon(this.showReplace ? "chevron-down" : "chevron-right", 13).text_color(t.muted)))
        .child(v_flex().flex_1().min_w(0).gap(4)
          .child(h_flex().gap(4).items_center()
            .child(h_flex().flex_1().min_w(0).h(26).pl(6).pr(3).gap(2).items_center().rounded(5).border_1().border_color(this.badRegex ? t.ansi1 : t.border).bg(t.background)
              .on_key_down((event, cx) => this.searchHistoryKey(event, cx))
              .child(Input.new(this.query).flex_1().h(24).text_size(TEXT.small))
              .child(this.optionToggle(t, "caseSensitive", "Aa", "Match Case"))
              .child(this.optionToggle(t, "word", "ab", "Match Whole Word"))
              .child(this.optionToggle(t, "regex", ".*", "Use Regular Expression")))
            .child(this.historyButton(t))
            .child(div().id("s-more").size(22).flex_none().flex().items_center().justify_center().rounded(4).cursor_pointer()
              .text_color(this.showInclude ? t.foreground : t.dim).hover((style) => style.bg(t.hover)).tooltip("Toggle Search Details (files to include and exclude)")
              .on_click((_e, cx) => {
                this.showInclude = !this.showInclude;
                cx.notify();
              })
              .child(Icon("more", 14))))
          .when(this.showReplace, (el) => el.child(this.field(t, this.replacement, 26)))
          .when(this.showInclude, (el) => el
            .child(caption("files to include"))
            .child(this.field(t, this.include, 24))
            .child(caption("files to exclude"))
            .child(h_flex().gap(4).items_center()
              .child(this.field(t, this.exclude, 24))
              .child(this.optionToggle(t, "ignoreFiles", "ig", "Use Exclude Settings and Ignore Files (.gitignore)"))))
          .when(this.showReplace && Boolean(this.result?.total), (el) => el.child(this.replaceBar(t)))))
      .child(h_flex().gap(4).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(TEXT.caption).text_color(this.badRegex ? t.ansi1 : t.dim).child(note))
        .when(Boolean(this.result), (el) => el.child(this.searchTools())));
  }

  /** @returns {any} */
  render() {
    if (this.menu) {
      return this.menu.render();
    }
    const t = theme();
    const rows = this.rowsCache ?? [];
    const listId = `search-${this.resultGen ?? 0}`;
    /** @param {number} index @returns {string} */
    const rowKey = (index) => rows[index]?.key ?? `r${index}`;
    /** @param {{start: number, end: number}} range @returns {any[]} */
    const drawRange = (range) => rows.slice(range.start, range.end).map((row) => this.drawRow(t, row));
    return viewRoot("herdr-vscode-search", "Search").size_full().bg(/** @type {`#${string}`} */ (t.chrome)).text_color(/** @type {`#${string}`} */ (t.foreground)).text_size(TEXT.small)
      .child(this.searchBox(t))
      .child(div().id("s-results").flex_1().min_h(0).relative()
        .child(v_virtual_list(listId, rows.length, HerdrVscodeSearch.ROW_HEIGHT, rowKey, drawRange)
          .on_item_click((key, cx) => this.clickRow(key, cx))
          .on_item_secondary_click((key, _event, cx) => {
            const row = rows.find((candidate) => candidate.key === key);
            if (row?.kind !== "match") {
              return;
            }
            cx.stop_propagation();
            ContextMenu.open("herdr-vscode-search", {
              title: baseName(row.f.rel),
              subtitle: `${row.f.rel}:${row.m.line}`,
              items: [{ label: "Open to the Side", icon: "split", act: { type: "side", row } }],
            });
          }).size_full())
        .child(Scrollbar.vertical(listId).viewport_from_layout().absolute().inset_0()));
  }
}
