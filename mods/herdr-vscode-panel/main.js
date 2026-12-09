import * as herdr from "herdr";
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, Input, InputState, ScrollHandle } from "gpui-base";
import { theme, layout, run, hc, exec, terminals, spaces, panes, focused, shared, setShared, nextCommand, checking, props, home, openOverlay, closeOverlay, readTextFile, playSound, window, knownAgents, terminalRows } from "herdr";
import { ctx, baseName, workspace, rootFor, setActive, repoTop, pruneShared, changedAt } from "./ws.js";
import { findProject, pmOf, runningTasks } from "./scripts.js";
import { taskProblems } from "./tasksjson-core.js";
import { isJsonFile, jsonDiagnostics, mergeDiagnostics } from "./json-problems-core.js";
import { portVisible, portsPollOptions } from "./ports-core.js";
import { sshForward } from "./parity-workarounds.js";
import { filterProblems, problemLayout } from "./problem-filter-core.js";
import { testingMethods } from "./testing.js";
import { showInViewer, viewerValue, fileEditors } from "./tabs.js";
import { withContent, findNode, withChildAt, withChildAfter, withChildFirst } from "./layout-core.js";
import { parsePorts, workspaceProblems, pickChecks, parseCheckOutput, countProblems, canSplitPanel, consumePanelRequest, TAB_COLORS, TAB_ICONS, setTabStyle, tabStyleOf } from "./panel-core.js";
import { mergeLspChecks } from "./lsp-core.js";
import { problemOpenValue, problemTargets, stepProblem } from "./problem-nav-core.js";
import { killTarget } from "./split-focus-core.js";
import { panelTerminals, pickShown, isTerminalTab, fallbackTab, leadTerminal, runFileLine, parseShellHistory, newTerminalCwd, shellQuote, terminalKeyCommand, terminalMouseCommands, agentArgs, TERMINAL_ACTION_KEY, selectionCommands, copySelectionCommands, reusableShellArgv } from "./terminal-core.js";
import { findMatches, readAllRows, stepIndex, selectMatchCommand } from "./terminal-find-core.js";
import { installedAgents, knownAgentArgv } from "./ai-core.js";
import { askConfirm, confirmMethods } from "./actions.js";
import { TEXT, Icon, ConfirmView, FileIcon, RootIcon, codeFont, viewRoot } from "./ui.js";
import { loadIcons } from "./icons.js";
import { progress, toast } from "./log.js";
import { OUTPUT_CHANNELS, OUTPUT_MAX_LINES, channelLines, followIndex, followKey, linesAfterClear, outputPath, outputRefreshDue } from "./output-core.js";
import { PollPacer } from "./poll-core.js";
import { featureEnabled, livePoll, loadSettings, settingsLoaded, getSetting, pollInterval, setSetting, terminalsInPanel } from "./settings.js";
import { blockedOwnerRegistration } from "./blocked-features.js";
import { blockedTerminalEvents } from "./blocked-features.js";
import { watchBlockedTerminal } from "./blocked-wiring-core.js";
import { partialAccessibility } from "./blocked-features.js";
import { accessibilitySignal } from "./partial-feature-core.js";
import { panelViewTabs } from "./web-mods-core.js";
import { phoneLink, webBaseUrl } from "./web-link-core.js";

/** @typedef {{view?: string, shown?: string|null, list: string[], split?: string|null}} PanelState */
/** @typedef {{address: string, cwd?: string|null, title?: string|null, label?: string|null, program?: {icon?: string, tint?: boolean, name?: string, agent?: boolean}|null}} TermEntry */
/** @typedef {{root: string, on?: string|null}} RepoRef */
/** @typedef {{root: {path: string, name?: string}, cwd?: string|null, source?: string, on?: string|null}} Ctx */
/** @typedef {{foreground?: string, accent?: string, ansi1?: string, ansi2?: string, ansi3?: string, ansi4?: string, ansi5?: string, ansi6?: string, selected?: string, muted?: string, dim?: string, background?: string, border?: string, chrome?: string, hover?: string, raised?: string, popover?: string, surface?: string, input?: string, solid?: string, solid_foreground?: string, accent_foreground?: string}} Theme */
/** @typedef {{port: number, pid: number, cmd: string, hosts: string[]}} PortInfo */

export default class HerdrVscodePanel extends View {

  /** @type {Record<string, unknown>|undefined} */ icons;
  /** @type {Record<string, any>|undefined} */ tops;
  /** @type {Map<number, string|null>|undefined} */ cwds;
  /** @type {number|undefined} */ listWidth;

  /** @type {PortInfo[]|undefined|null} */ ports;
  /** @type {string|undefined} */ outputText;
  /** @type {string|undefined} */ outputChannel;

  static MOD = "herdr-vscode-panel";
  static STATE_KEY = "herdr-vscode.panel";
  static CHECKS_KEY = "herdr-vscode.checks";
  static PORTS_KEY = "herdr-vscode.ports";
  static TERMINAL_LABEL_KEY = "herdr-vscode.panel";
  static TERMINAL_LABEL = "herdr-vscode.panel=1";
  static SPACE_LABEL_KEY = "herdr-vscode.space";
  static EMPTY_EDITOR_MOD = "herdr-vscode-empty";
  static MRU_KEY = "herdr-vscode.tabs.mru";
  static REDIRECT_MS = 50;
  static FOCUS_WAIT_TICKS = 10;
  static START_WAIT_MS = 2000;
  static SHOW_KEY = "herdr-vscode.panel.show";
  static VIEWER_MODS = ["herdr-vscode-files", "herdr-vscode-changes"];
  static SIZE = 260;
  static MAXIMIZED_WEIGHT = 20;
  static PORTS_POLL_MS = 3000;
  static PROBLEMS_REDRAW_MS = 1500;
  static TIDY_MS = 1000;
  static LIST_REDRAW_MS = 1000;
  static SPLIT_BLOCK = "term-split";
  static SPLIT_MIN = 80;
  static LIST_ROW_PX = 22;
  static LIST_BLOCK = "term-list";
  static TERM_ROW = "term-row";
  static LIST_WIDTH = 170;
  static LIST_ICON_ONLY_PX = 90;
  static NAMES_KEY = "herdr-vscode.panel.names";
  static STYLES_KEY = "herdr-vscode.panel.styles";
  static PROBLEM_KEY = "herdr-vscode.panel.problem";
  static PROBLEM_STEPS = { nextProblem: 1, prevProblem: -1 };
  static MENU_WIDTH = 200;
  static MENU_ROW_PX = 26;
  static HISTORY_FILES = [".zsh_history", ".bash_history"];
  static RECENT_MAX = 30;
  static RECENT_ROWS = 14;
  static RECENT_WIDTH = 520;
  static FIND_WIDTH = 520;
  static FIND_HEIGHT = 44;
  static MENU_PAD_PX = 8;
  static PORT_COUNT_MS = 10000;
  static CHECK_TIMEOUT_MS = 600000;
  static CHECK_NOTIFY_MS = 4000;
  static FAILURE_TAIL_LINES = 2;
  static TRANSPARENT = "#00000000";
  static TERMINAL = "terminal";
  static PROBLEMS = "problems";
  static PORTS = "ports";
  static OUTPUT = "output";
  static OUTPUT_POLL_MS = 2000;
  static OUTPUT_CHANGE_TICK_MS = 250;
  static LOG_PATH = "Library/Logs/herdr-vscode/herdr-vscode.log";
  static TESTS = "tests";
  static EMPTY = "empty";

  static activeViews() {
    const debug = blockedOwnerRegistration("debug", herdr, featureEnabled);
    const extras = debug?.views.map((view) => [view.id, view.title]) ?? [];
    return [...HerdrVscodePanel.VIEWS, ...extras];
  }
  static VIEWS = panelViewTabs();
  // Problems a running task's matchers found (TK-07, PB-01): { [task id]: { root, label, items, watching } }.
  static TASK_PROBLEMS_KEY = "herdr-vscode.tasks.problems";
  // Parse errors of the open JSON files: { [root]: { [rel]: items } } (json-problems-core.js).
  static JSON_KEY = "herdr-vscode.json.diagnostics";
  static TASK_POLL_MS = 2000;
  static LOCAL_HOSTS = ["127.0.0.1", "[::1]", "localhost"];
  static LSOF_LISTEN_ARGS = ["-nP", "-iTCP", "-sTCP:LISTEN", "-F", "pcn"];
  static selectionDirections = new Map([
    ["terminal.selectLeft", "left"], ["terminal.selectRight", "right"],
    ["terminal.selectUp", "up"], ["terminal.selectDown", "down"],
    ["terminal.selectPageUp", "page_up"], ["terminal.selectPageDown", "page_down"],
    ["terminal.selectLineStart", "line_start"], ["terminal.selectLineEnd", "line_end"],
  ]);
  static NO_PROBLEMS = "No problems in the workspace: no conflicts, no failing pipelines, nothing behind. Run checks to type-check and lint the repo you're in.";

  static {
    Object.assign(HerdrVscodePanel.prototype, confirmMethods, testingMethods);
  }

  // Shared panel state: { view, shown: terminal address | null, list: [terminal address] }.
  /** @returns {PanelState} */
  static state() {
    return /** @type {PanelState} */ ({ view: getSetting("panel", "view", HerdrVscodePanel.TERMINAL), shown: null, list: [], ...(/** @type {Record<string, unknown>} */ (shared(HerdrVscodePanel.STATE_KEY))) });
  }

  /** @returns {Map<string, any>} */
  static liveTerminals() {
    const own = (terminals() ?? []).filter((terminal) => terminal.labels?.[HerdrVscodePanel.TERMINAL_LABEL_KEY] === "1" && terminal.state === "live");
    return new Map(own.map((terminal) => [terminal.address, terminal]));
  }

  static inPanel() {
    return terminalsInPanel();
  }

  static activeSpace() {
    return (spaces() ?? []).find((space) => space.active) ?? null;
  }

  // The terminals the list shows: with terminal.inPanel, every terminal tab's terminals of the
  // space (terminal.scope "all": of every space) and the panel's own shells; without it, the
  // panel's own shells in the context repo (every one when none is there).
  /** @param {PanelState} state @returns {TermEntry[]} */
  static entries(state = HerdrVscodePanel.state()) {
    const live = HerdrVscodePanel.liveTerminals();
    const inPanel = HerdrVscodePanel.inPanel();
    const all = panelTerminals({
      spaces: spaces() ?? [],
      panes: panes() ?? [],
      owned: [...live.values()],
      order: state.list,
      scope: !inPanel || getSetting("terminal", "scope", "space") === "all" ? "all" : "space",
      spaceId: HerdrVscodePanel.activeSpace()?.id ?? null,
      inPanel,
      spaceLabel: HerdrVscodePanel.SPACE_LABEL_KEY,
    });
    if (inPanel) {
      return all;
    }
    const root = ctx().root?.path ?? null;
    const inRoot = root ? all.filter((entry) => entry.cwd === root || (entry.cwd ?? "").startsWith(`${root}/`)) : [];
    return inRoot.length ? inRoot : all;
  }

  static problems() {
    return workspaceProblems(/** @type {{name:string,path:string}[]} */ (/** @type {any} */ (workspace())?.roots ?? []), shared("herdr-vscode.git") ?? {}, shared("herdr-vscode.ci.summary") ?? {});
  }

  /** @returns {Record<string, any>} */
  // Check runs plus the language servers' diagnostics (herdr-vscode-files lsp.js).
  static checks() {
    return mergeLspChecks(/** @type {any} */ (shared(HerdrVscodePanel.CHECKS_KEY) ?? {}), mergeDiagnostics(/** @type {any} */ (shared("herdr-vscode.lsp.diagnostics") ?? {}), HerdrVscodePanel.jsonProblems()));
  }

  /** @param {string} top @param {Record<string, any>|any} entry */
  static setChecks(top, entry) {
    setShared(HerdrVscodePanel.CHECKS_KEY, { .../** @type {any} */ (shared(HerdrVscodePanel.CHECKS_KEY)), [top]: entry });
  }

  // Only the maximize button makes the panel "maximized"; a panel dragged taller is a normal size.
  // A terminal moved into the panel keeps the size of the pane it left until a resize, so
  // its program draws at the old width. Shrinking the panel by 1 px now and growing it back
  // on the next tick (settleSize) makes Herdr resize it to the panel.
  /** @returns {void} */
  nudgeSize() {
    const px = this.bottom()?.size?.px;
    if (!px || this.nudgedFrom) {
      return;
    }
    this.nudgedFrom = px;
    run("layout.resize", { id: "bottom", px: px - 1 });
  }

  /** @returns {void} */
  settleSize() {
    if (!this.nudgedFrom) {
      return;
    }
    run("layout.resize", { id: "bottom", px: this.nudgedFrom });
    this.nudgedFrom = null;
  }

  /** @param {any} bottom @returns {boolean} */
  static isMaximized(bottom) {
    return (bottom?.size?.weight ?? 0) >= HerdrVscodePanel.MAXIMIZED_WEIGHT;
  }

  /** @param {number} count @param {string} word @returns {string} */
  static plural(count, word) {
    return `${count} ${word}${count === 1 ? "" : "s"}`;
  }

  /** @template T @param {T[]} items @param {(item:T)=>string} keyOf @returns {Map<string,T[]>} */
  static groupBy(items, keyOf) {
    const groups = new Map();
    for (const item of items) {
      const key = keyOf(item);
      groups.set(key, [...(groups.get(key) ?? []), item]);
    }
    return groups;
  }

  /** @returns {Promise<any|null>} */
  static listListeningPorts() {
    return HerdrVscodePanel.listeningPorts ??= exec("lsof", HerdrVscodePanel.LSOF_LISTEN_ARGS)
      .catch(() => /** @type {null} */ (null))
      .finally(() => { HerdrVscodePanel.listeningPorts = null; });
  }

  /** @type {Promise<any|null>|null} */
  static listeningPorts = null;

  /** @param {Record<string, unknown>|null|undefined} given @param {any} cx */
  init(given, /** @type {any} */ cx) {
    const initProps = props() ?? given ?? {};
    loadIcons(this, cx);
    if (initProps.confirm) {
      this.confirmSpec = initProps.confirm;
      this.confirmOverlay = initProps.overlay;
      this.confirmFocus = cx.focus_handle();
      this.confirmFocus.focus();
      return;
    }
    if (initProps.shellMenu) {
      this.shellMenu = initProps.shellMenu;
      this.menuOverlay = initProps.overlay;
      return;
    }
    if (initProps.tabPick) {
      this.tabPick = initProps.tabPick;
      this.menuOverlay = initProps.overlay;
      return;
    }
    if (initProps.recent) {
      this.recent = initProps.recent;
      this.menuOverlay = initProps.overlay;
      /** @type {number} */
      this.recentAt = 0;
      this.recentFocus = cx.focus_handle();
      this.recentFocus.focus();
      return;
    }
    if (initProps.find) {
      this.initFind(initProps.find, initProps.overlay);
      return;
    }
    if (initProps.list) {
      this.listView = true;
      if (!checking()) {
        cx.timer.every(HerdrVscodePanel.LIST_REDRAW_MS, (/** @type {any} */ cx) => cx.notify());
      }
      return;
    }
    if (initProps.view || initProps.empty) {
      this.initView(initProps.view ?? HerdrVscodePanel.EMPTY, cx);
      return;
    }
    if (checking()) {
      return;
    }
    this.tops = new Map();
    loadSettings();
    const terminal = blockedTerminalEvents();
    if (terminal) {
      const shown = HerdrVscodePanel.state().shown;
      if (shown) {
        this.blockedTerminalSubscription = watchBlockedTerminal({ terminal }, shown, (event) => {
          this.blockedTerminalEvent = event;
          cx.notify();
        });
      }
    }
    cx.timer.every(HerdrVscodePanel.TIDY_MS, (/** @type {any} */ cx) => this.tidy(cx));
    cx.timer.every(HerdrVscodePanel.REDIRECT_MS, () => {
      this.settleSize();
      this.redirect();
      this.restoreForEditor();
    });
    cx.timer.every(HerdrVscodePanel.PORT_COUNT_MS, (/** @type {any} */ cx) => {
      if (featureEnabled("ports")) {
        this.countPorts(cx);
      }
    });
    cx.timer.every(HerdrVscodePanel.TASK_POLL_MS, (/** @type {any} */ cx) => {
      if (featureEnabled("problems")) {
        this.pollTaskProblems(cx);
        this.pollJsonProblems(cx);
      }
    });
    this.countPorts(cx);
    cx.spawn(async (/** @type {any} */ cx) => {
      for (;;) {
        await this.handleCommand(await nextCommand(), cx);
        cx.notify();
      }
    });
  }

  /** @param {string} view @param {any} cx */
  initView(view, cx) {
    this.view = view;
    if (checking()) {
      return;
    }
    if (view === HerdrVscodePanel.PORTS) {
      this.cwds = new Map();
      this.portsPacer = new PollPacer(portsPollOptions(pollInterval("portsMs", HerdrVscodePanel.PORTS_POLL_MS, 500)));
      if (this.portBadgeVisible() && featureEnabled("ports")) {
        this.loadPorts(cx, () => this.schedulePorts(cx));
      } else {
        this.schedulePorts(cx);
      }
    }
    if (view === HerdrVscodePanel.OUTPUT) {
      this.outputChannel = getSetting("panel", "outputChannel", "git");
      this.outputFollow = true;
      this.outputFollowKey = null;
      this.outputClearedAt = null;
      this.outputScroller = ScrollHandle.new();
      if (featureEnabled("output")) {
        this.loadOutput(cx);
      }
      livePoll(cx, "output", "outputMs", HerdrVscodePanel.OUTPUT_POLL_MS, (/** @type {any} */ timerCx) => this.loadOutput(timerCx));
      // A git action bumps the changed key: read the log at once instead of at the next poll.
      let changeSeenAt = changedAt();
      cx.timer.every(HerdrVscodePanel.OUTPUT_CHANGE_TICK_MS, (/** @type {any} */ timerCx) => {
        const changed = changedAt();
        if (featureEnabled("output") && outputRefreshDue(changed, changeSeenAt)) {
          changeSeenAt = changed;
          this.loadOutput(timerCx);
        }
      });
    }
    if (view === HerdrVscodePanel.PROBLEMS) {
      // The Problems filter box (PB-02): terms, !excludes, and the severity toggles.
      this.problemFilter = InputState.new({ placeholder: "Filter (e.g. text, !exclude, rule)" });
      this.problemFilter.on("change", (/** @type {any} */ _e, /** @type {any} */ cx) => cx.notify());
      this.problemLevels = { errors: true, warnings: true, infos: true };
      this.problemView = "tree";
      cx.timer.every(HerdrVscodePanel.PROBLEMS_REDRAW_MS, (/** @type {any} */ cx) => {
        if (featureEnabled("problems")) {
          cx.notify();
        }
      });
    }
    if (view === HerdrVscodePanel.TESTS) {
      this.tops = new Map();
      cx.timer.every(HerdrVscodePanel.PROBLEMS_REDRAW_MS, (/** @type {any} */ cx) => {
        if (featureEnabled("testing")) {
          cx.notify();
        }
      });
    }
  }

  /** @param {string} command @param {any} cx */
  async handleCommand(command, cx) {
    if (command === "targeted") {
      const action = consumePanelRequest(/** @type {{command:string,address:string|null,text?:string}|null} */ (shared(TERMINAL_ACTION_KEY)), () => setShared(TERMINAL_ACTION_KEY, null));
      if (action) {
        if (action.command === "sendRecent" && action.address && action.text) {
          const { address, text } = action;
          cx.spawn(() => this.send(address, text, "Couldn't send to the terminal"));
        } else {
          await this.terminalAction(action.command, action.address, cx);
        }
      }
      return;
    }
    if (command === "new") {
      await this.add(cx);
    }
    if (["split", "kill", "restart", "duplicate", "clear", "runFile", "recent", "recentDir"].includes(command) || command.startsWith("terminal.")) {
      const state = HerdrVscodePanel.state();
      const focus = focused();
      await this.terminalAction(command, focus?.shown ?? focus?.terminal ?? state.shown ?? null, cx);
      return;
    }
    if (command === "checks") {
      this.runChecks(cx);
    }
    if (command in HerdrVscodePanel.PROBLEM_STEPS) {
      HerdrVscodePanel.stepProblem(/** @type {any} */ (HerdrVscodePanel.PROBLEM_STEPS)[command]);
    }
    if (command === "quickChat") {
      await this.quickChat(cx);
    }
    if (command === "runTests" || command === "rerunFailedTests") {
      this.pick(HerdrVscodePanel.TESTS);
      /** @type {any} */ (this).runTests(cx, { failedOnly: command === "rerunFailedTests" });
    }
    const registration = blockedOwnerRegistration("debug", herdr, featureEnabled);
    if (registration?.commands.some((item) => item.id === command)) {
      setShared("herdr-vscode.debug.command", { id: command, at: Date.now() });
      this.pick("debug");
      return;
    }
    if (HerdrVscodePanel.activeViews().some(([id]) => id === command)) {
      this.pick(command);
    }
  }

  /** @param {string} command @param {string|null} address @param {any} cx */
  async terminalAction(command, address, cx) {
    if (command === "split") {
      return this.split(cx, address);
    }
    if (!address) {
      return toast(HerdrVscodePanel.MOD, { title: "No terminal selected", level: "warning" });
    }
    switch (command) {
      case "kill": return this.kill(address);
      case "restart":
      case "duplicate": return this.reopenShell(address, command === "restart", cx);
      case "clear": return this.clear(address);
      case "runFile": return cx.spawn(() => this.runActiveFile(address));
      case "recent":
      case "recentDir": return this.openRecent(command === "recent" ? "commands" : "dirs", address);
      case "terminal.find": return this.openFind(address);
      case "terminal.copy":
      case "terminal.copyAndClear": return this.copySelection(address, command === "terminal.copyAndClear", cx);
      default: {
        const key = terminalKeyCommand(command, address);
        const direction = HerdrVscodePanel.selectionDirections.get(command);
        if (direction) {
          const selected = HerdrVscodePanel.selection(address);
          for (const step of selectionCommands(address, Boolean(selected), direction)) {
            run(step.name, step.args);
          }
        } else if (key) {
          run(key.name, key.args);
        }
      }
    }
  }

  /** @param {string} address */
  static selection(address) {
    const focus = focused();
    return (focus?.shown ?? focus?.terminal) === address ? focus?.selection : terminals().find((term) => term.address === address)?.selection;
  }

  /** @param {string} address @param {boolean} clear @param {any} cx */
  copySelection(address, clear, cx) {
    const copy = () => {
      const focus = focused();
      for (const step of copySelectionCommands(address, focus?.shown ?? focus?.terminal, Boolean(focus?.selection), clear)) {
        run(step.name, step.args);
      }
    };
    const focus = focused();
    if ((focus?.shown ?? focus?.terminal) === address) {
      copy();
    } else if (HerdrVscodePanel.selection(address)) {
      run("pane.focus", { terminal: address });
      cx.timer.after(HerdrVscodePanel.REDIRECT_MS, copy);
    }
  }

  /** @returns {any} */
  bottom() {
    return /** @type {any} */ (findNode(/** @type {any} */ (layout()), "bottom"));
  }

  /** @param {PanelState} state @returns {Record<string, unknown>} */
  want(state) {
    if (state.view === HerdrVscodePanel.PROBLEMS || state.view === HerdrVscodePanel.PORTS || state.view === HerdrVscodePanel.OUTPUT || state.view === HerdrVscodePanel.TESTS || state.view === "debug") {
      return { mod: HerdrVscodePanel.MOD, props: { view: state.view } };
    }
    return state.shown ? { terminal: state.shown } : { mod: HerdrVscodePanel.MOD, props: { empty: true } };
  }

  /** @param {PanelState} state */
  apply(state = HerdrVscodePanel.state()) {
    const tree = /** @type {any} */ (layout());
    let next = tree;
    const content = this.want(state);
    // Herdr drops a terminal block whose terminal ended, so the main block may be gone: rebuild it.
    if (!findNode(tree, "term")) {
      next = withChildFirst(tree, HerdrVscodePanel.TERM_ROW, { id: "term", type: "block", content }) ?? tree;
      if (next === tree) {
        return;
      }
    } else if (JSON.stringify(findNode(tree, "term").content) !== JSON.stringify(content)) {
      next = withContent(next, "term", content) ?? next;
    }
    // The split shows a second shell beside the first, like VS Code's split terminal.
    const splitShown = state.view === HerdrVscodePanel.TERMINAL && Boolean(state.split) && state.split !== state.shown;
    // A layout saved before the split existed (or rebuilt by a layout.set) may lack its block.
    if (splitShown && !findNode(next, HerdrVscodePanel.SPLIT_BLOCK)) {
      next = withChildAfter(next, "term", { id: HerdrVscodePanel.SPLIT_BLOCK, type: "block", border: { width: 1, color: "border" }, focus: { border: { width: 1, color: "accent" } }, min: HerdrVscodePanel.SPLIT_MIN, content: { terminal: state.split } }) ?? next;
    }
    const splitNode = findNode(next, HerdrVscodePanel.SPLIT_BLOCK);
    if (splitNode && splitShown && JSON.stringify(splitNode.content) !== JSON.stringify({ terminal: state.split })) {
      next = withContent(next, HerdrVscodePanel.SPLIT_BLOCK, { terminal: state.split }) ?? next;
    }
    // The list side goes into the same layout write as a rebuilt terminal block: otherwise the list
    // shows on the wrong side for one frame and arrangeList moves it back.
    next = withChildAt(next, HerdrVscodePanel.TERM_ROW, HerdrVscodePanel.LIST_BLOCK, HerdrVscodePanel.listSide()) ?? next;
    if (next !== tree) {
      run("layout.set", { layout: next });
      this.nudgeSize();
    }
    if (splitNode && Boolean(splitNode.hidden) === splitShown) {
      run(splitShown ? "layout.show" : "layout.hide", { id: HerdrVscodePanel.SPLIT_BLOCK });
    }
  }

  /** @param {PanelState} state */
  commit(state) {
    setShared(HerdrVscodePanel.STATE_KEY, state);
    this.apply(state);
  }

  /** @param {string} view */
  pick(view) {
    const state = { ...HerdrVscodePanel.state(), view };
    this.commit(state);
    if (view !== HerdrVscodePanel.TERMINAL) {
      return;
    }
    if (state.shown) {
      run("pane.focus", { terminal: state.shown });
    } else {
      this.autostart = true;
    }
  }

  // Drops the custom names of terminals that closed, so a new terminal that gets a reused
  // address does not show an old name.
  static pruneNames() {
    const live = [
      ...(terminals() ?? []).filter((terminal) => terminal.state === "live").map((terminal) => terminal.address),
      ...(panes() ?? []).map((pane) => pane.terminal),
    ].filter(Boolean);
    pruneShared(HerdrVscodePanel.NAMES_KEY, live);
    pruneShared(HerdrVscodePanel.STYLES_KEY, live);
  }

  // Forgets shells that ended, and starts one when TERMINAL shows with none.
  /** @param {any} cx */
  tidy(cx) {
    if (!settingsLoaded()) {
      return;
    }
    const bottom = /** @type {any} */ (this.bottom());
    const visible = Boolean(bottom && !bottom.hidden);
    const appeared = visible && !this.wasVisible;
    this.wasVisible = visible;
    HerdrVscodePanel.pruneNames();
    const live = HerdrVscodePanel.liveTerminals();
    const state = HerdrVscodePanel.state();
    const list = state.list.filter((address) => live.has(address));
    for (const address of live.keys()) {
      if (!list.includes(address)) {
        list.push(address);
      }
    }
    const entries = HerdrVscodePanel.entries({ ...state, list });
    const listed = (/** @type {string|null|undefined} */ address) => entries.some((/** @type {TermEntry} */ entry) => entry.address === address);
    const shown = pickShown(state.shown, entries);
    const split = listed(state.split) ? state.split : null;
    const next = { ...state, shown, list, split };
    const onTerminal = state.view === HerdrVscodePanel.TERMINAL;
    // The activity bar and status bar switch the panel tab too: remember the user's last pick.
    if (state.view !== getSetting("panel", "view", HerdrVscodePanel.TERMINAL)) {
      setSetting("panel", "view", state.view);
    }
    this.rememberPanel(bottom, visible);
    this.arrangeList(state);
    HerdrVscodePanel.pruneNames();
    if (list.join() !== state.list.join() || shown !== state.shown || split !== (state.split ?? null)) {
      setShared(HerdrVscodePanel.STATE_KEY, next);
      if (state.shown && !shown && visible && onTerminal) {
        run("layout.hide", { id: "bottom" });
      }
    }
    this.apply(next);
    const shouldStart = (appeared || this.autostart) && visible && onTerminal && !entries.length;
    this.autostart = false;
    if (shouldStart && !this.starting) {
      this.autoAdd(cx);
    }
    cx.notify();
  }

  // With terminal.inPanel, a terminal tab never shows in the editor: when one gets selected
  // (Running, a new terminal or agent, a tab key), its terminal shows in the panel and the
  // editor goes back to its last editor tab, or the empty editor.
  // Shows `address` in the bottom panel and keeps the editor on an editor tab. pane.focus
  // {terminal} shows the terminal's own tab unless a visible panel block already shows that terminal,
  // so the editor tab is selected now and the focus waits for the block (focusPending).
  /** @param {any} space @param {string} address */
  moveToPanel(/** @type {any} */ space, /** @type {string} */ address) {
    const allPanes = panes() ?? [];
    const back = fallbackTab(space, allPanes, /** @type {Record<string,string[]>} */ (shared(HerdrVscodePanel.MRU_KEY) ?? {})[space.id] ?? []);
    this.commit({ ...HerdrVscodePanel.state(), view: HerdrVscodePanel.TERMINAL, shown: address, split: null });
    run("layout.show", { id: "bottom" });
    if (back) {
      run("tab.select", { id: back });
    } else {
      run("tab.new", { space: space.id, name: "Welcome", mod: HerdrVscodePanel.EMPTY_EDITOR_MOD });
    }
    this.focusPending = { address, ticks: 0 };
    this.editorSeen = null;
  }

  // Focus only after the target is visible in the panel, never its backing tab.
  focusPendingTerminal() {
    const pending = this.focusPending;
    if (!pending) {
      return;
    }
    const state = HerdrVscodePanel.state();
    if (state.view !== HerdrVscodePanel.TERMINAL || (state.shown !== pending.address && state.split !== pending.address)) {
      this.focusPending = null;
      return;
    }
    pending.ticks += 1;
    const bottom = this.bottom();
    const block = findNode(bottom, state.shown === pending.address ? "term" : HerdrVscodePanel.SPLIT_BLOCK);
    const content = /** @type {{ terminal?: string } | undefined} */ (block?.content);
    const shown = bottom && !bottom.hidden && block && !block.hidden && content?.terminal === pending.address;
    if (shown || pending.ticks >= HerdrVscodePanel.FOCUS_WAIT_TICKS) {
      this.focusPending = null;
      if (shown) {
        run("pane.focus", { terminal: pending.address });
      }
    }
  }

  // A click in Running (or any mod) asks for a terminal with shared(SHOW_KEY) = { id, terminal, space }:
  // the terminal's tab is never selected, so nothing flashes in the editor.
  takeShowRequest() {
    const request = consumePanelRequest(/** @type {{terminal?:string,space?:string}|null} */ (shared(HerdrVscodePanel.SHOW_KEY)), () => setShared(HerdrVscodePanel.SHOW_KEY, null));
    if (!request) {
      return false;
    }
    const space = (spaces() ?? []).find((candidate) => candidate.id === request.space) ?? HerdrVscodePanel.activeSpace();
    if (space && request.terminal) {
      this.moveToPanel(space, request.terminal);
    }
    return true;
  }

  /** @returns {void} */
  redirect() {
    if (!settingsLoaded() || !this.bottom()) {
      return;
    }
    this.focusPendingTerminal();
    if (!HerdrVscodePanel.inPanel()) {
      return;
    }
    if (this.takeShowRequest()) {
      return;
    }
    const space = HerdrVscodePanel.activeSpace();
    const tab = space?.tabs?.find((candidate) => candidate.active);
    const allPanes = panes() ?? [];
    if (!tab || !isTerminalTab(tab.id, allPanes)) {
      return;
    }
    this.moveToPanel(space, leadTerminal(tab.id, allPanes));
  }

  // What the editor shows: its tab and the last file or diff opened in its viewers.
  static editorSignature() {
    const space = HerdrVscodePanel.activeSpace();
    const tab = space?.tabs?.find((candidate) => candidate.active)?.id ?? "";
    const opened = HerdrVscodePanel.VIEWER_MODS.map((mod) => viewerValue(mod, space?.id)?.at ?? 0);
    return [space?.id ?? "", tab, ...opened].join("|");
  }

  // Opening a file or any editor view while the panel is maximized restores the panel, as
  // VS Code does: every opener (Explorer, Quick Open, diffs, search, links, hv) changes the
  // editor's tab or viewer, so this one watch covers them all.
  restoreForEditor() {
    const signature = HerdrVscodePanel.editorSignature();
    const changed = this.editorSeen !== undefined && this.editorSeen !== null && signature !== this.editorSeen;
    this.editorSeen = signature;
    const bottom = /** @type {any} */ (this.bottom());
    if (changed && bottom && !bottom.hidden && HerdrVscodePanel.isMaximized(bottom)) {
      this.restoreSize();
    }
  }

  restoreSize() {
    run("layout.resize", { id: "bottom", px: Number(getSetting("panel", "height", 0)) || HerdrVscodePanel.SIZE });
  }

  // settings.json panel.visible and panel.height: restored once at start, then kept up to date.
  /** @param {any} bottom @param {boolean} visible */
  rememberPanel(bottom, visible) {
    if (!bottom) {
      return;
    }
    if (!this.restored) {
      this.restored = true;
      const height = Number(getSetting("panel", "height", 0));
      if (height > 0 && height !== bottom.size?.px) {
        run("layout.resize", { id: "bottom", px: height });
      }
      const wanted = getSetting("panel", "visible", true) !== false;
      if (wanted !== visible) {
        run(wanted ? "layout.show" : "layout.hide", { id: "bottom" });
      }
      return;
    }
    if (visible !== getSetting("panel", "visible", true)) {
      setSetting("panel", "visible", visible);
    }
    const height = /** @type {any} */ (bottom.size)?.px;
    if (visible && height && !this.nudgedFrom && !HerdrVscodePanel.isMaximized(bottom) && height !== getSetting("panel", "height", HerdrVscodePanel.SIZE)) {
      setSetting("panel", "height", height);
    }
  }

  // VS Code's terminal tabs list: shown with more than one shell, on the side settings.json
  // terminal."tabs.location" names ("left" or "right"), its width kept in "tabs.width".
  /** @returns {"left"|"right"} */
  static listSide() {
    return getSetting("terminal", "tabs.location", "left") === "right" ? "right" : "left";
  }

  /** @param {PanelState} state */
  arrangeList(state) {
    const tree = /** @type {any} */ (layout());
    const node = findNode(tree, HerdrVscodePanel.LIST_BLOCK);
    if (!node) {
      return;
    }
    const side = HerdrVscodePanel.listSide();
    const moved = withChildAt(tree, HerdrVscodePanel.TERM_ROW, HerdrVscodePanel.LIST_BLOCK, side);
    if (moved) {
      run("layout.set", { layout: moved });
    }
    const many = state.view === HerdrVscodePanel.TERMINAL && HerdrVscodePanel.entries(state).length > 1;
    if (Boolean(node.hidden) === many) {
      run(many ? "layout.show" : "layout.hide", { id: HerdrVscodePanel.LIST_BLOCK });
    }
    const width = /** @type {any} */ (node.size)?.px;
    if (!this.listRestored) {
      this.listRestored = true;
      const saved = Number(getSetting("terminal", "tabs.width", 0));
      if (saved > 0 && saved !== width) {
        run("layout.resize", { id: HerdrVscodePanel.LIST_BLOCK, px: saved });
      }
    } else if (many && width && width !== getSetting("terminal", "tabs.width", HerdrVscodePanel.LIST_WIDTH)) {
      setSetting("terminal", "tabs.width", width);
    }
  }

  /** @param {any} cx */
  autoAdd(cx) {
    this.starting = true;
    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        await this.add(cx);
      } finally {
        this.starting = false;
        cx.notify();
      }
    });
  }

  /** @param {any} cx @param {{ source?: any, argv?: string[] }} [options] */
  async start(cx, { source, argv } = {}) {
    const context = ctx();
    const cwd = newTerminalCwd({ split: Boolean(source), shownCwd: source?.foreground?.cwd ?? source?.cwd, rootPath: context.root?.path ?? null, contextCwd: context.cwd ?? null, home: home() });
    const args = ["run", "--bg", "--json", "--keep", "--no-parent", "--outlive-parent", "--no-notify", "--label", HerdrVscodePanel.TERMINAL_LABEL, "--cwd", cwd];
    const space = argv ? source.labels?.[HerdrVscodePanel.SPACE_LABEL_KEY] : HerdrVscodePanel.activeSpace()?.id;
    if (space) {
      args.push("--label", `${HerdrVscodePanel.SPACE_LABEL_KEY}=${space}`);
    }
    const on = source ? (source.address?.includes("/") ? source.address.split("/")[0] : null) : context.on;
    if (on) {
      args.push("--on", on);
    }
    if (argv) {
      args.push("--", ...argv);
    }
    const result = await hc(args);
    if (result.code !== 0) {
      toast("herdr-vscode-panel", /** @type {any} */ ({ title: "Couldn't start a panel terminal", body: (result.stderr || result.stdout).trim(), level: "error" }));
      return null;
    }
    /** @type {string|null} */
    let address;
    try {
      address = JSON.parse(result.stdout).address ?? null;
    } catch {
      return null;
    }
    if (!address) {
      return null;
    }
    // hc returns before the app publishes the terminal. Tidy only keeps published terminals.
    const deadline = Date.now() + HerdrVscodePanel.START_WAIT_MS;
    while (!HerdrVscodePanel.liveTerminals().has(address)) {
      if (Date.now() >= deadline) {
        toast(HerdrVscodePanel.MOD, { title: "The new terminal is not yet available in the panel", level: "warning" });
        return null;
      }
      await cx.sleep(HerdrVscodePanel.REDIRECT_MS);
    }
    return address;
  }

  async add(/** @type {any} */ cx) {
    const address = await this.start(cx);
    if (!address) {
      return;
    }
    const state = HerdrVscodePanel.state();
    this.commit({ ...state, view: HerdrVscodePanel.TERMINAL, shown: address, list: [...state.list.filter((other) => other !== address), address] });
    run("layout.show", { id: "bottom" });
    this.focusPending = { address, ticks: 0 };
  }

  /** @param {any} cx @param {string|null} [target] */
  async split(cx, target = killTarget(HerdrVscodePanel.state(), focused()?.terminal ?? null)) {
    if (this.splitting || !canSplitPanel(HerdrVscodePanel.state())) {
      return toast(HerdrVscodePanel.MOD, { title: "Only two panel terminals can be shown side by side", level: "warning" });
    }
    if (!target) {
      return this.add(cx);
    }
    const before = HerdrVscodePanel.state();
    const source = terminals().find((term) => term.address === target && term.state === "live");
    if (!source || !HerdrVscodePanel.entries(before).some((entry) => entry.address === target)) {
      return toast(HerdrVscodePanel.MOD, { title: "Select a terminal in the panel to split it", level: "warning" });
    }
    this.splitting = true;
    try {
      const address = await this.start(cx, { source });
      if (address) {
        const state = HerdrVscodePanel.state();
        this.commit({ ...state, view: HerdrVscodePanel.TERMINAL, shown: target, split: address, list: [...state.list, address] });
        run("layout.show", { id: "bottom" });
        this.focusPending = { address, ticks: 0 };
      }
    } finally {
      this.splitting = false;
    }
  }

  /** @param {string} target @param {boolean} restart @param {any} cx */
  async reopenShell(target, restart, cx) {
    if (this.reopening) {
      return;
    }
    this.reopening = true;
    try {
      const entry = HerdrVscodePanel.liveTerminals().get(target);
      const result = entry && await hc(["get", target, "--json"]);
      const info = result?.code === 0 ? JSON.parse(result.stdout) : null;
      const argv = reusableShellArgv(info);
      if (!argv || !info.cwd) {
        return toast(HerdrVscodePanel.MOD, { title: "Only idle local panel shells with a supported profile can be reopened", level: "warning" });
      }
      const address = await this.start(cx, { source: info, argv });
      if (!address) {
        return;
      }
      if (restart) {
        const current = await hc(["get", target, "--json"]);
        const latest = current.code === 0 ? JSON.parse(current.stdout) : null;
        const hasChildren = terminals().some((term) => term.state === "live" && term.parent === target);
        if (latest?.pid === info.pid && reusableShellArgv(latest) && !hasChildren) {
          const state = HerdrVscodePanel.state();
          run("terminal.kill", { terminal: target });
          this.commit({ ...state, list: state.list.map((item) => item === target ? address : item), shown: state.shown === target ? address : state.shown, split: state.split === target ? address : state.split });
          if (state.shown === target || state.split === target) {
            this.focusPending = { address, ticks: 0 };
          }
          return;
        }
        toast(HerdrVscodePanel.MOD, { title: "Original terminal changed. Kept it and opened a duplicate.", level: "warning" });
      }
      this.commit({ ...HerdrVscodePanel.state(), list: [...new Set([...HerdrVscodePanel.state().list, address])] });
      this.show(address);
    } finally {
      this.reopening = false;
    }
  }

  /** @param {string} address */
  show(address) {
    const state = HerdrVscodePanel.state();
    this.commit({ ...state, view: HerdrVscodePanel.TERMINAL, shown: state.split === address ? state.shown : address });
    run("layout.show", { id: "bottom" });
    this.focusPending = { address, ticks: 0 };
  }

  // Terminal: Run Active File In Active Terminal (TM-10): the file the editor shows, by path.
  /** @param {string} address */
  async runActiveFile(address) {
    const space = HerdrVscodePanel.activeSpace()?.id;
    const line = runFileLine(viewerValue("herdr-vscode-files", space));
    if (!line) {
      toast(HerdrVscodePanel.MOD, { title: "No file open in the editor", level: "warning" });
      return;
    }
    await this.send(address, line, "Couldn't run the file");
  }

  /** @param {string} address @param {string} text @param {string} errorTitle */
  async send(address, text, errorTitle) {
    const stop = progress(HerdrVscodePanel.MOD, "Sending to terminal (waits for any protected draft)");
    try {
      const result = await hc(["send", address, "--", text]);
      if (result.code !== 0) {
        toast(HerdrVscodePanel.MOD, { title: errorTitle, body: (result.stderr || result.stdout).trim(), level: "error" });
      }
    } finally {
      stop();
    }
  }

  // Terminal: Run Recent Command / Go to Recent Directory (TM-12): a picker over the shell history.
  /** @param {"commands" | "dirs"} kind @param {string} address */
  async openRecent(kind, address) {
    if (kind === "dirs" && address.includes("/")) {
      return toast(HerdrVscodePanel.MOD, { title: "Recent directories are only available for local terminals", level: "warning" });
    }
    const texts = await Promise.all(HerdrVscodePanel.HISTORY_FILES.map((file) => readTextFile(`${home()}/${file}`).catch(() => /** @type {string | null} */ (null))));
    const items = parseShellHistory(texts.find(Boolean) ?? "", HerdrVscodePanel.RECENT_MAX, home())[kind];
    if (!items.length) {
      toast("herdr-vscode-panel", /** @type {any} */ ({ title: kind === "commands" ? "No shell history" : "No recent directories", body: `Read ${HerdrVscodePanel.HISTORY_FILES.join(", ")} in your home folder.`, level: "warning" }));
      return;
    }
    const height = Math.min(items.length, HerdrVscodePanel.RECENT_ROWS) * HerdrVscodePanel.MENU_ROW_PX + HerdrVscodePanel.MENU_PAD_PX * 2;
    openOverlay({ mod: HerdrVscodePanel.MOD, kind: "dialog", width: HerdrVscodePanel.RECENT_WIDTH, height, props: { recent: { address, kind, items } } });
  }

  // Terminal: Find (TM-09). A find bar over terminalRows: matches are found over soft-wrapped rows and
  // wide characters (terminal-find-core.js) and the current one is selected in the terminal.
  /** @param {string} address */
  openFind(address) {
    if (!terminalRows(address, 0, 1)) {
      return toast(HerdrVscodePanel.MOD, { title: "Find needs an open terminal view", level: "warning" });
    }
    openOverlay({ mod: HerdrVscodePanel.MOD, kind: "dialog", width: HerdrVscodePanel.FIND_WIDTH, height: HerdrVscodePanel.FIND_HEIGHT, props: { find: { address } } });
  }

  /** @param {{address:string}} spec @param {any} overlay */
  initFind(spec, overlay) {
    this.find = { address: spec.address, matches: /** @type {any[]} */ ([]), index: -1, caseSensitive: false, wholeWord: false, regex: false, partial: false };
    this.menuOverlay = overlay;
    this.findInput = InputState.new({ placeholder: "Find in terminal" });
    this.findInput.on("change", (/** @type {any} */ _e, /** @type {any} */ cx) => {
      this.find.index = -1;
      this.searchFind(cx, -1);
    });
    this.findInput.focus();
  }

  // Reads the terminal's rows again and selects the match `direction` away from the current one.
  /** @param {any} cx @param {1 | -1} direction */
  searchFind(cx, direction) {
    const find = this.find;
    const all = readAllRows((from, count) => terminalRows(find.address, from, count));
    const options = { caseSensitive: find.caseSensitive, wholeWord: find.wholeWord, regex: find.regex };
    find.matches = all ? findMatches(all.rows, this.findInput.value(), options, all.firstRow) : [];
    find.partial = Boolean(all && all.firstRow > 0);
    find.index = stepIndex(find.matches.length, find.index, direction);
    const match = find.matches[find.index];
    if (match) {
      const command = selectMatchCommand(find.address, match);
      run(command.name, command.args);
    }
    cx.notify();
  }

  /** @param {Theme} t @returns {any} */
  renderFind(t) {
    const find = this.find;
    const query = this.findInput.value();
    const status = !query ? "" : find.matches.length ? `${find.index + 1} of ${find.matches.length}${find.partial ? "+" : ""}` : "No results";
    const toggle = (/** @type {string} */ id, /** @type {string} */ label, /** @type {string} */ key) => div().id(`vp-find-${id}`).px(5).h(HerdrVscodePanel.MENU_ROW_PX - 4).flex_none().flex().items_center().rounded(4).cursor_pointer().font_family(codeFont())
      .bg(find[key] ? /** @type {any} */ (t.selected) : HerdrVscodePanel.TRANSPARENT).hover((style) => style.bg(/** @type {any} */ (t.hover)))
      .on_click((_e, cx) => {
        find[key] = !find[key];
        find.index = -1;
        this.searchFind(cx, -1);
      }).child(label);
    const step = (/** @type {string} */ id, /** @type {string} */ icon, /** @type {1 | -1} */ direction) => div().id(`vp-find-${id}`).px(4).flex_none().rounded(4).cursor_pointer()
      .hover((style) => style.bg(/** @type {any} */ (t.hover))).on_click((_e, cx) => this.searchFind(cx, direction)).child(Icon(icon, 14));
    return h_flex().id("vp-find").size_full().px(HerdrVscodePanel.MENU_PAD_PX).gap(6).items_center().bg(/** @type {any} */ (t.popover) ?? /** @type {any} */ (t.surface))
      .text_size(TEXT.small).text_color(/** @type {any} */ (t.foreground))
      .on_key_down((event, cx) => {
        if (event.key === "enter") {
          this.searchFind(cx, event.modifiers.shift ? -1 : 1);
        } else if (event.key === "escape") {
          closeOverlay(this.menuOverlay);
        }
        cx.stop_propagation();
      })
      .child(div().flex_1().min_w(0).child(Input.new(this.findInput).id("vp-find-input")))
      .child(div().flex_none().text_color(/** @type {any} */ (find.matches.length || !query ? t.dim : t.error ?? t.dim)).child(status))
      .child(toggle("case", "Aa", "caseSensitive")).child(toggle("word", "ab", "wholeWord")).child(toggle("regex", ".*", "regex"))
      .child(step("prev", "chevron-up", -1)).child(step("next", "chevron-down", 1));
  }

  /** @param {any} cx */
  quickChat(cx) {
    const agent = HerdrVscodePanel.entries(HerdrVscodePanel.state()).find((entry) => entry.program?.agent);
    if (agent?.address) {
      this.show(agent.address);
      cx.notify();
      return;
    }
    const folder = ctx().cwd ?? ctx().root?.path ?? home();
    const harness = getSetting("ai", "harness", "opencode");
    const model = getSetting("ai", "model", "");
    cx.spawn(async () => {
      /** @type {ReturnType<typeof installedAgents>} */
      let choices;
      try {
        choices = installedAgents(await knownAgents(), harness);
      } catch {
        run("terminal.open", { argv: agentArgs({ harness, model }), folder });
        return;
      }
      if (choices.length === 0) {
        toast(HerdrVscodePanel.MOD, { title: "No agent installed", body: "Install an agent such as opencode, claude or codex.", level: "warning" });
      } else if (choices.length === 1) {
        run("terminal.open", { argv: knownAgentArgv(choices[0], model), folder });
      } else {
        const items = choices.map((choice) => choice.name ?? choice.key ?? choice.run?.[0] ?? "agent");
        const height = Math.min(items.length, HerdrVscodePanel.RECENT_ROWS) * HerdrVscodePanel.MENU_ROW_PX + HerdrVscodePanel.MENU_PAD_PX * 2;
        openOverlay({ mod: HerdrVscodePanel.MOD, kind: "dialog", width: HerdrVscodePanel.RECENT_WIDTH, height, props: { recent: { address: "", kind: "agents", items, argvs: choices.map((choice) => knownAgentArgv(choice, model)), folder } } });
      }
    });
  }

  /** @param {Theme} t @returns {any} */
  renderRecent(t) {
    const { address, kind, items } = this.recent;
    const send = (/** @type {string} */ item, /** @type {number} */ index) => {
      closeOverlay(this.menuOverlay);
      if (kind === "agents") {
        run("terminal.open", { argv: this.recent.argvs[index], folder: this.recent.folder });
        return;
      }
      HerdrVscodePanel.requestAction("sendRecent", address, kind === "dirs" ? `cd ${shellQuote(item)}` : item);
    };
    const pick = (/** @type {number} */ index) => send(items[index], index);
    return v_flex().id("vp-recent").size_full().p(HerdrVscodePanel.MENU_PAD_PX).bg(/** @type {any} */ (t.popover) ?? /** @type {any} */ (t.surface))
      .text_size(TEXT.small).text_color(/** @type {any} */ (t.foreground)).overflow_y_scrollbar()
      .track_focus(this.recentFocus)
      .on_key_down((event, cx) => {
        const at = /** @type {number} */ (this.recentAt ?? 0);
        if (event.key === "down" || event.key === "up") {
          this.recentAt = Math.max(0, Math.min(items.length - 1, at + (event.key === "down" ? 1 : -1)));
        } else if (event.key === "enter") {
          pick(at);
        } else if (event.key === "escape") {
          closeOverlay(this.menuOverlay);
        }
        cx.stop_propagation();
        cx.notify();
      })
      .children(items.map((/** @type {string} */ item, /** @type {number} */ index) => h_flex().id(`vp-r-${index}`).h(HerdrVscodePanel.MENU_ROW_PX).px(8).gap(8).flex_none().items_center().rounded(4).cursor_pointer()
        .bg(index === (this.recentAt ?? 0) ? /** @type {any} */ (t.selected) : HerdrVscodePanel.TRANSPARENT)
        .hover((style) => style.bg(/** @type {any} */ (t.hover))).on_click(() => pick(index))
        .child(Icon(kind === "dirs" ? "folder" : "terminal", 14)).child(div().flex_1().min_w(0).truncate().font_family(codeFont()).child(item))));
  }

  /** @param {string|null|undefined} address */
  clear(address) {
    // Ctrl+L clears the shell's screen, not Herdr scrollback.
    run("terminal.send_key", { terminal: address, keys: "ctrl+l" });
  }

  /** @param {string|null|undefined} address */
  kill(address = HerdrVscodePanel.state().shown) {
    const state = HerdrVscodePanel.state();
    if (!address) {
      return;
    }
    HerdrVscodePanel.keepSpaceOf(/** @type {string} */ address);
    run("terminal.kill", { terminal: address });
    const list = state.list.filter((other) => other !== address);
    const split = state.split === address ? null : state.split ?? null;
    const rest = HerdrVscodePanel.entries(state).filter((entry) => entry.address !== address);
    const shown = state.shown === address ? split ?? rest[rest.length - 1]?.address ?? null : state.shown;
    const next = { ...state, shown, list, split: split === shown ? null : split };
    this.commit(next);
    if (!next.shown) {
      run("layout.hide", { id: "bottom" });
    }
  }

  // Killing the last terminal tab of a space would close the space: the empty editor stays.
  static keepSpaceOf(/** @type {string} */ address) {
    const allPanes = panes() ?? [];
    const tabId = allPanes.find((pane) => pane.terminal === address)?.tab;
    const space = (spaces() ?? []).find((candidate) => (candidate.tabs ?? []).some((tab) => tab.id === tabId));
    const others = (space?.tabs ?? []).filter((tab) => tab.id !== tabId);
    const alone = allPanes.filter((pane) => pane.tab === tabId).length === 1;
    if (space && alone && !others.length) {
      run("tab.new", { space: space.id, name: "Welcome", mod: HerdrVscodePanel.EMPTY_EDITOR_MOD, focus: false });
    }
  }

  maximize() {
    if (HerdrVscodePanel.isMaximized(this.bottom())) {
      this.restoreSize();
      return;
    }
    run("layout.resize", { id: "bottom", weight: HerdrVscodePanel.MAXIMIZED_WEIGHT });
  }

  /** @param {any} cx */
  runChecks(cx) {
    if (this.checking) {
      return;
    }
    const context = ctx();
    if (!context.cwd) {
      toast("herdr-vscode-panel", /** @type {any} */ ({ title: "No repo to check", body: "Pick a repo in the Explorer, or focus a terminal inside one." }));
      return;
    }
    this.checking = true;
    cx.spawn(async (/** @type {any} */ cx) => {
      let top = null;
      try {
        top = (await repoTop(/** @type {any} */ (this.tops), context.cwd, context.on)) ?? context.cwd;
        await this.checkRepo(context, top);
      } finally {
        this.checking = false;
        if (top && HerdrVscodePanel.checks()[top]?.running) {
          HerdrVscodePanel.setChecks(top, { ...HerdrVscodePanel.checks()[top], running: null });
        }
        cx.notify();
      }
    });
  }

  /** @param {Ctx} context @param {string} top */
  async checkRepo(context, top) {
    const project = await findProject(context.root?.path ?? top, context.on);
    const scripts = project ? pickChecks(project.groups[0]?.scripts ?? []) : [];
    if (!project || !scripts.length) {
      HerdrVscodePanel.setChecks(top, { at: Date.now(), scripts: [], items: [], note: "No typecheck or lint script in package.json." });
      return;
    }
    const pm = pmOf(project);
    HerdrVscodePanel.setChecks(top, { ...HerdrVscodePanel.checks()[top], running: scripts, at: Date.now() });
    const items = [];
    const failed = [];
    for (const name of scripts) {
      const { found, failure } = await this.runCheckScript({ pm, name, project, top, on: context.on });
      items.push(...found);
      if (failure) {
        failed.push(failure);
      }
    }
    HerdrVscodePanel.setChecks(top, { at: Date.now(), scripts, items, pm, note: failed.join("\n") || null });
    const errors = items.filter((item) => item.level === "error").length;
    const warnings = items.length - errors;
    toast("herdr-vscode-panel", /** @type {any} */ ({
      title: `Checks done in ${baseName(top)}`,
      body: `${scripts.join(" + ")}: ${HerdrVscodePanel.plural(errors, "error")}, ${HerdrVscodePanel.plural(warnings, "warning")}`,
      level: errors ? "error" : "success",
      timeout: HerdrVscodePanel.CHECK_NOTIFY_MS,
    }));
  }

  /** @param {{pm: string, name: string, project: any, top: string, on?: string|null}} args @returns {Promise<{found: any[], failure: string|null}>} */
  async runCheckScript({ pm, name, project, top, on }) {
    const result = await exec("sh", ["-lc", `${pm} run ${name} 2>&1`], { cwd: project.root, on, timeout: HerdrVscodePanel.CHECK_TIMEOUT_MS })
      .catch((error) => ({ code: -1, stdout: String(error?.message ?? error), stderr: "" }));
    const found = parseCheckOutput(`${result.stdout}\n${result.stderr}`, { root: top, dir: project.root }).map((item) => ({ ...item, script: name }));
    if (result.code === 0 || found.length) {
      return { found, failure: null };
    }
    const tail = (result.stdout || result.stderr).trim().split("\n").slice(-HerdrVscodePanel.FAILURE_TAIL_LINES).join(" ");
    return { found, failure: `${name} exited ${result.code} with nothing parsed: ${tail}` };
  }

  /** @returns {Record<string, any>} */
  static taskProblems() {
    return shared(HerdrVscodePanel.TASK_PROBLEMS_KEY) ?? {};
  }

  // Reads the log of each task run with problem matchers and keeps what they match. A watch
  // task keeps its last finished cycle until the next one ends (PB-01).
  /** @param {any} cx */
  pollTaskProblems(cx) {
    const running = Object.values(runningTasks()).filter((entry) => entry.log);
    const known = HerdrVscodePanel.taskProblems();
    if (this.pollingTasks || (!running.length && !Object.keys(known).length)) {
      return;
    }
    this.pollingTasks = true;
    cx.spawn(async () => {
      try {
        /** @type {Record<string, any>} */
        const next = {};
        for (const entry of running) {
          const text = await readTextFile(entry.log).catch(() => /** @type {any} */ (null));
          const items = typeof text === "string" ? taskProblems(text, entry, entry.root) : null;
          next[entry.id] = items === null
            ? { ...known[entry.id], root: entry.root, label: entry.label, watching: entry.isBackground }
            : { root: entry.root, label: entry.label, items, watching: entry.isBackground };
        }
        if (JSON.stringify(next) !== JSON.stringify(known)) {
          setShared(HerdrVscodePanel.TASK_PROBLEMS_KEY, next);
          for (const [id, entry] of Object.entries(next)) {
            if (entry.items && JSON.stringify(entry) !== JSON.stringify(known[id]) && entry.watching === false) {
              const level = entry.items.some((/** @type {any} */ item) => item.level === "error") ? "blocked" : "done";
              if (!accessibilitySignal(partialAccessibility(), "taskFinished", { id, level })) {
                if (featureEnabled("taskSounds")) {
                  playSound(level);
                }
              }
            }
          }
          const tracked = runningTasks();
          let changedRunning = false;
          for (const [id, entry] of Object.entries(next)) {
            if (entry.items && entry.watching === false && tracked[id]?.active) {
              tracked[id] = { ...tracked[id], active: false };
              changedRunning = true;
            }
          }
          if (changedRunning) {
            setShared("herdr-vscode.tasks.running", tracked);
          }
        }
      } finally {
        this.pollingTasks = false;
      }
    });
  }

  /** @returns {Record<string, any>} */
  static jsonProblems() {
    return shared(HerdrVscodePanel.JSON_KEY) ?? {};
  }

  // Parse errors of the open JSON editors, read from the saved file (JSON check, app-prb-04). A fixed file clears on the next poll.
  /** @param {any} cx */
  pollJsonProblems(cx) {
    const open = Object.values(fileEditors()).map((editor) => editor?.value)
      .filter((value) => value?.root && value.rel && isJsonFile(value.rel) && !value.untitled && !value.virtual && !value.history);
    const known = HerdrVscodePanel.jsonProblems();
    if (this.pollingJson || (!open.length && !Object.keys(known).length)) {
      return;
    }
    this.pollingJson = true;
    cx.spawn(async () => {
      try {
        const texts = await Promise.all(open.map(async (file) => ({ root: file.root, rel: file.rel, text: await readTextFile(`${file.root}/${file.rel}`).catch(() => /** @type {string | null} */ (null)) })));
        const next = jsonDiagnostics(texts.filter((file) => file.text !== null).map((file) => /** @type {{root: string, rel: string, text: string}} */ (file)));
        if (JSON.stringify(next) !== JSON.stringify(known)) {
          setShared(HerdrVscodePanel.JSON_KEY, next);
        }
      } finally {
        this.pollingJson = false;
      }
    });
  }

  /** @param {any} cx */
  countPorts(cx) {
    if (!featureEnabled("ports") || !this.portBadgeVisible() || HerdrVscodePanel.state().view === HerdrVscodePanel.PORTS || this.countingPorts) {
      return;
    }
    this.countingPorts = true;
    cx.spawn(async () => {
      try {
        const result = await HerdrVscodePanel.listListeningPorts();
        HerdrVscodePanel.publishPortCount(parsePorts(result?.stdout).length);
      } finally {
        this.countingPorts = false;
      }
    });
  }

  portBadgeVisible() {
    const bottom = this.bottom();
    return Boolean(bottom && !bottom.hidden && window()?.visible !== false);
  }

  /** @param {number} count */
  static publishPortCount(count) {
    if (shared(HerdrVscodePanel.PORTS_KEY) !== count) {
      setShared(HerdrVscodePanel.PORTS_KEY, count);
    }
  }

  // One timer chain, not a fixed interval: the next read waits for the last one and backs off
  // while the port list is unchanged or lsof is slow.
  /** @param {any} cx @returns {void} */
  schedulePorts(cx) {
    cx.timer.after(this.portsPacer.nextMs(), (/** @type {any} */ cx) => {
      if (this.portBadgeVisible() && featureEnabled("ports")) {
        this.loadPorts(cx, () => this.schedulePorts(cx));
      } else {
        this.schedulePorts(cx);
      }
    });
  }

  /** @param {any} cx @param {() => void} done */
  loadPorts(cx, done = () => {}) {
    if (this.loadingPorts) {
      done();
      return;
    }
    this.loadingPorts = true;
    const startedAt = Date.now();
    cx.spawn(async (/** @type {any} */ cx) => {
      let changed = false;
      try {
        const result = await HerdrVscodePanel.listListeningPorts();
        const ports = parsePorts(result?.stdout);
        HerdrVscodePanel.publishPortCount(ports.length);
        for (const port of ports) {
          await this.learnCwd(port.pid);
        }
        const listening = new Set(ports.map((port) => port.pid));
        for (const pid of this.cwds.keys()) {
          if (!listening.has(pid)) {
            this.cwds.delete(pid);
          }
        }
        changed = JSON.stringify(ports) !== JSON.stringify(this.ports);
        this.ports = ports;
      } finally {
        this.loadingPorts = false;
        this.portsPacer?.note({ changed, tookMs: Date.now() - startedAt });
        done();
        cx.notify();
      }
    });
  }

  /** @param {number} pid */
  async learnCwd(pid) {
    if (this.cwds.has(pid)) {
      return;
    }
    const result = await exec("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"]).catch((/** @type {unknown} */ _error) => /** @type {null} */ (null));
    const nameLine = (result?.stdout ?? "").split("\n").find((/** @type {string} */ line) => line.startsWith("n"));
    this.cwds.set(pid, nameLine?.slice(1) ?? null);
  }

  /** @param {number} port @param {any} cx */
  async copyPhoneLink(port, cx) {
    let tailscale = null;
    if (!this.tailscaleStatus) {
      const result = await exec("tailscale", ["status", "--json"]).catch((/** @type {unknown} */ _error) => /** @type {null} */ (null));
      try { this.tailscaleStatus = result?.code === 0 ? JSON.parse(result.stdout) : null; } catch { this.tailscaleStatus = null; }
    }
    tailscale = this.tailscaleStatus;
    const link = phoneLink(webBaseUrl(getSetting("web", "url", ""), tailscale), port);
    if (!link) {
      toast(HerdrVscodePanel.MOD, { title: "Phone link unavailable", body: "Set web.url or sign in to Tailscale.", level: "warning" });
      return;
    }
    cx.write_to_clipboard(link);
    toast(HerdrVscodePanel.MOD, { title: "Phone link copied", body: link });
  }

  /** @param {string|null|undefined} cwd @param {{name:string,path:string}|null} root @returns {string} */
  static folderLabel(cwd, root) {
    if (root) {
      return `${root.name}${cwd.slice(root.path.length)}`;
    }
    return cwd ? cwd.replace(home(), "~") : "";
  }

  /** @param {PortInfo} port @param {string} folder */
  confirmStop(port, folder) {
    askConfirm(HerdrVscodePanel.MOD, /** @type {any} */ ({
      title: `Stop ${port.cmd} on port ${port.port}?`,
      detail: `Sends SIGTERM to pid ${port.pid}${folder ? ` (running in ${folder})` : ""}.`,
      label: "Stop",
      danger: true,
      action: { cmd: "kill", args: [String(port.pid)], doing: "Stopping", done: `Stopped ${port.cmd}` },
    }));
  }

  /** @param {Theme} t @param {PortInfo} port @param {{name:string,path:string}[]} roots @returns {any} */
  portRow(t, port, roots) {
    const cwd = this.cwds.get(port.pid);
    const root = cwd ? rootFor(cwd, roots) : null;
    const folder = HerdrVscodePanel.folderLabel(cwd, root);
    const url = `http://localhost:${port.port}`;
    const local = [...port.hosts].every((host) => HerdrVscodePanel.LOCAL_HOSTS.includes(host));
    const action = (/** @type {string} */ id) => div().id(id).size(22).flex_none().flex().items_center().justify_center().rounded(4).text_color(/** @type {any} */ (t.dim));
    return h_flex().id(`port-${port.port}`).h(26).flex_none().px(12).gap(8).items_center().hover((style) => style.bg(/** @type {any} */ (t.hover)))
      .child(h_flex().w(70).gap(5).items_center().child(Icon("plug", 12).text_color(root ? /** @type {any} */ (t.accent) : /** @type {any} */ (t.dim))).child(String(port.port)))
      .child(div().w(150).truncate().text_color(/** @type {any} */ (t.muted)).tooltip(local ? "Only this machine can reach it" : "Reachable from the network").child([...port.hosts].join(", ")))
      .child(div().w(180).truncate().text_color(/** @type {any} */ (t.muted)).child(`${port.cmd} (${port.pid})`))
      .child(div().flex_1().min_w(0).truncate().text_color(/** @type {any} */ (t.dim)).tooltip(cwd ?? "").child(folder))
      .child(action(`port-open-${port.port}`)
        .hover((style) => style.bg(/** @type {any} */ (t.raised)).text_color(/** @type {any} */ (t.foreground))).tooltip(`Open ${url}`)
        .on_click(() => exec("open", [url]).catch(() => {})).child(Icon("globe", 13)))
      .child(action(`port-phone-${port.port}`)
        .hover((style) => style.bg(/** @type {any} */ (t.raised)).text_color(/** @type {any} */ (t.foreground))).tooltip(`Copy phone link for ${port.port}`)
        .on_click((_event, cx) => cx.spawn((asyncCx) => this.copyPhoneLink(port.port, asyncCx))).child(Icon("link", 13)))
      .child(action(`port-forward-${port.port}`)
        .hover((style) => style.bg(/** @type {any} */ (t.raised)).text_color(/** @type {any} */ (t.foreground))).tooltip(`Show SSH forwarding command for ${port.port}`)
        .on_click(() => {
          if (!featureEnabled("portForwarding")) {
            return;
          }
          const forward = sshForward(port.port);
          if (forward) {
            toast(HerdrVscodePanel.MOD, { title: "SSH forwarding command", body: `${forward.command} ${forward.args.join(" ")} HOST`, level: "info" });
          }
        }).child(Icon("remote", 13)))
      .child(action(`port-stop-${port.port}`)
        .hover((style) => style.bg(/** @type {any} */ (t.raised)).text_color(/** @type {any} */ (t.ansi1))).tooltip(`Stop ${port.cmd} (pid ${port.pid})…`)
        .on_click(() => this.confirmStop(port, folder))
        .child(Icon("stop", 13)));
  }

  // OP-01 / SC-21: the Output tab shows the herdr-vscode log; the Git channel keeps git and gh lines.
  /** @param {any} cx */
  loadOutput(cx) {
    cx.spawn(async (/** @type {any} */ cx) => {
      const file = `${home()}/${outputPath(this.outputChannel ?? "git")}`;
      const result = await exec("tail", ["-n", String(OUTPUT_MAX_LINES * 4), file], { timeout: 5000 }).catch(/** @returns {null} */ () => null);
      const text = result?.code === 0 ? result.stdout : "";
      if (text !== this.outputText) {
        this.outputText = text;
        cx.notify();
      }
    });
  }

  /** @param {Theme} t @returns {any} */
  renderOutput(t) {
    const allLines = channelLines(this.outputText ?? "", this.outputChannel ?? "git");
    const lines = linesAfterClear(allLines, this.outputClearedAt);
    const bar = h_flex().h(24).flex_none().px(8).gap(4).items_center().text_size(TEXT.caption).border_b(1).border_color(/** @type {any} */ (t.border))
      .children(OUTPUT_CHANNELS.map(([id, label]) => div().id(`vo-ch-${id}`).px(6).h(18).flex().items_center().rounded(4).cursor_pointer()
        .text_color(this.outputChannel === id ? /** @type {any} */ (t.foreground) : /** @type {any} */ (t.dim))
        .when(this.outputChannel === id, (el) => el.bg(/** @type {any} */ (t.raised)))
        .on_click((_e, cx) => {
          this.outputChannel = id;
          this.outputClearedAt = null;
          setSetting("panel", "outputChannel", id);
          this.loadOutput(cx);
          cx.notify();
        })
        .child(label)))
      .child(div().flex_1())
      .child(div().id("vo-clear").px(6).cursor_pointer().text_color(/** @type {any} */ (t.dim)).hover((style) => style.text_color(/** @type {any} */ (t.foreground)))
        .on_click((_e, cx) => {
          this.outputClearedAt = allLines.at(-1) ?? null;
          cx.notify();
        })
        .child("Clear"))
      .child(div().id("vo-follow").px(6).cursor_pointer().text_color(this.outputFollow ? /** @type {any} */ (t.foreground) : /** @type {any} */ (t.dim)).hover((style) => style.text_color(/** @type {any} */ (t.foreground)))
        .on_click((_e, cx) => {
          this.outputFollow = !this.outputFollow;
          this.outputFollowKey = null;
          cx.notify();
        })
        .child(this.outputFollow ? "Following" : "Follow"))
      .child(div().id("vo-open").px(6).cursor_pointer().text_color(/** @type {any} */ (t.dim)).hover((style) => style.text_color(/** @type {any} */ (t.foreground)))
        .on_click(() => exec("open", [`${home()}/${outputPath(this.outputChannel ?? "git")}`]).catch(() => {}))
        .child("Open Log File"));
    const body = v_flex().id("vp-output").size_full().bg(/** @type {any} */ (t.background)).text_size(TEXT.small).text_color(/** @type {any} */ (t.foreground)).child(bar);
    if (!lines.length) {
      return body.child(div().p(12).text_color(/** @type {any} */ (t.dim)).child(this.outputText === undefined ? "Reading the log…" : "Nothing logged in this channel yet."));
    }
    if (this.outputFollow) {
      // Open, a Follow click and new log text move to the newest line; the request runs after layout.
      // A render caused by the mouse wheel does not: the key is unchanged, so scrolling up stays where it is.
      const key = followKey(this.outputChannel ?? "git", lines);
      if (key !== this.outputFollowKey) {
        this.outputFollowKey = key;
        this.outputScroller?.scroll_to_item(followIndex(lines.length));
      }
    }
    return body.child(v_flex().id("vo-rows").flex_1().min_h(0).px(8).py(4).overflow_y_scrollbar().track_scroll(this.outputScroller)
      .children(lines.map((line, index) => div().id(`vo-${index}`).flex_none().whitespace_nowrap().text_color(/\bERROR\b/.test(line) ? /** @type {any} */ (t.ansi1 ?? t.foreground) : /** @type {any} */ (t.muted)).child(line))));
  }

  /** @param {Theme} t @returns {any} */
  renderPorts(t) {
    const roots = /** @type {{name:string,path:string}[]} */ (/** @type {any} */ (workspace())?.roots ?? []);
    const list = this.ports?.filter((port) => portVisible(getSetting("ports", "visible", []), port));
    const body = v_flex().id("vp-ports").size_full().bg(/** @type {any} */ (t.background)).text_size(TEXT.small).text_color(/** @type {any} */ (t.foreground))
      .child(h_flex().h(24).flex_none().px(12).gap(8).items_center().text_size(TEXT.caption).text_color(/** @type {any} */ (t.dim)).border_b(1).border_color(/** @type {any} */ (t.border))
        .child(div().w(70).child("PORT")).child(div().w(150).child("ADDRESS")).child(div().w(180).child("PROCESS")).child(div().flex_1().child("FOLDER")));
    if (!list) {
      return body.child(div().p(12).text_color(/** @type {any} */ (t.dim)).child("Looking for listening ports…"));
    }
    if (!list.length) {
      const filtered = Boolean(this.ports?.length);
      return body.child(div().p(12).text_color(/** @type {any} */ (t.dim)).child(filtered ? "No listening ports match ports.visible." : "Nothing is listening on a TCP port here."));
    }
    return body.child(v_flex().id("vp-port-rows").flex_1().min_h(0).overflow_y_scrollbar()
      .children(list.map((port) => this.portRow(t, port, roots))));
  }

  /** @param {Record<string, any>} checks @returns {string} */
  static checksSummary(checks) {
    return Object.entries(checks)
      .filter(([, entry]) => entry.at && !entry.running && entry.scripts?.length)
      .map(([root, entry]) => `${baseName(root)}: ${entry.scripts?.length ? `${entry.scripts.join(" + ")}, ${entry.items.length} found` : entry.note ?? "nothing to run"}`)
      .join(" · ");
  }

  /** @param {Theme} t @param {Record<string, any>} checks @returns {any} */
  problemsToolbar(t, checks) {
    const context = ctx();
    const running = Object.entries(checks).find(([, entry]) => entry.running);
    const target = context.root?.name ?? (context.cwd ? baseName(context.cwd) : null);
    const label = running ? `Running ${running[1].running.join(" + ")} in ${baseName(running[0])}…` : `Run checks${target ? ` · ${target}` : ""}`;
    return h_flex().h(28).flex_none().px(10).gap(8).items_center().border_b(1).border_color(/** @type {any} */ (t.border))
      .child(div().id("vp-run-checks").h(22).px(8).gap(5).flex().items_center().rounded(5).cursor_pointer()
        .bg(running ? /** @type {any} */ (t.raised) : /** @type {any} */ (t.solid) ?? /** @type {any} */ (t.accent)).text_color(running ? /** @type {any} */ (t.muted) : /** @type {any} */ (t.solid_foreground) ?? /** @type {any} */ (t.accent_foreground))
        .tooltip(target ? `Run the typecheck and lint scripts of ${target}` : "Pick a repo first")
        .on_click(() => run("herdr-vscode-panel.checks"))
        .child(Icon(running ? "spinner" : "play", 11)).child(label))
      .child(div().flex_1().min_w(0).truncate().text_size(TEXT.caption).text_color(/** @type {any} */ (t.dim)).child(HerdrVscodePanel.checksSummary(checks)))
      .when(Boolean(this.problemFilter), (el) => el
        .child(div().w(220).flex_none().child(Input.new(this.problemFilter).id("pr-filter")))
        .children(/** @type {[string, string, string][]} */ ([["errors", "✕", "Show Errors"], ["warnings", "!", "Show Warnings"], ["infos", "i", "Show Infos"]]).map(([key, glyph, tip]) => {
          const on = /** @type {any} */ (this.problemLevels)[key];
          return div().id(`pr-lv-${key}`).size(22).flex_none().flex().items_center().justify_center().rounded(4).cursor_pointer().tooltip(tip)
            .text_color(on ? /** @type {any} */ (t.foreground) : /** @type {any} */ (t.dim)).when(on, (d) => d.bg(/** @type {any} */ (t.raised)))
            .on_click((/** @type {any} */ _e, /** @type {any} */ cx) => {
              this.problemLevels = { ...this.problemLevels, [key]: !on };
              cx.notify();
            })
            .child(glyph);
        }))
        .child(div().id("pr-layout").h(22).px(6).flex().items_center().rounded(4).cursor_pointer().bg(/** @type {`#${string}`} */ (t.raised)).tooltip("Toggle Problems tree / table view")
          .on_click((/** @type {any} */ _e, /** @type {any} */ cx) => {
            this.problemView = this.problemView === "tree" ? "table" : "tree";
            cx.notify();
          })
          .child(this.problemView === "tree" ? "Tree" : "Table")));
  }

  // The Problems filter (PB-02) applied to a list; `rel` / `message` are what the terms match.
  /** @template T @param {T[]} items @returns {T[]} */
  filtered(items) {
    if (!this.problemFilter) {
      return items;
    }
    return filterProblems(/** @type {any[]} */ (items), { text: this.problemFilter.value(), .../** @type {any} */ (this.problemLevels) });
  }

  /** @param {Theme} t @param {string} key @param {string} name @param {number} count @returns {any} */
  rootRow(t, key, name, count) {
    return h_flex().id(`pr-h-${key}`).h(22).flex_none().px(10).gap(6).items_center().text_color(/** @type {any} */ (t.muted))
      .child(RootIcon(true, 13)).child(name).child(div().text_size(TEXT.caption).text_color(/** @type {any} */ (t.dim)).child(String(count)));
  }

  /** @param {Theme} t @param {string} level @returns {any} */
  levelGlyph(t, level) {
    const isError = level === "error";
    return div().w(14).flex_none().text_color(isError ? /** @type {any} */ (t.ansi1) : /** @type {any} */ (t.ansi3)).child(isError ? "✕" : "!");
  }

  /** @param {any} problem */
  static revealProblem(problem) {
    setActive(problem.root, "pick");
    run("layout.select", { stack: "sidebar-views", child: problem.view });
    run("layout.show", { id: "sidebar" });
  }

  // Go to Next / Previous Problem (F8 / Shift+F8): select the row and open its file at the line.
  /** @param {1|-1} delta */
  static stepProblem(delta) {
    const target = stepProblem(problemTargets(HerdrVscodePanel.problems(), HerdrVscodePanel.checks()), /** @type {string|null} */ (shared(HerdrVscodePanel.PROBLEM_KEY)), delta);
    if (!target) {
      return;
    }
    setShared(HerdrVscodePanel.PROBLEM_KEY, target.key);
    if (target.kind === "root") {
      HerdrVscodePanel.revealProblem(target.problem);
      return;
    }
    showInViewer("herdr-vscode-files", problemOpenValue(target.root, target.rel, target), baseName(target.rel));
  }

  /** @param {Theme} t @param {string} key @returns {any} */
  static problemRowBg(t, key) {
    return key === shared(HerdrVscodePanel.PROBLEM_KEY) ? /** @type {any} */ (t.selected) : HerdrVscodePanel.TRANSPARENT;
  }

  /** @param {Theme} t @returns {any[]} */
  workspaceProblemRows(t) {
    const rows = [];
    const shown = new Set(this.filtered(HerdrVscodePanel.problems().map((problem) => ({ ...problem, message: problem.text, rel: problem.root.name }))).map((problem) => problem.id));
    for (const items of HerdrVscodePanel.groupBy(HerdrVscodePanel.problems().filter((problem) => shown.has(problem.id)), (problem) => problem.root.path).values()) {
      rows.push(this.rootRow(t, items[0].root.path, items[0].root.name, items.length));
      rows.push(...items.map((problem) => h_flex().id(`pr-${problem.id}`).h(22).flex_none().pl(28).pr(10).gap(6).items_center().cursor_pointer().bg(HerdrVscodePanel.problemRowBg(t, `pr-${problem.id}`)).hover((style) => style.bg(/** @type {any} */ (t.hover)))
        .on_click(() => {
          setShared(HerdrVscodePanel.PROBLEM_KEY, `pr-${problem.id}`);
          HerdrVscodePanel.revealProblem(problem);
        })
        .child(this.levelGlyph(t, problem.level)).child(div().flex_1().min_w(0).truncate().child(problem.text))));
    }
    return rows;
  }

  /** @param {Theme} t @param {string} rootPath @param {string} rel @param {{item: any, index: number}[]} items @param {string} [key] @returns {any[]} */
  checkFileRows(t, rootPath, rel, items, key = rootPath) {
    const dir = rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";
    const compact = this.problemView === "table";
    const fileRow = h_flex().id(`ck-f-${key}-${rel}`).h(22).flex_none().pl(24).pr(10).gap(6).items_center().text_color(/** @type {any} */ (t.foreground))
      .child(FileIcon(this.icons, rel, { size: 13 })).child(div().flex_none().max_w(260).truncate().child(baseName(rel)))
      .child(div().flex_1().min_w(0).truncate().text_size(TEXT.caption).text_color(/** @type {any} */ (t.dim)).child(dir))
      .child(div().text_size(TEXT.caption).text_color(/** @type {any} */ (t.dim)).child(String(items.length)));
    const itemRows = items.map(({ item, index }) => h_flex().id(`ck-${key}-${rel}-${index}`).h(22).flex_none().pl(44).pr(10).gap(6).items_center().cursor_pointer().bg(HerdrVscodePanel.problemRowBg(t, `ck-${key}-${rel}-${index}`)).hover((style) => style.bg(/** @type {any} */ (t.hover)))
      .tooltip(`${rel}:${item.line}:${item.col}${item.rule ? ` · ${item.rule}` : ""}`)
      .on_click(() => {
        setShared(HerdrVscodePanel.PROBLEM_KEY, `ck-${key}-${rel}-${index}`);
        showInViewer("herdr-vscode-files", problemOpenValue(rootPath, rel, item), baseName(rel));
      })
      .child(this.levelGlyph(t, item.level)).child(div().flex_1().min_w(0).truncate().child(item.message))
      .child(div().flex_none().text_size(TEXT.caption).text_color(/** @type {any} */ (t.dim)).child(`${item.rule ? `${item.rule}  ` : ""}[Ln ${item.line}, Col ${item.col}]`)));
    return compact ? itemRows : [fileRow, ...itemRows];
  }

  /** @param {Theme} t @param {Record<string, any>} checks @param {{name:string,path:string}[]} roots @returns {any[]} */
  checkRows(t, checks, roots) {
    const rows = [];
    const sources = [
      ...Object.entries(checks).map(([rootPath, entry]) => ({ key: rootPath, rootPath, entry, title: (entry.scripts ?? []).join(" + ") || "checks" })),
      ...Object.entries(HerdrVscodePanel.taskProblems()).map(([id, entry]) => ({
        key: `task-${id}`, rootPath: entry.root, title: `task: ${entry.label}${entry.watching ? " (watching)" : ""}`,
        entry: { ...entry, note: entry.items ? null : "Waiting for the task's first finished cycle…" },
      })),
    ];
    for (const { key, rootPath, entry, title } of sources) {
      const all = entry.items ?? [];
      const shown = this.filtered(all);
      if (!shown.length && !entry.note) {
        continue;
      }
      const root = rootFor(rootPath, roots) ?? { name: baseName(rootPath), path: rootPath };
      rows.push(this.rootRow(t, `ck-${key}`, `${root.name} · ${title}`, shown.length));
      if (entry.note) {
        rows.push(div().id(`ck-note-${key}`).pl(28).pr(10).py(2).text_size(TEXT.caption).text_color(/** @type {any} */ (t.dim)).child(entry.note));
      }
      const indexed = shown.map((item) => ({ item, index: all.indexOf(item) }));
      for (const [rel, items] of HerdrVscodePanel.groupBy(indexed, ({ item }) => item.rel)) {
        rows.push(...this.checkFileRows(t, rootPath, rel, items, key));
      }
    }
    return rows;
  }

  /** @param {Theme} t @returns {any} */
  renderProblems(t) {
    const roots = /** @type {{name:string,path:string}[]} */ (/** @type {any} */ (workspace())?.roots ?? []);
    const checks = HerdrVscodePanel.checks();
    const body = v_flex().id("vp-problems").size_full().bg(/** @type {any} */ (t.background)).text_size(TEXT.small).text_color(/** @type {any} */ (t.foreground))
      .child(this.problemsToolbar(t, checks));
    const rows = problemLayout([...this.workspaceProblemRows(t), ...this.checkRows(t, checks, roots)], /** @type {"tree"|"table"} */ (this.problemView)).map((item) => item);
    if (!rows.length) {
      return body.child(div().p(12).text_color(/** @type {any} */ (t.dim)).child(HerdrVscodePanel.NO_PROBLEMS));
    }
    return body.child(v_flex().id("vp-problem-rows").flex_1().min_h(0).overflow_y_scrollbar().py(4).children(rows));
  }

  // A terminal's name in the list and header: the one given with Rename, else its session title
  // (the program icon names the harness, as in the Running view), else the program and folder.
  /** @param {TermEntry|null|undefined} entry @returns {string} */
  static entryName(entry) {
    const custom = /** @type {Record<string, string|undefined>} */ (shared(HerdrVscodePanel.NAMES_KEY) ?? {})[entry?.address ?? ""];
    if (custom || entry?.title) {
      return custom ?? entry.title;
    }
    const where = entry?.cwd ? (entry.cwd === home() ? "~" : baseName(entry.cwd)) : "";
    return `${entry?.label ?? "zsh"}${where ? ` · ${where}` : ""}`;
  }

  /** @param {{icon?:string,tint?:boolean}|null|undefined} program @param {number} size @returns {any} */
  static programIcon(program, size) {
    if (!program?.icon) {
      return Icon("terminal", size);
    }
    return (program.tint ? svg(program.icon) : image(program.icon)).size(size).flex_none();
  }

  // VS Code's terminal tabs list, beside the terminal, with kill on hover.
  /** @param {Theme} t @param {TermEntry} entry @param {PanelState} state @returns {any} */
  listRow(t, entry, state) {
    const { address } = entry;
    const selected = address === state.shown || address === state.split;
    const hot = this.hotShell === address;
    const name = HerdrVscodePanel.entryName(entry);
    const style = tabStyleOf(shared(HerdrVscodePanel.STYLES_KEY), address);
    const iconOnly = (this.listWidth ?? HerdrVscodePanel.LIST_WIDTH) < HerdrVscodePanel.LIST_ICON_ONLY_PX;
    return h_flex().id(`vp-l-${address}`).h(HerdrVscodePanel.LIST_ROW_PX).flex_none().pl(8).pr(4).gap(6).items_center().cursor_pointer()
      .bg(selected ? /** @type {any} */ (t.selected) : hot ? /** @type {any} */ (t.hover) : HerdrVscodePanel.TRANSPARENT).text_color(selected ? /** @type {any} */ (t.foreground) : /** @type {any} */ (t.muted))
      .tooltip(entry.cwd ?? address)
      .on_hover((on, cx) => {
        this.hotShell = on ? address : this.hotShell === address ? null : this.hotShell;
        cx.notify();
      })
      .on_click((_e, cx) => {
        this.show(address);
        cx.notify();
      })
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation();
        const rows = 6 + (featureEnabled("terminalMouseActions") ? terminalMouseCommands(address).length : 0);
        const height = rows * HerdrVscodePanel.MENU_ROW_PX + HerdrVscodePanel.MENU_PAD_PX * 2;
        openOverlay({ mod: HerdrVscodePanel.MOD, kind: "popup", width: HerdrVscodePanel.MENU_WIDTH, height, props: { shellMenu: { address, name } } });
      })
      .when(iconOnly, (el) => el.justify_center().pl(0).pr(0))
      .child(address === state.split ? Icon("split", 14) : style.icon ? Icon(style.icon, 14) : HerdrVscodePanel.programIcon(entry.program, 14))
      .when(Boolean(style.color) && !iconOnly, (el) => el.child(div().size(6).rounded(3).flex_none().bg(/** @type {any} */ (t)[style.color])))
      .when(!iconOnly, (el) => el.child(div().flex_1().min_w(0).truncate().child(name)))
      .when(hot && !iconOnly, (el) => el.child(this.headerButton(t, `kill-${address}`, "trash", "Kill Terminal", () => this.kill(address))));
  }

  /** @param {Theme} t @returns {any} */
  renderList(t) {
    const state = HerdrVscodePanel.state();
    const left = getSetting("terminal", "tabs.location", "left") !== "right";
    return v_flex().id("herdr-vscode-panel-list").size_full().py(2).when(left, (el) => el.border_r(1)).when(!left, (el) => el.border_l(1))
      .border_color(/** @type {any} */ (t.border)).bg(/** @type {any} */ (t.background)).text_size(TEXT.small).overflow_y_scrollbar()
      .on_size_change((size, cx) => {
        if (size.width !== this.listWidth) {
          this.listWidth = size.width;
          cx.notify();
        }
      })
      .children(HerdrVscodePanel.entries(state).map((entry) => this.listRow(t, entry, state)));
  }

  // Right-click on a terminal in the list: Rename, Split, Kill. Names are runtime (shells are).
  /** @param {Theme} t @returns {any} */
  renderShellMenu(t) {
    const { address, name } = this.shellMenu;
    const done = () => closeOverlay(this.menuOverlay);
    if (this.renaming) {
      return v_flex().size_full().p(HerdrVscodePanel.MENU_PAD_PX).bg(/** @type {any} */ (t.popover) ?? /** @type {any} */ (t.surface)).text_size(TEXT.small)
        .on_key_down((event, cx) => {
          if (event.key === "enter") {
            const value = this.renaming.value().trim();
            setShared(HerdrVscodePanel.NAMES_KEY, { .../** @type {Record<string, unknown>} */ (shared(HerdrVscodePanel.NAMES_KEY)), [address]: value || undefined });
            done();
          } else if (event.key === "escape") {
            done();
          }
          cx.stop_propagation();
        })
        .child(Input.new(this.renaming).id("vp-rename"));
    }
    const item = (/** @type {string} */ id, /** @type {string} */ icon, /** @type {string} */ label, /** @type {(cx:any)=>void} */ action) => h_flex().id(`vp-m-${id}`).h(HerdrVscodePanel.MENU_ROW_PX).px(8).gap(8).items_center().rounded(4).cursor_pointer()
      .hover((style) => style.bg(/** @type {any} */ (t.hover))).on_click((_e, cx) => {
        action(cx);
        cx.notify();
      })
      .child(Icon(icon, 14)).child(label);
    return v_flex().size_full().p(HerdrVscodePanel.MENU_PAD_PX).bg(/** @type {any} */ (t.popover) ?? /** @type {any} */ (t.surface)).text_size(TEXT.small).text_color(/** @type {any} */ (t.foreground))
      .child(item("rename", "pencil", "Rename…", () => {
        this.renaming = InputState.new({ placeholder: name, value: name });
        this.renaming.focus();
      }))
      .child(item("color", "tag", "Change Color…", () => HerdrVscodePanel.openTabPick(address, "color")))
      .child(item("icon", "sparkles", "Change Icon…", () => HerdrVscodePanel.openTabPick(address, "icon")))
      .child(item("split", "split", "Split Terminal", () => {
        done();
        HerdrVscodePanel.requestAction("split", address);
      }))
      .children(featureEnabled("terminalMouseActions") ? terminalMouseCommands(address).map((command) => item(`mouse-${command.id}`, command.icon, command.label, () => {
        done();
        HerdrVscodePanel.requestAction(`terminal.${command.id}`, address);
      })) : [])
      .child(item("clear", "discard", "Clear", () => {
        this.clear(address);
        done();
      }))
      .child(item("kill", "trash", "Kill Terminal", () => {
        this.kill(address);
        done();
      }));
  }

  // Opens the colour or icon picker for a terminal tab, in its own popup.
  /** @param {string} address @param {"color"|"icon"} kind */
  static openTabPick(address, kind) {
    const rows = (kind === "color" ? TAB_COLORS.length : TAB_ICONS.length) + 1;
    const height = rows * HerdrVscodePanel.MENU_ROW_PX + HerdrVscodePanel.MENU_PAD_PX * 2;
    openOverlay({ mod: HerdrVscodePanel.MOD, kind: "popup", width: HerdrVscodePanel.MENU_WIDTH, height, props: { tabPick: { address, kind } } });
  }

  /** @param {Theme} t @returns {any} */
  renderTabPick(t) {
    const { address, kind } = this.tabPick;
    const choose = (/** @type {string|undefined} */ value) => {
      setShared(HerdrVscodePanel.STYLES_KEY, setTabStyle(/** @type {any} */ (shared(HerdrVscodePanel.STYLES_KEY)), address, kind, value));
      closeOverlay(this.menuOverlay);
    };
    const chosen = /** @type {Record<string, any>} */ (shared(HerdrVscodePanel.STYLES_KEY) ?? {})[address]?.[kind];
    const options = kind === "color"
      ? TAB_COLORS.map((color) => ({ id: color.id, label: color.id, mark: /** @type {any} */ (t)[color.key], value: color.id }))
      : TAB_ICONS.map((icon) => ({ id: icon, label: icon, mark: null, value: icon }));
    const row = (/** @type {{id: string, label: string, mark: any, value: string|undefined}} */ option, /** @type {boolean} */ selected) => h_flex().id(`vp-pick-${kind}-${option.id}`).h(HerdrVscodePanel.MENU_ROW_PX).px(8).gap(8).items_center().rounded(4).cursor_pointer()
      .bg(selected ? /** @type {any} */ (t.selected) : HerdrVscodePanel.TRANSPARENT)
      .hover((style) => style.bg(/** @type {any} */ (t.hover))).on_click((_e, cx) => {
        choose(option.value);
        cx.notify();
      })
      .child(option.mark ? div().size(10).rounded(5).flex_none().bg(option.mark) : Icon(option.id === "none" ? "x" : option.id, 14))
      .child(option.label);
    const none = { id: "none", label: "None", mark: null, value: undefined };
    return v_flex().size_full().p(HerdrVscodePanel.MENU_PAD_PX).bg(/** @type {any} */ (t.popover) ?? /** @type {any} */ (t.surface)).text_size(TEXT.small).text_color(/** @type {any} */ (t.foreground))
      .children([none, ...options].map((option) => row(option, option.id === (chosen ?? "none"))));
  }

  /** @param {string} command @param {string} address @param {string} [text] */
  static requestAction(command, address, text) {
    setShared(TERMINAL_ACTION_KEY, text === undefined ? { command, address } : { command, address, text });
    run(`${HerdrVscodePanel.MOD}.targeted`);
  }

  /** @param {Theme} t @returns {any} */
  renderEmpty(t) {
    return v_flex().size_full().items_center().justify_center().gap(6).bg(/** @type {any} */ (t.background)).text_color(/** @type {any} */ (t.dim)).text_size(TEXT.small)
      .child(Icon("terminal", 22)).child("No terminal yet. Press ⌘J, or + above.");
  }

  /** @param {any} _e @param {any} cx */
  static stopPropagation(_e, cx) {
    cx.stop_propagation();
  }

  /** @param {Theme} t @param {string} id @param {string} icon @param {string} tip @param {(cx:any)=>void} action @returns {any} */
  headerButton(t, id, icon, tip, action) {
    return div().id(`vp-${id}`).size(22).flex_none().flex().items_center().justify_center().rounded(4)
      .text_color(/** @type {any} */ (t.dim)).hover((style) => style.bg(/** @type {any} */ (t.hover)).text_color(/** @type {any} */ (t.foreground))).tooltip(tip)
      .on_mouse_down("left", HerdrVscodePanel.stopPropagation)
      .on_click((_e, cx) => {
        action(cx);
        cx.notify();
      })
      .child(Icon(icon, 14));
  }

  /** @param {Theme} t @param {[string,string]} tab @param {PanelState} state @param {Record<string, number|null|undefined>} counts @returns {any} */
  viewTab(t, [id, label], state, counts) {
    const selected = state.view === id;
    return h_flex().id(`vp-tab-${id}`).h_full().px(8).gap(5).flex_none().items_center().cursor_pointer()
      .text_color(selected ? /** @type {any} */ (t.foreground) : /** @type {any} */ (t.muted)).hover((style) => style.text_color(/** @type {any} */ (t.foreground)))
      .on_mouse_down("left", HerdrVscodePanel.stopPropagation)
      .on_click((_e, cx) => {
        this.pick(id);
        cx.notify();
      })
      .child(div().h_full().flex().items_center().border_b(1).border_color(selected ? /** @type {any} */ (t.foreground) : HerdrVscodePanel.TRANSPARENT).child(label))
      .when(Boolean(counts[id]), (el) => el.child(div().h(15).min_w(15).px(4).rounded(8).flex().items_center().justify_center()
        .bg(/** @type {any} */ (t.raised)).text_size(TEXT.tiny).text_color(/** @type {any} */ (t.foreground)).child(String(counts[id]))));
  }

  /** @param {Theme} t @param {any} el @param {PanelState} state @returns {any} */
  terminalControls(t, el, state) {
    const current = HerdrVscodePanel.entries(state).find((entry) => entry.address === state.shown);
    return el
      .when(Boolean(current), (/** @type {any} */ row) => row.child(h_flex().h(20).px(6).gap(5).flex_none().items_center().text_color(/** @type {any} */ (t.muted)).tooltip(current?.cwd ?? "")
        .child(HerdrVscodePanel.programIcon(current?.program, 12)).child(div().max_w(220).truncate().child(HerdrVscodePanel.entryName(current)))))
      .child(this.headerButton(t, "new", "plus", "New Terminal in the context repo", (cx) => cx.spawn(async (/** @type {any} */ cx) => {
        await this.add(cx);
        cx.notify();
      })))
      .child(this.headerButton(t, "split", "split", "Split Terminal", (cx) => cx.spawn(async (/** @type {any} */ cx) => {
        await this.split(cx);
        cx.notify();
      })))
      .child(this.headerButton(t, "kill", "trash", "Kill Terminal", () => this.kill(killTarget(HerdrVscodePanel.state(), focused()?.terminal ?? null))));
  }

  /** @returns {any} */
  render() {
    if (this.confirmSpec) {
      return ConfirmView(this);
    }
    const t = theme();
    if (this.listView) {
      return this.renderList(t);
    }
    if (this.shellMenu) {
      return this.renderShellMenu(t);
    }
    if (this.tabPick) {
      return this.renderTabPick(t);
    }
    if (this.recent) {
      return this.renderRecent(t);
    }
    if (this.find) {
      return this.renderFind(t);
    }
    if (this.view === HerdrVscodePanel.PORTS) {
      return this.renderPorts(t);
    }
    if (this.view === HerdrVscodePanel.PROBLEMS) {
      return this.renderProblems(t);
    }
    if (this.view === HerdrVscodePanel.OUTPUT) {
      return this.renderOutput(t);
    }
    if (this.view === HerdrVscodePanel.TESTS) {
      return /** @type {any} */ (this).renderTests(t);
    }
    if (this.view === "debug") {
      const registration = blockedOwnerRegistration("debug", herdr, featureEnabled);
      if (!registration) {
        return this.renderEmpty(t);
      }
      return v_flex().id("debug-view").size_full().p(10).gap(6).bg(/** @type {any} */ (t.background))
        .child(div().text_color(/** @type {any} */ (t.foreground)).child("RUN AND DEBUG"))
        .children(registration.views[0].sections.map((section) => div().id(`debug-${section}`).text_color(/** @type {any} */ (t.muted)).child(section)));
    }
    if (this.view === HerdrVscodePanel.EMPTY) {
      return this.renderEmpty(t);
    }
    const state = HerdrVscodePanel.state();
    const big = HerdrVscodePanel.isMaximized(this.bottom());
    const problemCounts = countProblems(HerdrVscodePanel.problems(), { ...HerdrVscodePanel.checks(), ...HerdrVscodePanel.taskProblems() });
    const counts = /** @type {Record<string, number>} */ ({ problems: problemCounts.errors + problemCounts.warnings, ports: /** @type {number} */ (shared(HerdrVscodePanel.PORTS_KEY) || 0) });
    return viewRoot("herdr-vscode-panel", "Panel", "region", h_flex).size_full().pl(4).pr(8).gap(2).items_center().bg(/** @type {any} */ (t.background)).text_size(TEXT.small)
      .children(HerdrVscodePanel.activeViews().map((/** @type {string[]} */ view) => this.viewTab(t, /** @type {[string,string]} */ ([view[0], view[1]]), state, counts)))
      .child(div().flex_1())
      .when(state.view === HerdrVscodePanel.TERMINAL, (el) => this.terminalControls(t, el, state))
      .child(this.headerButton(t, "max", big ? "chevron-down" : "maximize", big ? "Restore Panel Size" : "Maximize Panel Size", () => this.maximize()))
      .child(this.headerButton(t, "hide", "x", "Hide Panel (⌘J)", () => run("layout.hide", { id: "bottom" })));
  }
}
