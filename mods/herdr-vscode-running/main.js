import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, panes, terminals, spaces, agents, props, checking, watchFolder, home, window, setAgentOrder, setBadge } from "herdr";
import { repoTop, pruneShared } from "./ws.js";
import { confirmMethods } from "./actions.js";
import { TEXT, SPIN_MS, Icon, IconButton, FileIcon, Dot, ConfirmView, viewRoot } from "./ui.js";
import { loadIcons } from "./icons.js";
import { groupRunning, sortFolders, buildTree, planClose, filterRunningPanes, mergeRunningPanes, resolveAttachRow, withOriginalTitles, liveTerminalAddresses, formatStatusAge, folderInSpace, SORTS, GROUPINGS, CLOSE_MODES } from "./running-web-core.js";
import { loadPrefs, savePrefs, DEFAULT_PREFS } from "./running-prefs.js";
import RunningMenu from "./running-menu.js";
import { hiddenSet, knownTitles, HIDDEN_KEY, TITLES_KEY } from "./hidden.js";
import RunningProbe from "./running-probe.js";
import { featureEnabled, pollInterval } from "./settings.js";
import { agentOrder, attentionBadge } from "./ai-core.js";

class HerdrVscodeRunning extends View {
  static MOD = "herdr-vscode-running";
  static ROW_HEIGHT = { comfortable: 24, compact: 20 };
  static LINE_HEIGHT = 18;
  static CARD_PAD_PX = 3;
  static SPINNER_PX = 10;
  static SPINNING = new Set(["working", "orch"]);
  static INDENT_PX = 14;
  static ICON_PX = 14;
  static CHEVRON_PX = 12;
  static ROOTS_REFRESH_MS = 2000;
  static PANEL_LABEL = "herdr-vscode.panel";
  static SPACE_LABEL = "herdr-vscode.space";
  static STATE_DIR = ".local/state/herdr-folders";
  static DIR_KEY_PREFIX = "dir:";
  static SORT_LABELS = { opened: "Opened", status: "Status", name: "Name" };
  static CLOSE_LABELS = {
    "empty-folders": "Close idle folders",
    "idle-agents-and-empty-folders": "Close idle agents and idle folders",
    terminals: "Close every terminal",
    all: "Close everything",
  };

  /** @param {string|null|undefined} status @param {Record<string, `#${string}`>} colors @returns {`#${string}`} */
  static statusColor(status, colors) {
    const byStatus = /** @type {Record<string, `#${string}`>} */ ({ working: colors.working, orch: colors.ansi5, blocked: colors.blocked, done: colors.done, idle: colors.idle, running: colors.ansi4 });
    return byStatus[status] ?? colors.dim;
  }

  /** @param {any} program @returns {any} */
  static programIcon(program) {
    if (!program?.icon) {
      return Icon("terminal", HerdrVscodeRunning.ICON_PX);
    }
    const picture = program.tint ? svg(program.icon) : image(program.icon);
    return picture.size(HerdrVscodeRunning.ICON_PX).flex_none();
  }

  /** @param {string|null|undefined} status @param {Record<string, `#${string}`>} colors @returns {any} */
  static statusMark(status, colors) {
    const color = HerdrVscodeRunning.statusColor(status, colors);
    if (HerdrVscodeRunning.SPINNING.has(status)) {
      return Icon("spinner", HerdrVscodeRunning.SPINNER_PX).text_color(color).spin(SPIN_MS);
    }
    return Dot(color);
  }

  /** @param {number} count @param {string} word @returns {string} */
  static plural(count, word) {
    return `${count} ${word}${count === 1 ? "" : "s"}`;
  }

  /** @param {any} folder @returns {string} */
  static counts(folder) {
    const parts = [];
    if (folder.agentCount > 0) {
      parts.push(HerdrVscodeRunning.plural(folder.agentCount, "agent"));
    }
    if (folder.terminalCount > 0) {
      parts.push(HerdrVscodeRunning.plural(folder.terminalCount, "terminal"));
    }
    return parts.join(" · ");
  }

  /** @template T @param {T[]} list @param {T} value @returns {T} */
  static next(list, value) {
    return list[(list.indexOf(value) + 1) % list.length];
  }

  /** @param {any[]} nodes @returns {string[]} */
  static dirKeys(nodes) {
    return nodes.flatMap((node) => [...(node.type === "dir" ? [`${HerdrVscodeRunning.DIR_KEY_PREFIX}${node.path}`] : []), ...HerdrVscodeRunning.dirKeys(node.children)]);
  }

  /** @param {any} given @param {any} cx @returns {void} */
  init(given, cx) {
    const options = props() ?? given ?? {};
    if (options.menu) {
      this.menu = new RunningMenu(options.menu, cx);
      return;
    }
    if (options.confirm) {
      this.confirmSpec = options.confirm;
      this.confirmFocus = cx.focus_handle();
      this.confirmFocus.focus();
      return;
    }
    /** @type {Record<string, any>} */
    this.icons = {};
    loadIcons(/** @type {any} */ (this), cx);
    /** @type {Map<string, string>} */
    this.tops = new Map();
    /** @type {Record<string, string>} */
    this.roots = {};
    this.prefs = { ...DEFAULT_PREFS };
    this.closeMenu = false;
    this.probe = new RunningProbe();
    /** @type {string|null} */
    this.sentOrder = null;
    /** @type {string|null} */
    this.sentBadge = null;
    if (checking()) {
      return;
    }
    if (featureEnabled("running")) {
      this.probe.start(cx);
      this.reloadPrefs(cx);
      this.watchPrefs(cx);
      this.refreshRoots(cx);
    }
    let lastPollAt = 0;
    cx.timer.every(HerdrVscodeRunning.ROOTS_REFRESH_MS, (/** @type {any} */ cx) => {
      const now = Date.now();
      if (now - lastPollAt < pollInterval("runningMs", HerdrVscodeRunning.ROOTS_REFRESH_MS, 500)) {
        return;
      }
      lastPollAt = now;
      if (featureEnabled("running")) {
        this.refreshRoots(cx);
        this.probe.kick(cx);
        this.pruneSharedMaps();
        this.syncHerdr();
        if (this.hasStatusAge && window()?.visible !== false) {
          cx.notify();
        }
      }
    });
  }

  // The folders as the view lists them: filtered, grouped and sorted.
  /** @returns {any[]} */
  listFolders() {
    const panes = filterRunningPanes(this.runningPanes(), this.prefs.hideOrchTerminals);
    return sortFolders(groupRunning({ panes, spaces: spaces(), roots: this.roots, orchOf: this.probe.orchOf() }), this.prefs.sort);
  }

  // Tells Herdr the agent order of this view (next/previous agent follows it) and the Dock badge
  // (agents that wait for the person). Each call only when its value changed.
  syncHerdr() {
    const folders = this.listFolders();
    const live = new Set(agents().map((agent) => agent.address));
    const order = agentOrder(folders, this.prefs.grouping === "tree" ? buildTree(folders) : []).filter((address) => live.has(address));
    const orderKey = order.join("\n");
    if (orderKey !== this.sentOrder) {
      this.sentOrder = orderKey;
      setAgentOrder(order);
    }
    const badge = attentionBadge(agents());
    if (badge !== this.sentBadge) {
      this.sentBadge = badge;
      setBadge(badge);
    }
  }

  // Keeps the shared hidden and titles maps bounded: expired hides and titles of closed terminals
  // go. Before Herdr and `hc ls` both list terminals (startup), the titles stay.
  pruneSharedMaps() {
    pruneShared(HIDDEN_KEY, hiddenSet());
    const addresses = liveTerminalAddresses(terminals() ?? [], this.probe.terminals);
    if (addresses) {
      pruneShared(TITLES_KEY, addresses);
    }
  }

  /** @param {any} cx @returns {void} */
  reloadPrefs(cx) {
    cx.spawn(async (/** @type {any} */ cx) => {
      this.prefs = await loadPrefs();
      cx.notify();
    });
  }

  /** @param {any} cx @returns {void} */
  watchPrefs(cx) {
    cx.spawn(async (/** @type {any} */ cx) => {
      for (;;) {
        try {
          await watchFolder(`${home()}/${HerdrVscodeRunning.STATE_DIR}`);
        } catch {
          return;
        }
        this.prefs = await loadPrefs();
        cx.notify();
      }
    });
  }

  /** @param {Record<string, any>} patch @param {any} cx @returns {void} */
  setPref(patch, cx) {
    this.prefs = { ...this.prefs, ...patch };
    cx.notify();
    cx.spawn(async (/** @type {any} */ cx) => {
      await savePrefs(patch);
      void cx;
    });
  }

  /** @param {string} key @returns {boolean} */
  isCollapsed(key) {
    return this.prefs.collapsible && Boolean(/** @type {Record<string, boolean>} */ (this.prefs.collapsed)[key]);
  }

  /** @param {string} key @param {any} cx @returns {void} */
  toggle(key, cx) {
    const collapsed = { ...this.prefs.collapsed };
    if (collapsed[key]) {
      delete collapsed[key];
    } else {
      collapsed[key] = true;
    }
    this.setPref({ collapsed }, cx);
  }

  /** @param {any[]} folders @param {any[]} tree @param {any} cx @returns {void} */
  collapseAll(folders, tree, cx) {
    const keys = [...folders.map((folder) => folder.path), ...HerdrVscodeRunning.dirKeys(tree)];
    const allCollapsed = keys.every((key) => /** @type {Record<string, boolean>} */ (this.prefs.collapsed)[key]);
    this.setPref({ collapsed: allCollapsed ? {} : Object.fromEntries(keys.map((key) => [key, true])), collapsible: true }, cx);
  }

  /** @param {string|null|undefined} tab @returns {string|null} */
  machineOf(tab) {
    return spaces().find((space) => space.tabs.some((candidate) => candidate.id === tab))?.machine ?? null;
  }

  // Every running terminal: the panes of every tab, then the bottom panel's own shells, which have no pane.
  /** @returns {any[]} */
  runningPanes() {
    const shells = (terminals() ?? [])
      .filter((terminal) => terminal.labels?.[HerdrVscodeRunning.PANEL_LABEL] === "1" && terminal.state === "live")
      .map((/** @type {any} */ terminal) => /** @type {any} */ ({
        pane: terminal.address, terminal: terminal.address, tab: null, space: terminal.labels?.[HerdrVscodeRunning.SPACE_LABEL] ?? null,
        cwd: terminal.cwd ?? null, title: terminal.title ?? "", status: terminal.status ?? null, app: null,
        program: terminal.program ?? null, branch: null, focused: false,
      }));
    // One row per terminal: a terminal shown in two panes (a tab and the bottom panel) lists once.
    const seen = new Set();
    const visible = [...panes(), ...shells].filter((pane) => {
      if (!pane.terminal) {
        return true;
      }
      if (seen.has(pane.terminal)) {
        return false;
      }
      seen.add(pane.terminal);
      return true;
    }).map((pane) => {
      const target = pane.terminal ? this.probe.attachTarget(pane.terminal) : null;
      return target ? /** @type {any} */ ({ ...pane, labels: { ...pane.labels, attach: target } }) : pane;
    });
    // Attached copies of a terminal stay out of the list: the original row is the only one. A click
    // focuses a copy (this.copies), else attaches once.
    const hidden = hiddenSet();
    const listed = /** @type {any[]} */ (withOriginalTitles(/** @type {any} */ (mergeRunningPanes(visible, this.probe.terminals)), /** @type {Map<string, string>} */ (knownTitles()))).filter((/** @type {any} */ row) => !hidden.has(row.terminal) && !hidden.has(row.pane));
    this.copies = listed.filter((/** @type {any} */ row) => row.labels?.attach);
    return listed.filter((/** @type {any} */ row) => !row.labels?.attach);
  }

  /** @param {any} cx @returns {void} */
  refreshRoots(cx) {
    const unknown = this.runningPanes().filter((pane) => pane.terminal && pane.cwd && !(pane.cwd in this.roots));
    if (unknown.length === 0) {
      return;
    }
    cx.spawn(async (/** @type {any} */ cx) => {
      for (const pane of unknown) {
        const top = await repoTop(this.tops, pane.cwd, this.machineOf(pane.tab)).catch(/** @returns {null} */ () => null);
        this.roots[pane.cwd] = top ?? pane.cwd;
      }
      cx.notify();
    });
  }

  /** @param {string} title @param {any[]} rows @param {boolean} direct @returns {void} */
  closeRows(title, rows, direct = false) {
    RunningMenu.closeRows(title, rows, this.prefs.confirmKill, direct);
  }

  /** @param {any[]} folders @param {string} mode @param {any} cx @returns {void} */
  closeMode(folders, mode, cx) {
    this.closeMenu = false;
    cx.notify();
    const rows = planClose(folders, mode);
    this.closeRows(`${/** @type {Record<string, string>} */ (HerdrVscodeRunning.CLOSE_LABELS)[mode]}: ${HerdrVscodeRunning.plural(rows.length, "pane")}?`, rows);
  }

  /** @param {any} folder @returns {void} */
  newTerminal(folder) {
    RunningMenu.newTab(folder.path, folder.rows.find((/** @type {any} */ row) => row.space)?.space ?? null);
  }

  twoRows() {
    return this.prefs.spacing !== "compact";
  }

  rowHeight() {
    return /** @type {Record<string, number>} */ (HerdrVscodeRunning.ROW_HEIGHT)[this.prefs.spacing] ?? HerdrVscodeRunning.ROW_HEIGHT.comfortable;
  }

  /** @param {boolean} open @returns {any} */
  chevron(open) {
    if (!this.prefs.collapsible) {
      return div().w(HerdrVscodeRunning.CHEVRON_PX).flex_none();
    }
    return Icon(open ? "chevron-down" : "chevron-right", HerdrVscodeRunning.CHEVRON_PX);
  }

  /** @param {Record<string, `#${string}`>} colors @param {any[]} folders @param {any[]} tree @returns {any} */
  toolbar(colors, folders, tree) {
    const textButton = (/** @type {string} */ id, /** @type {string} */ label, /** @type {string} */ tip, /** @type {(a: any, b: any) => void} */ onClick) => h_flex().id(id).h(20).px(6).items_center().rounded(4).cursor_pointer()
      .text_size(TEXT.caption).text_color(colors.muted).hover((style) => style.bg(colors.hover).text_color(colors.foreground))
      .tooltip(tip).on_click(onClick).child(label);
    return h_flex().h(28).flex_none().px(6).gap(2).items_center().border_b(1).border_color(colors.border)
      .child(textButton("sort", `Sort: ${/** @type {Record<string, string>} */ (HerdrVscodeRunning.SORT_LABELS)[this.prefs.sort] ?? this.prefs.sort}`, "Change the sort order",
        (/** @type {unknown} */ _event, /** @type {any} */ cx) => this.setPref({ sort: HerdrVscodeRunning.next(SORTS, this.prefs.sort) }, cx)))
      .child(textButton("grouping", this.prefs.grouping === "tree" ? "Tree" : "Folders", "Group by folder or as a tree",
        (/** @type {unknown} */ _event, /** @type {any} */ cx) => this.setPref({ grouping: HerdrVscodeRunning.next(GROUPINGS, this.prefs.grouping) }, cx)))
      .child(div().flex_1())
      .child(IconButton({ id: "orch", icon: "eye", label: this.prefs.hideOrchTerminals ? "Show orch terminals" : "Hide orch terminals", active: this.prefs.hideOrchTerminals,
        onClick: (cx) => this.setPref({ hideOrchTerminals: !this.prefs.hideOrchTerminals }, cx) }))
      .child(IconButton({ id: "cards", icon: "layout", label: "Folder card backgrounds", active: this.prefs.cardBackgrounds,
        onClick: (cx) => this.setPref({ cardBackgrounds: !this.prefs.cardBackgrounds }, cx) }))
      .child(IconButton({ id: "spacing", icon: "list", label: this.twoRows() ? "Two-row items (click for one row)" : "One-row items (click for two rows)",
        onClick: (cx) => this.setPref({ spacing: this.prefs.spacing === "compact" ? "comfortable" : "compact" }, cx) }))
      .child(IconButton({ id: "collapse", icon: "collapse", label: "Collapse or expand all", onClick: (cx) => this.collapseAll(folders, tree, cx) }))
      .child(IconButton({ id: "close-menu", icon: "trash", label: "Close panes…", active: this.closeMenu,
        onClick: (cx) => {
          this.closeMenu = !this.closeMenu;
          cx.notify();
        } }));
  }

  /** @param {Record<string, `#${string}`>} colors @param {any[]} folders @returns {any} */
  closeMenuRows(colors, folders) {
    const confirmRow = h_flex().id("confirm-kill").h(22).px(10).gap(6).items_center().cursor_pointer().text_size(TEXT.caption)
      .hover((style) => style.bg(colors.hover))
      .on_click((/** @type {unknown} */ _event, /** @type {any} */ cx) => this.setPref({ confirmKill: !this.prefs.confirmKill }, cx))
      .child(Icon(this.prefs.confirmKill ? "check" : "minus", 12))
      .child(div().text_color(colors.muted).child("Ask before closing one pane"));
    return v_flex().py(4).flex_none().border_b(1).border_color(colors.border).bg(colors.surface)
      .children(CLOSE_MODES.map((mode) => {
        const count = planClose(folders, mode).length;
        return h_flex().id(`close-${mode}`).h(22).px(10).gap(6).items_center().cursor_pointer().text_size(TEXT.small)
          .hover((style) => style.bg(colors.hover))
          .on_click((/** @type {unknown} */ _event, /** @type {any} */ cx) => this.closeMode(folders, mode, cx))
          .child(div().flex_1().truncate().child(/** @type {Record<string, string>} */ (HerdrVscodeRunning.CLOSE_LABELS)[mode]))
          .child(div().text_size(TEXT.caption).text_color(colors.dim).child(String(count)));
      }))
      .child(confirmRow);
  }

  /** @param {any} folder @param {Record<string, `#${string}`>} colors @param {number} depth @returns {any} */
  folderRow(folder, colors, depth) {
    const open = !this.isCollapsed(folder.path);
    if (folder.isRepo) {
      this.shownRepos.push({ path: folder.path, on: Boolean(this.machineOf(folder.rows[0]?.tab)) });
    }
    const gitLine = this.probe.lineOf(folder.path) ?? folder.branch;
    return h_flex().id(`f-${folder.path}`).h(this.rowHeight()).pl(6 + depth * HerdrVscodeRunning.INDENT_PX).pr(6).gap(6).items_center().cursor_pointer()
      .when(folderInSpace(folder, this.activeSpaceId), (el) => el.bg(colors.selected))
      .hover((style) => style.bg(colors.hover))
      .on_click((_event, cx) => {
        if (this.prefs.collapsible) {
          this.toggle(folder.path, cx);
          return;
        }
        if (folder.rows[0]) {
          RunningMenu.focusRow(folder.rows[0]);
        }
      })
      .on_mouse_down("right", (_event, cx) => {
        cx.stop_propagation();
        RunningMenu.open(folder.name, folder.path, RunningMenu.folderItems(folder, this.prefs.confirmKill));
      })
      .child(this.chevron(open))
      .child(FileIcon(this.icons, folder.path, { dir: true, open, size: HerdrVscodeRunning.ICON_PX }))
      .child(div().flex_none().font_semibold().text_color(folder.focused ? colors.accent : colors.foreground).child(folder.name))
      .child(div().flex_1().min_w(0).truncate().text_size(TEXT.caption).text_color(colors.dim).child(gitLine ?? ""))
      .when(Boolean(folder.status), (el) => el.child(HerdrVscodeRunning.statusMark(folder.status, colors)))
      .child(div().flex_none().text_size(TEXT.caption).text_color(colors.dim).child(HerdrVscodeRunning.counts(folder)))
      .child(IconButton({ id: `new-${folder.path}`, icon: "plus", label: "New terminal here", onClick: () => this.newTerminal(folder) }))
      .when(folder.rows.length > 0, (el) => el.child(IconButton({ id: `kill-${folder.path}`, icon: "x", label: "Close everything here", onClick: () => this.closeRows(`Close everything in ${folder.name}?`, folder.rows, true) })));
  }



  /** @param {any} row @param {any} folder @param {Record<string, `#${string}`>} colors @param {number} depth @returns {any} */
  paneRow(row, folder, colors, depth) {
    // A second line only carries an orch summary; each terminal is one row.
    const twoRows = this.twoRows() && Boolean(row.orchSummary);
    // The program icon names the harness, so the row shows the session title in its place.
    const name = row.title || row.label;
    const statusAge = row.kind === "agent" ? formatStatusAge(row.status, this.agentsByAddress.get(row.terminal)) : "";
    this.hasStatusAge ||= Boolean(statusAge);
    const head = h_flex().h(twoRows ? HerdrVscodeRunning.LINE_HEIGHT : this.rowHeight()).gap(6).items_center()
      .child(div().w(HerdrVscodeRunning.ICON_PX).flex_none().flex().justify_center().child(HerdrVscodeRunning.statusMark(row.status, colors)))
      .child(HerdrVscodeRunning.programIcon(row.program))
      .child(div().flex_1().min_w(0).truncate().text_color(row.focused ? colors.foreground : colors.muted).child(name))
      .when(Boolean(row.orchSummary || statusAge), (el) => el.child(div().flex_none().text_size(TEXT.caption).text_color(colors.dim).child(row.orchSummary ? "orch" : statusAge)))
      .child(IconButton({ id: `kill-${row.pane}`, icon: "x", label: "Close", onClick: () => this.closeRows(`Close ${row.label}?`, [row]) }));
    const detailColor = row.orchSummary ? colors.ansi5 : colors.dim;
    return v_flex().id(`p-${row.pane}`).pl(6 + (depth + 1) * HerdrVscodeRunning.INDENT_PX).pr(6).cursor_pointer()
      .when(twoRows, (el) => el.py(HerdrVscodeRunning.CARD_PAD_PX))
      .when(row.focused, (el) => el.bg(colors.selected))
      .hover((style) => style.bg(colors.hover))
      .on_click(() => RunningMenu.focusRow(resolveAttachRow(row, this.copies ?? [])))
      .on_mouse_down("right", (_event, cx) => {
        cx.stop_propagation();
        const items = row.attachOnly ? RunningMenu.attachItems(row, folder) : RunningMenu.paneItems(row, folder, this.prefs.confirmKill);
        RunningMenu.open(row.label, row.title || folder.name, row.kind === "agent" ? RunningMenu.agentItems(row, items) : items);
      })
      .child(head)
      .when(twoRows, (el) => el.child(div().h(HerdrVscodeRunning.LINE_HEIGHT).pl(HerdrVscodeRunning.ICON_PX * 2 + 12).truncate()
        .text_size(TEXT.caption).text_color(detailColor).child(row.orchSummary)));
  }

  /** @param {any} folder @param {Record<string, `#${string}`>} colors @param {number} depth @returns {any[]} */
  folderBlock(folder, colors, depth) {
    const header = this.folderRow(folder, colors, depth);
    const rows = this.isCollapsed(folder.path) ? [header] : [header, ...folder.rows.map((/** @type {any} */ row) => this.paneRow(row, folder, colors, depth))];
    if (!this.prefs.cardBackgrounds) {
      return rows;
    }
    return [v_flex().id(`card-${folder.path}`).mx(4).my(2).rounded(6).overflow_hidden().bg(colors.surface).children(rows)];
  }

  /** @param {any} node @param {Record<string, `#${string}`>} colors @param {number} depth @returns {any} */
  dirRow(node, colors, depth) {
    const key = `${HerdrVscodeRunning.DIR_KEY_PREFIX}${node.path}`;
    const open = !this.isCollapsed(key);
    return h_flex().id(`d-${node.path}`).h(this.rowHeight()).pl(6 + depth * HerdrVscodeRunning.INDENT_PX).pr(6).gap(6).items_center().cursor_pointer()
      .hover((style) => style.bg(colors.hover))
      .on_click((_event, cx) => this.toggle(key, cx))
      .child(this.chevron(open))
      .child(FileIcon(this.icons, node.path, { dir: true, open, size: HerdrVscodeRunning.ICON_PX }))
      .child(div().min_w(0).truncate().text_color(colors.muted).child(node.name));
  }

  /** @param {any[]} nodes @param {Record<string, `#${string}`>} colors @param {number} depth @returns {any[]} */
  treeRows(nodes, colors, depth) {
    return nodes.flatMap((node) => {
      if (node.type === "folder") {
        const own = this.folderBlock(node.folder, colors, depth);
        return this.isCollapsed(node.folder.path) ? own : [...own, ...this.treeRows(node.children, colors, depth + 1)];
      }
      const header = this.dirRow(node, colors, depth);
      return this.isCollapsed(`${HerdrVscodeRunning.DIR_KEY_PREFIX}${node.path}`) ? [header] : [header, ...this.treeRows(node.children, colors, depth + 1)];
    });
  }

  /** @returns {any} */
  render() {
    if (this.menu) {
      return this.menu.render();
    }
    if (this.confirmSpec) {
      return ConfirmView(this);
    }
    const colors = /** @type {Record<string, `#${string}`>} */ (theme());
    this.agentsByAddress = new Map(agents().map((agent) => [agent.address, agent]));
    this.activeSpaceId = spaces().find((space) => space.active)?.id ?? null;
    this.hasStatusAge = false;
    const folders = this.listFolders();
    /** @type {{path: string, on: boolean}[]} */
    this.shownRepos = [];
    const tree = this.prefs.grouping === "tree" ? buildTree(folders) : [];
    const rows = this.prefs.grouping === "tree"
      ? this.treeRows(tree, colors, 0)
      : folders.flatMap((folder) => this.folderBlock(folder, colors, 0));
    this.probe.want(this.shownRepos);
    return viewRoot(HerdrVscodeRunning.MOD, "Running").size_full().bg(colors.chrome).text_size(TEXT.small).text_color(colors.foreground)
      .child(this.toolbar(colors, folders, tree))
      .when(this.closeMenu, (el) => el.child(this.closeMenuRows(colors, folders)))
      .child(v_flex().id("running-body").flex_1().min_h(0).overflow_y_scrollbar()
        .when(folders.length === 0, (el) => el.child(div().p(12).text_color(colors.dim).child("Nothing running.")))
        .children(rows));
  }

  static {
    Object.assign(HerdrVscodeRunning.prototype, confirmMethods);
  }
}

export default HerdrVscodeRunning;
