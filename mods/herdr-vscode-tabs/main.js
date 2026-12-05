import { View, div, image } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { spaces, panes, focused, run, machines, openOverlay, closeOverlay, theme, window, layout, settings, checking, props, shared, setShared, nextCommand, home, readTextFile } from "herdr";
import { randomUUID } from "crypto";
import { machineMenuItems } from "./blocked-workbench-core.js";
import { ctx, contextKey, repoTop, baseName, workspace, rootFor, setActive } from "./ws.js";
import { PM_ICON, findProject, pmOf, chosenOf, allScripts, runScript } from "./scripts.js";
import { Button, Icon, FileIcon, RootIcon, TEXT, ConfirmView, viewRoot } from "./ui.js";
import { createFileEditor, editorLine, fileEditors, keptTabs, pruneFileEditors, recordEditorLocation, routeFileOpen, showInViewer, tabFileEditor, updateFileEditor, viewerValue } from "./tabs.js";
import { nativeDropIndex, resourceKey } from "./editor-tabs-core.js";
import { describeTab, tabIcon, repoColor } from "./kinds.js";
import { popupMethods, postTabs, visibleTabs } from "./popups.js";
import { loadIcons } from "./icons.js";
import { findNode, tabSizing, tabDropTarget } from "./layout-core.js";
import { logInfo, toast } from "./log.js";
import { confirmMethods } from "./actions.js";
import { nextUntitledNumber, UNTITLED_PREFIX, UNTITLED_COUNTER_KEY, CLOSE_EDITOR_KEY, CLOSE_READY_KEY, DIRTY_EDITORS_KEY, isEmptyEditorTab, closeDetail } from "./untitled-core.js";
import { featureEnabled, whenSettings, terminalsInPanel, getSetting } from "./settings.js";
import { blockedFeatureCapabilities } from "./blocked-features.js";
import { runBlockedCommand } from "./blocked-wiring-core.js";
import { editorTabs } from "./terminal-core.js";
import { timeAgo } from "./git-core.js";
import { sameLocation, stepLocation, closedPush, closedPop, closedSince, NAV_KEY, CLOSED_KEY } from "./nav-core.js";
import { symbolsOf, enclosingSymbol } from "./quickopen-core.js";
import { partialEditorGroups } from "./blocked-features.js";
import { partialFeatureWiring } from "./partial-feature-core.js";

/** @typedef {any} HostContext */
/** @typedef {any} HostElement */
/** @typedef {any} HostEvent */
/** @typedef {{ id: string, name?: string, active?: boolean, index?: number, status?: string, zoomed?: boolean, settled?: boolean, [key: string]: unknown }} Tab */
/** @typedef {{ id: string, active?: boolean, machine?: string, folder?: string, tabs?: Tab[], [key: string]: unknown }} Space */
/** @typedef {{ kind?: string, label: string, context?: string, preview?: boolean, repo?: string, file?: string, lead?: { cwd?: string } | null, value?: any, [key: string]: unknown }} TabDescription */
/** @typedef {{ [key: string]: any }} Theme */
/** @typedef {{ [key: string]: unknown, roots?: Array<{ name: string, path: string, on?: string | null }> }} Workspace */

class HerdrVscodeTabs extends View {
  /** @type {number | undefined} */
  static emptyOpenedAt;

  static MOD = "herdr-vscode-tabs";
  static SHRINK_MIN_WIDTH = 60;
  static TAB_ROW_HEIGHT = 35;
  static MAX_TAB_ROWS = 3;
  static PANELS = [["files", "Files", "file"], ["changes", "Changes", "branch"], ["ci", "CI", "ci"]];
  static VIEWER_MODS = ["herdr-vscode-files", "herdr-vscode-changes"];
  static FOLLOW_MS = 400;
  static CURSOR_KEY = "herdr-vscode-files.cursor";
  static CRUMB_SYMBOLS_MS = 5000;
  static SCRIPTS_RESCAN_MS = 15000;
  static PRUNE_MS = 5000;
  static PANEL_SETTLE_MS = 1000;
  static MRU_LIMIT = 30;
  static SWIPE_RESET_MS = 250;
  static SWIPE_FIRST_STEP = 20;
  static SWIPE_NEXT_STEP = 60;
  static SWIPE_MIN_INTERVAL_MS = 100;
  static TRAFFIC_LIGHTS_EXTRA = 64;
  static EDGE_PADDING = 10;
  static SHORT_SHA = 7;
  static MAX_SCRIPT_ROWS = 16;
  static SCRIPTS_MENU_BASE_HEIGHT = 112;
  static SCRIPTS_MENU_ROW_HEIGHT = 36;
  static MENU_ROW_HEIGHT = 28;
  static KEY_MRU = "herdr-vscode.tabs.mru";
  static KEY_CMD = "herdr-vscode.tabs.cmd";
  static KEY_KEPT = "herdr-vscode.tabs.kept";
  static KEY_PINNED = "herdr-vscode.tabs.pinned";
  static KEY_DIRTY = "herdr-vscode.dirty";
  static TRANSIENT_VIEWER_FIELDS = ["at", "opening", "line"];
  static NAV_SETTLE_MS = 1500;
  static NAV_STEPS = { back: -1, forward: 1 };

  /** @param {string} kind */
  static isFileKind(kind) {
    return kind === "preview" || kind === "diff";
  }

  static FILES_MOD = "herdr-vscode-files";

  // Double-click on the empty tab bar: a new empty buffer in Edit mode, like VS Code.
  /** @param {Space | null | undefined} space */
  static openUntitled(space) {
    const allNames = spaces().flatMap((candidate) => candidate.tabs.map((tab) => tab.name));
    const counter = /** @type {unknown} */ (shared(UNTITLED_COUNTER_KEY));
    const number = nextUntitledNumber(allNames, typeof counter === "number" ? counter : 0);
    setShared(UNTITLED_COUNTER_KEY, number);
    const name = `${UNTITLED_PREFIX}${number}`;
    const context = ctx();
    const folder = context.root?.path ?? context.cwd ?? space?.folder ?? home();
    const id = randomUUID();
    void createFileEditor("tab.new", { space: space?.id, name }, { space: space?.id, untitled: { id, name, folder } });
  }

  static EMPTY_MOD = "herdr-vscode-empty";
  static EMPTY_SETTLE_MS = 1500;

  /** @param {Tab} tab */
  static isEmptyTab(tab) {
    return isEmptyEditorTab(tab.id, /** @type {any} */ (panes()), HerdrVscodeTabs.EMPTY_MOD);
  }

  /** @param {Tab} tab */
  static runsProgram(tab) {
    return panes().some((pane) => pane.tab === tab.id && pane.terminal && (pane.program?.agent || !pane.program?.shell));
  }

  /** @param {Tab} tab */
  static spaceOf(tab) {
    return /** @type {Space[]} */ (/** @type {unknown} */ (spaces())).find((space) => (space.tabs ?? []).some((candidate) => candidate.id === tab.id));
  }

  // Closing the last tab keeps the space: the empty editor takes its place (a running program still asks).
  /** @param {Tab} tab */
  static keepSpace(tab) {
    const space = HerdrVscodeTabs.spaceOf(tab);
    const others = (space?.tabs ?? []).filter((candidate) => candidate.id !== tab.id);
    if (!space || others.length > 0 || HerdrVscodeTabs.runsProgram(tab)) {
      return;
    }
    /** @type {number | undefined} */
    HerdrVscodeTabs.emptyOpenedAt = Date.now();
    run("tab.new", { space: space.id, name: "Welcome", mod: HerdrVscodeTabs.EMPTY_MOD });
  }

  // The empty editor leaves as soon as anything else opens in its space.
  static closeStaleEmpty() {
    if (Date.now() - (HerdrVscodeTabs.emptyOpenedAt ?? 0) < HerdrVscodeTabs.EMPTY_SETTLE_MS) {
      return;
    }
    for (const space of spaces()) {
      const tabs = terminalsInPanel() ? editorTabs(space, panes()) : space.tabs ?? [];
      const empties = tabs.filter((tab) => HerdrVscodeTabs.isEmptyTab(tab));
      if (empties.length > 0 && empties.length < tabs.length) {
        empties.forEach((tab) => {
          logInfo(HerdrVscodeTabs.MOD, "tab.close", closeDetail(tab, /** @type {any} */ (panes()), "stale empty editor"));
          run("tab.close", { id: tab.id, confirmed: true });
        });
      }
    }
  }

  /** @param {Tab} tab */
  static dirtyPane(tab) {
    const dirty = /** @type {Record<string, string>} */ (shared(DIRTY_EDITORS_KEY) ?? {});
    return panes().find((pane) => pane.tab === tab.id && pane.mod === HerdrVscodeTabs.FILES_MOD && dirty[pane.pane]);
  }

  /** @param {Tab} tab @param {string} [reason] */
  static closeTab(tab, reason = "close") {
    const pane = HerdrVscodeTabs.dirtyPane(tab);
    if (!pane) {
      HerdrVscodeTabs.keepSpace(tab);
      logInfo(HerdrVscodeTabs.MOD, "tab.close", closeDetail(tab, /** @type {any} */ (panes()), reason));
      run("tab.close", { id: tab.id });
      return;
    }
    const dirty = /** @type {Record<string, string>} */ (shared(DIRTY_EDITORS_KEY) ?? {});
    const request = { tab: tab.id, pane: pane.pane, key: dirty[pane.pane], name: tab.name, reason };
    openOverlay({ mod: HerdrVscodeTabs.MOD, kind: "dialog", width: 470, height: 150, props: { dirtyClose: request } });
  }

  // View: Split Editor Right / Down (WB-06): a file opens again in the new group, beside the
  // first; any other tab splits off a new terminal (Herdr panes are the editor groups).
  /** @param {"right" | "down"} direction */
  static splitEditor(direction) {
    const space = HerdrVscodeTabs.activeSpace();
    const tab = space?.tabs?.find((candidate) => candidate.active);
    const described = tab ? describeTab(/** @type {any} */ (tab), space.id) : null;
    const value = described?.value;
    const rel = value?.rel ?? value?.path;
    if (described?.kind === "preview" && value?.root && rel) {
      void createFileEditor("pane.split", { direction }, { space: space.id, fixed: true, file: { root: value.root, on: value.on ?? null, rel } });
      return;
    }
    run("pane.split", { direction });
  }

  static moveEditorGroup(direction) {
    const prepared = partialFeatureWiring("WB-06", partialEditorGroups());
    if (prepared.apply) {
      prepared.apply({ direction, target: focused()?.pane });
      return;
    }
    const target = focused()?.pane;
    if (!target) {
      return;
    }
    if (direction === "swapLeft" || direction === "swapRight") {
      run("pane.swap", { pane: target, direction: direction === "swapLeft" ? "left" : "right" });
      return;
    }
    run("pane.go", { direction });
  }

  /** G52: open the visible editor tab at 1-based index n (9 opens the last one). @param {Space | undefined} space @param {number} n */
  static openEditorAt(space, n) {
    const tabs = visibleTabs(space);
    const tab = n === 9 ? tabs.at(-1) : tabs[n - 1];
    if (tab) {
      run("tab.select", { id: tab.id });
    }
  }

  /** G52: step to the next (1) or previous (-1) visible editor tab, wrapping at the ends. @param {Space | undefined} space @param {number} step */
  static stepEditor(space, step) {
    const tabs = visibleTabs(space);
    const index = tabs.findIndex((candidate) => candidate.active);
    if (index < 0) {
      return;
    }
    const tab = tabs[(index + step + tabs.length) % tabs.length];
    run("tab.select", { id: tab.id });
  }

  static activeSpace() {
    return /** @type {Space | undefined} */ (/** @type {unknown} */ (spaces().find((s) => s.active)));
  }

  /** @param {any} given @param {HostContext} cx */
  init(given, cx) {
    const options = props() ?? given ?? {};
    whenSettings(cx);
    if (options.dirtyClose) {
      this.dirtyClose = options.dirtyClose;
      this.confirmFocus = cx.focus_handle();
      this.confirmFocus.focus();
      return;
    }
    if (options.confirm) {
      this.confirmSpec = options.confirm;
      this.confirmFocus = cx.focus_handle();
      this.confirmFocus.focus();
      return;
    }
    loadIcons(/** @type {any} */ (this), cx);
    if (options.menu) {
      this.menu = options.menu;
      return;
    }
    if (options.breadcrumbs) {
      this.crumbs = true;
      if (!checking()) {
        cx.timer.every(HerdrVscodeTabs.FOLLOW_MS, (/** @type {any} */ cx) => cx.notify());
      }
      return;
    }
    if (options.list || options.overlay) {
      this.listFocus = cx.focus_handle();
      // mod.open:herdr-vscode-tabs (a key) opens the switcher.
      /** @type {any} */ (this).initList(options.list ? options : { list: { mode: "switch" } });
      return;
    }
    this.initBar(options, cx);
  }

  /** @param {any} options @param {HostContext} cx */
  initBar(options, cx) {
    this.style = options.style === "vscode" ? "vscode" : "pill";
    this.pressed = null;
    this.dropOver = /** @type {number|null} */ (null);
    this.dropSide = /** @type {"before"|"after"|null} */ (null);
    this.project = null;
    this.scroll = ScrollHandle.new();
    this.tops = new Map();
    this.swipe = { acc: 0, steps: 0, at: 0, last: 0 };
    try {
      this.panels = JSON.parse(localStorage.getItem("panels") ?? "{}") ?? {};
    } catch {
      this.panels = {};
    }
    if (checking()) {
      return;
    }
    /** @type {any} */ (this).cmdSeen = /** @type {any} */ (/** @type {{ id?: string } | null} */ (shared(HerdrVscodeTabs.KEY_CMD))?.id ?? null);
    cx.timer.every(HerdrVscodeTabs.FOLLOW_MS, (/** @type {any} */ cx) => this.follow(cx));
    cx.timer.every(HerdrVscodeTabs.SCRIPTS_RESCAN_MS, (/** @type {any} */ cx) => {
      if (featureEnabled("scripts")) {
        /** @type {any} */ (this).scriptsKey = /** @type {any} */ (null);
        this.detectScripts(cx);
      }
    });
    cx.spawn(async (/** @type {any} */ cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "switch") {
          this.openSwitcher();
        }
        if (command === "list") {
          this.openList();
        }
        if (command === "splitright" || command === "splitdown") {
          const blocked = blockedFeatureCapabilities();
          if (blocked.workbench) {
            runBlockedCommand(blocked, { command: "view.splitEditorGroup", groupId: HerdrVscodeTabs.activeSpace()?.id ?? "", side: command === "splitright" ? "right" : "down" });
          } else {
            HerdrVscodeTabs.splitEditor(command === "splitright" ? "right" : "down");
          }
        }
        const groupDirections = { groupLeft: "left", groupRight: "right", groupUp: "up", groupDown: "down", swapGroupLeft: "swapLeft", swapGroupRight: "swapRight" };
        if (Object.hasOwn(groupDirections, command)) {
          HerdrVscodeTabs.moveEditorGroup(groupDirections[command]);
        }
        if (command === "untitled") {
          HerdrVscodeTabs.openUntitled(HerdrVscodeTabs.activeSpace());
        }
        if (Object.hasOwn(HerdrVscodeTabs.NAV_STEPS, command)) {
          this.go(/** @type {Record<string, number>} */ (HerdrVscodeTabs.NAV_STEPS)[command]);
        }
        if (command === "back") {
          this.go(-1);
        }
        if (command === "forward") {
          this.go(1);
        }
        if (command === "reopenClosed") {
          this.reopenClosed();
        }
        if (command === "closeAll" || command === "closeSaved") {
          /** @type {any} */ (this).closeTabs(visibleTabs(HerdrVscodeTabs.activeSpace()), `command ${command}`, command === "closeSaved");
        }
        const openIndex = /^openEditor([1-9])$/.exec(command);
        if (openIndex) {
          HerdrVscodeTabs.openEditorAt(HerdrVscodeTabs.activeSpace(), Number(openIndex[1]));
        }
        if (command === "nextEditor") {
          HerdrVscodeTabs.stepEditor(HerdrVscodeTabs.activeSpace(), 1);
        }
        if (command === "prevEditor") {
          HerdrVscodeTabs.stepEditor(HerdrVscodeTabs.activeSpace(), -1);
        }
        // A terminal in the bottom panel has the keyboard: ⌘W closes no editor tab.
        const inPanelTerminal = Boolean(focused()?.terminal) && !focused()?.pane;
        if (command === "close" && !inPanelTerminal) {
          const tab = HerdrVscodeTabs.activeSpace()?.tabs?.find((candidate) => candidate.active);
          if (tab) {
            HerdrVscodeTabs.closeTab(tab, "command close");
          }
        }
        cx.notify();
      }
    });
  }

  /** @param {HostContext} cx */
  follow(cx) {
    const ready = /** @type {{tab: string, reason: string}|null} */ (shared(CLOSE_READY_KEY));
    if (ready) {
      setShared(CLOSE_READY_KEY, null);
      const tab = spaces().flatMap((space) => space.tabs).find((tab) => tab.id === ready.tab);
      if (tab) {
        HerdrVscodeTabs.closeTab(/** @type {Tab} */ ({ ...tab }), ready.reason);
      }
    }
    this.detectScripts(cx);
    this.recordRecentTab();
    this.recordNav();
    this.recordClosed();
    this.applyPostedCommand();
    this.pruneClosedTabs();
    HerdrVscodeTabs.closeStaleEmpty();
  }

  recordRecentTab() {
    const space = /** @type {Space | null} */ (/** @type {unknown} */ (HerdrVscodeTabs.activeSpace()));
    const tab = space?.tabs?.find((t) => t.active)?.id;
    if (!space || !tab) {
      return;
    }
    const mru = /** @type {{ [spaceId: string]: string[] }} */ (shared(HerdrVscodeTabs.KEY_MRU) ?? {});
    if (mru[space.id]?.[0] === tab) {
      return;
    }
    const order = [tab, ...(mru[space.id] ?? []).filter((id) => id !== tab)].slice(0, HerdrVscodeTabs.MRU_LIMIT);
    setShared(HerdrVscodeTabs.KEY_MRU, { ...mru, [space.id]: order });
  }

  // Go Back / Go Forward history per space (shared "herdr-vscode.nav"); the title bar's arrows run these commands too.
  recordNav() {
    const space = HerdrVscodeTabs.activeSpace();
    const tab = space?.tabs?.find((t) => t.active)?.id;
    if (!space || !tab) {
      return;
    }
    const pane = focused()?.pane;
    const editor = pane && fileEditors()[pane];
    const key = editor && !editor.isolated && resourceKey(editor.value);
    if (pane && !editor && panes().some((candidate) => candidate.pane === pane && candidate.mod === HerdrVscodeTabs.FILES_MOD)) {
      return;
    }
    const line = editorLine(editor);
    if (key && line === null && editor.request) {
      return;
    }
    const location = key ? { tab, pane, key, value: editor.value, name: space.tabs.find((t) => t.id === tab)?.name, line: line ?? 1 } : { tab };
    if (this.going && Date.now() < this.going.until && !sameLocation(this.going.location, location)) {
      return;
    }
    this.going = null;
    recordEditorLocation(space.id, location);
  }

  /** @param {number} step */
  go(step) {
    const space = HerdrVscodeTabs.activeSpace();
    const all = /** @type {Record<string, any>} */ (shared(NAV_KEY) ?? {});
    const history = space && all[space.id];
    const next = history && stepLocation(history, step, new Set((space.tabs ?? []).map((t) => t.id)));
    if (!space || !next) {
      return;
    }
    const location = next.list[next.at];
    setShared(NAV_KEY, { ...all, [space.id]: next });
    this.going = { location, until: Date.now() + HerdrVscodeTabs.NAV_SETTLE_MS };
    if (location.value) {
      const value = { ...location.value, line: location.line ?? 1 };
      const name = location.name ?? baseName(value.rel);
      const editor = fileEditors()[location.pane];
      if (editor && resourceKey(editor.value) === location.key && panes().some((pane) => pane.pane === location.pane && pane.tab === location.tab)) {
        routeFileOpen(editor, { value, name, line: value.line, id: randomUUID(), history: true }, false);
      } else {
        void showInViewer(HerdrVscodeTabs.FILES_MOD, value, name, { space: space.id, history: true });
      }
    } else {
      run("tab.select", { id: location.tab });
    }
  }

  // Remembers every open file tab; one gone from every space goes on the closed-editor stack (shared "herdr-vscode.tabs.closed").
  recordClosed() {
    /** @type {Map<string, any>} */
    const open = new Map();
    const live = new Set();
    for (const space of spaces()) {
      for (const tab of space.tabs ?? []) {
        live.add(tab.id);
        const described = describeTab(tab, space.id);
        const editor = tabFileEditor(tab.id);
        const value = editor?.value;
        if (described.mod === HerdrVscodeTabs.FILES_MOD && !editor?.isolated && resourceKey(value)) {
          open.set(tab.id, { space: space.id, name: tab.name, value: { root: value.root, on: value.on ?? null, rel: value.rel }, line: editorLine(editor) });
        }
      }
    }
    const closed = this.openFiles ? closedSince(this.openFiles, live) : [];
    if (closed.length > 0) {
      setShared(CLOSED_KEY, closed.reduce((stack, entry) => closedPush(stack, entry), /** @type {any[]} */ (shared(CLOSED_KEY) ?? [])));
    }
    this.openFiles = open;
  }

  // View: Reopen Closed Editor (⌘⇧T): the last closed file comes back in its own tab, at its line.
  reopenClosed() {
    const { entry, stack } = closedPop(/** @type {any[]} */ (shared(CLOSED_KEY) ?? []));
    if (!entry) {
      return;
    }
    setShared(CLOSED_KEY, stack);
    const space = spaces().find((s) => s.id === entry.space) ?? HerdrVscodeTabs.activeSpace();
    if (!space) {
      return;
    }
    logInfo(HerdrVscodeTabs.MOD, "reopen closed editor", `${entry.value.root}/${entry.value.rel}`);
    void showInViewer(HerdrVscodeTabs.FILES_MOD, { ...entry.value, line: entry.line }, entry.name, { space: space.id, keep: true });
  }

  applyPostedCommand() {
    const posted = /** @type {{ id?: string, cmd?: "keep" | "pin" | "unpin" | "close", tab?: string } | null} */ (shared(HerdrVscodeTabs.KEY_CMD));
    if (!posted?.id || posted.id === /** @type {any} */ (this).cmdSeen) {
      return;
    }
    /** @type {any} */ (this).cmdSeen = posted.id;
    if (posted.cmd === "keep") {
      this.keep(posted.tab);
    }
    if (posted.cmd === "pin") {
      this.pin(posted.tab, true);
    }
    if (posted.cmd === "unpin") {
      this.pin(posted.tab, false);
    }
    // Open Editors (herdr-vscode-files) closes a tab through the same unsaved-file check.
    if (posted.cmd === "close") {
      const tab = HerdrVscodeTabs.activeSpace()?.tabs?.find((candidate) => candidate.id === posted.tab);
      if (tab) {
        HerdrVscodeTabs.closeTab(tab, "open editors");
      }
    }
  }

  pruneClosedTabs() {
    if (this.pruneAt && Date.now() - this.pruneAt <= HerdrVscodeTabs.PRUNE_MS) {
      return;
    }
    this.pruneAt = Date.now();
    pruneFileEditors();
    const live = new Set(spaces().flatMap((s) => (s.tabs ?? []).map((t) => t.id)));
    for (const key of [HerdrVscodeTabs.KEY_KEPT, HerdrVscodeTabs.KEY_PINNED]) {
      const map = /** @type {{ [id: string]: unknown }} */ (shared(key) ?? {});
      const kept = Object.fromEntries(Object.entries(map).filter(([id]) => live.has(id)));
      if (Object.keys(kept).length !== Object.keys(map).length) {
        setShared(key, kept);
      }
    }
    const livePanes = new Set(panes().map((pane) => pane.pane));
    const dirty = /** @type {Record<string, string>} */ (shared(DIRTY_EDITORS_KEY) ?? {});
    const liveDirty = Object.fromEntries(Object.entries(dirty).filter(([pane]) => livePanes.has(pane)));
    if (Object.keys(liveDirty).length !== Object.keys(dirty).length) {
      setShared(DIRTY_EDITORS_KEY, liveDirty);
    }
  }

  // The preview's copy (herdr-vscode-files / herdr-vscode-changes) follows herdr-vscode.tabs.kept from then on; the next file opened gets a fresh preview.
  /** @param {string} tabId */
  keep(tabId) {
    const space = HerdrVscodeTabs.activeSpace();
    const pane = panes().find((p) => p.tab === tabId && HerdrVscodeTabs.VIEWER_MODS.includes(p.mod));
    if (!space || !pane || keptTabs()[tabId]) {
      return;
    }
    const value = viewerValue(pane.mod, space.id);
    if (pane.mod === HerdrVscodeTabs.FILES_MOD) {
      const editor = tabFileEditor(tabId);
      if (editor?.preview) {
        updateFileEditor(editor.pane, { preview: false });
      }
      return;
    }
    if (!value) {
      return;
    }
    const rest = { ...value };
    for (const field of HerdrVscodeTabs.TRANSIENT_VIEWER_FIELDS) {
      delete rest[field];
    }
    const kept = /** @type {{ [tabId: string]: any }} */ (keptTabs());
    setShared(HerdrVscodeTabs.KEY_KEPT, { ...kept, [tabId]: { mod: pane.mod, value: rest } });
  }

  // The first position after the space's pinned tabs once `tabId` is taken out of the space.
  /** @param {{ tabs?: { id: string, index?: number }[] } | undefined} space @param {string} tabId @param {{ [tabId: string]: unknown }} pinned */
  static firstUnpinnedIndex(space, tabId, pinned) {
    const tabs = space?.tabs ?? [];
    const movingIndex = tabs.find((t) => t.id === tabId)?.index ?? Infinity;
    const pinnedIndexes = tabs
      .filter((t) => t.id !== tabId && pinned[t.id])
      .map((t) => (t.index ?? 0) > movingIndex ? (t.index ?? 0) - 1 : t.index ?? 0);
    return Math.max(0, ...pinnedIndexes) + 1;
  }

  /** @param {string} tabId @param {boolean} on */
  pin(tabId, on) {
    const pinned = /** @type {{ [tabId: string]: boolean }} */ ({ ...(/** @type {any} */ (shared(HerdrVscodeTabs.KEY_PINNED))) });
    if (on) {
      const space = spaces().find((s) => (s.tabs ?? []).some((t) => t.id === tabId));
      const tab = space?.tabs?.find((t) => t.id === tabId);
      const firstUnpinned = HerdrVscodeTabs.firstUnpinnedIndex(space, tabId, pinned);
      pinned[tabId] = true;
      if (tab && tab.index > firstUnpinned) {
        run("tab.move", { id: tabId, index: firstUnpinned });
      }
    } else {
      delete pinned[tabId];
    }
    setShared(HerdrVscodeTabs.KEY_PINNED, pinned);
  }

  openSwitcher() {
    openOverlay({ mod: HerdrVscodeTabs.MOD, kind: "dialog", width: 520, height: 420, props: { list: { mode: "switch" } } });
  }

  openList() {
    openOverlay({ mod: HerdrVscodeTabs.MOD, kind: "popup", width: 420, height: 420, props: { list: { mode: "list" } } });
  }

  // One wheel notch, or a short swipe, moves one tab; further steps need a longer swipe.
  /** @param {HostEvent} event */
  wheel(event) {
    if (event.delta_lines) {
      if (event.delta_lines.y) {
        run(event.delta_lines.y > 0 ? "tab.prev" : "tab.next");
      }
      return;
    }
    const swipe = this.swipe;
    const now = Date.now();
    if (event.touch_phase === "started" || now - swipe.at > HerdrVscodeTabs.SWIPE_RESET_MS || event.delta.y * swipe.acc < 0) {
      Object.assign(swipe, { acc: 0, steps: 0 });
    }
    swipe.at = now;
    swipe.acc += event.delta.y;
    const need = swipe.steps ? HerdrVscodeTabs.SWIPE_NEXT_STEP : HerdrVscodeTabs.SWIPE_FIRST_STEP;
    if (Math.abs(swipe.acc) < need || now - swipe.last < HerdrVscodeTabs.SWIPE_MIN_INTERVAL_MS) {
      return;
    }
    swipe.acc -= Math.sign(swipe.acc) * need;
    swipe.steps++;
    swipe.last = now;
    run(event.delta.y > 0 ? "tab.prev" : "tab.next");
  }

  // The right-panel buttons remember each space's open panel.
  /** @param {any} space @param {any} panel @param {any} body */
  syncPanel(space, panel, body) {
    if (!space || !panel) {
      return;
    }
    const now = panel.hidden ? null : body?.active ?? null;
    if (space.id !== this.space && this.restorePanel(space, now)) {
      return;
    }
    if (this.pending) {
      if (this.pending.want !== now && Date.now() < this.pending.until) {
        return;
      }
      this.pending = null;
    }
    if (this.panels[space.id] === now) {
      return;
    }
    this.panels[space.id] = now;
    localStorage.setItem("panels", JSON.stringify(this.panels));
  }

  // Returns true while a restore is in flight, so the stale panel state isn't recorded.
  /** @param {any} space @param {any} now */
  restorePanel(space, now) {
    const first = this.space === undefined;
    this.space = space.id;
    this.pending = null;
    if (first && !(space.id in this.panels)) {
      return false;
    }
    const stored = this.panels[space.id] ?? null;
    const want = HerdrVscodeTabs.PANELS.some(([id]) => id === stored) ? stored : null;
    if (want === now) {
      return false;
    }
    this.pending = { want, until: Date.now() + HerdrVscodeTabs.PANEL_SETTLE_MS };
    if (want) {
      this.showPanel(want);
    } else {
      run("layout.hide", { id: "panel" });
    }
    return true;
  }

  /** @param {string} id */
  showPanel(id) {
    run("layout.select", { stack: "panel-body", child: id });
    run("layout.show", { id: "panel" });
  }

  /** @param {HostContext} cx */
  openGraph(cx) {
    const context = ctx();
    if (!context.cwd) {
      return toast("herdr-vscode-tabs", { title: "No repo to graph", body: "Pick a repo in the Explorer, or focus a terminal inside one." });
    }
    cx.spawn(async () => {
      const top = await repoTop(this.tops, context.cwd, context.on);
      if (!top) {
        return toast("herdr-vscode-tabs", { title: "Not a git repository", body: context.cwd });
      }
      showInViewer("herdr-vscode-graph", { root: top, on: context.on ?? null }, `Graph · ${baseName(top)}`);
    });
  }

  /** @param {HostContext} cx */
  detectScripts(cx) {
    const context = ctx();
    const key = contextKey(context);
    if (key === /** @type {any} */ (this).scriptsKey || this.scanning) {
      return;
    }
    /** @type {any} */ (this).scriptsKey = /** @type {any} */ (key);
    this.scanning = true;
    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        const top = context.cwd ? await repoTop(this.tops, context.cwd, context.on) : null;
        const followsFocus = context.source === "focus" || context.source === "repo";
        const start = followsFocus ? context.cwd : top ?? context.cwd;
        const project = start ? await findProject(start, context.on) : null;
        if (JSON.stringify(project) !== JSON.stringify(this.project)) {
          this.project = project;
          cx.notify();
        }
      } finally {
        this.scanning = false;
      }
    });
  }

  /** @param {any} t @param {any} stop */
  scriptsControl(t, stop) {
    const project = this.project;
    if (!project) {
      return null;
    }
    const chosen = chosenOf(project);
    const manager = pmOf(project);
    const scriptCount = allScripts(project).length;
    const rows = Math.min(HerdrVscodeTabs.MAX_SCRIPT_ROWS, scriptCount + project.groups.length);
    const menuHeight = HerdrVscodeTabs.SCRIPTS_MENU_BASE_HEIGHT + rows * HerdrVscodeTabs.SCRIPTS_MENU_ROW_HEIGHT;
    return h_flex().flex_none().items_center()
      .child(h_flex().id("sc-pick").h(24).max_w(150).px(7).gap(5).items_center().rounded_l(5).border_1().border_color(t.border).bg(t.background)
        .cursor_pointer().hover((s) => s.bg(t.hover)).tooltip(`${project.name}: ${scriptCount} scripts · ${manager}\n${manager} run ${chosen.s.name}\n${chosen.s.cmd}`)
        .on_mouse_down("left", stop)
        .on_click(() => openOverlay({ mod: "herdr-vscode-scripts", kind: "popup", width: 420, height: menuHeight, props: { menu: { project } } }))
        .child(image(PM_ICON(manager)).size(13).flex_none())
        .child(div().truncate().text_size(12).text_color(t.foreground).child(chosen.s.name))
        .child(Icon("chevron-down", 11).text_color(t.dim)))
      .child(div().id("sc-run").h(24).w(26).flex().items_center().justify_center().rounded_r(5).border_1().border_color(t.border).bg(t.background)
        .text_color(t.ansi2).cursor_pointer().hover((s) => s.bg(t.hover)).tooltip(`Run ${chosen.s.name} in a new tab`)
        .on_mouse_down("left", stop).on_click(() => runScript(project, chosen))
        .child(Icon("play", 11)));
  }

  /** @param {any} described */
  static tabFile(described) {
    const value = described.value;
    const rel = value?.rel ?? value?.path;
    return value?.root && rel ? `${value.root}/${rel}` : null;
  }

  /** @param {any} t @param {any} tab */
  static statusMark(t, tab) {
    if (tab.status === "working") {
      return Icon("spinner", 12).text_color(t.working).spin(900);
    }
    if (tab.status === "blocked" || tab.status === "done") {
      return div().size(7).rounded(4).bg(t[tab.status]);
    }
    return null;
  }

  /** @param {any} described @param {any} pinned @param {any} italic @param {number | null | undefined} changedAt */
  static tabTooltip(described, pinned, italic, changedAt) {
    let hint = "";
    if (pinned) {
      hint = "pinned";
    } else if (italic) {
      hint = "preview: double-click to keep";
    }
    const age = changedAt ? timeAgo(changedAt) : null;
    const changed = age === null ? "" : age === "now" ? "changed just now" : `changed ${age} ago`;
    return [described.label, described.context, changed, hint].filter(Boolean).join("\n");
  }

  /** @param {any} event @param {any} cx @param {any} tab @param {any} index @param {any} italic */
  pressTab(event, cx, tab, index, italic) {
    cx.stop_propagation();
    this.pressed = index;
    if (event.click_count !== 2) {
      return;
    }
    if (italic) {
      postTabs({ cmd: "keep", tab: tab.id });
    } else {
      run("tab.rename", { id: tab.id });
    }
  }

  /** @param {any} tab @param {number} index @param {any} shown */
  releaseTab(tab, index, shown) {
    const from = this.pressed;
    const over = this.dropOver ?? index;
    const target = tabDropTarget(from, over, this.dropSide ?? "before");
    this.pressed = null;
    this.dropOver = null;
    this.dropSide = null;
    if (target) {
      const moving = shown[from];
      const pinned = /** @type {{ [tabId: string]: unknown }} */ (shared(HerdrVscodeTabs.KEY_PINNED) ?? {});
      const space = HerdrVscodeTabs.activeSpace();
      const anchor = shown[over];
      const native = moving && anchor && nativeDropIndex((space?.tabs ?? []).map((entry) => entry.id), moving.id, anchor.id, target.side);
      if (native != null) {
        const lowest = pinned[moving.id] ? 1 : HerdrVscodeTabs.firstUnpinnedIndex(space, moving.id, pinned);
        run("tab.move", { id: moving.id, index: Math.max(native, lowest) });
      }
    } else {
      run("tab.select", { id: tab.id });
    }
  }

  /** @param {any} tabId @param {any} hovering @param {any} cx @param {number} index */
  hoverTab(tabId, hovering, cx, index) {
    if (hovering) {
      this.hovered = tabId;
      this.dropOver = this.pressed === null || this.pressed === undefined ? null : index;
      this.dropSide = this.dropOver === null ? null : "before";
    } else if (this.hovered === tabId) {
      this.hovered = null;
    }
    cx.notify();
  }

  /** @param {any} event @param {any} cx @param {number} index */
  moveOverTab(event, cx, index) {
    if (this.pressed === null || this.pressed === undefined || !event?.bounds) {
      return;
    }
    const side = event.local_position.x < event.bounds.size.width / 2 ? "before" : "after";
    if (this.dropOver !== index || this.dropSide !== side) {
      this.dropOver = index;
      this.dropSide = side;
      cx.notify();
    }
  }

  /** @param {any} el @param {any} t @param {any} tab @param {any} pinned */
  styleTab(el, t, tab, pinned) {
    if (this.style === "vscode") {
      return el.h(HerdrVscodeTabs.TAB_ROW_HEIGHT - 1).pl(HerdrVscodeTabs.EDGE_PADDING).pr(pinned ? 10 : 6).relative().border_r(1).border_color(t.border)
        .bg(tab.active ? t.background : t.chrome).text_color(tab.active ? t.foreground : t.muted)
        .when(!tab.active, (/** @type {any} */ inner) => inner.hover((/** @type {any} */ s) => s.bg(t.hover)));
    }
    return el.h(29).px(10).rounded(7).border(1).border_color(tab.active ? t.border : t.chrome).bg(tab.active ? t.raised : t.chrome)
      .text_color(tab.active ? t.foreground : t.muted).hover((/** @type {any} */ s) => s.bg(t.hover));
  }

  /** @param {any} t @param {any} tab @param {any} stop @param {{ showClose: any, dirty: any, status: any }} state */
  tabTrailing(t, tab, stop, { showClose, dirty, status }) {
    if (showClose) {
      return div().id(`close-${tab.id}`).size(18).flex().items_center().justify_center().rounded(4).text_color(t.dim)
        .hover((/** @type {any} */ s) => s.bg(t.hover).text_color(t.foreground))
        .on_mouse_down("left", stop).on_click((/** @type {any} */ _e, /** @type {any} */ cx) => { cx.stop_propagation(); HerdrVscodeTabs.closeTab(tab, "tab close button"); })
        .child(Icon("x", 12));
    }
    if (dirty) {
      return div().size(8).rounded(4).bg(t.foreground);
    }
    return status ?? div();
  }

  /** @param {any} t @param {any} tab @param {any} index @param {any} shown @param {any} active @param {any} space @param {any} stop */
  tabEl(t, tab, index, shown, active, space, stop) {
    const described = describeTab(tab, space.id);
    const pinned = Boolean(/** @type {{ [key: string]: unknown }} */ (shared(HerdrVscodeTabs.KEY_PINNED) ?? {})[tab.id]);
    const italic = HerdrVscodeTabs.isFileKind(described.kind) && described.preview;
    const color = repoColor(described.repo, t);
    const file = HerdrVscodeTabs.tabFile(described);
    const dirty = Boolean(HerdrVscodeTabs.dirtyPane(tab) || (file && /** @type {{ [key: string]: unknown }} */ (shared(HerdrVscodeTabs.KEY_DIRTY) ?? {})[file]));
    const showClose = !pinned && (this.hovered === tab.id || (tab.active && !dirty));
    const status = HerdrVscodeTabs.statusMark(t, tab);
    const sizing = tabSizing(getSetting("tabs", "sizing", "fit"));
    const el = h_flex().id(`tab-${tab.id}`).items_center().gap(6).text_size(12.8)
      .when(!sizing.shrink, (/** @type {any} */ inner) => inner.flex_none())
      .when(sizing.shrink, (/** @type {any} */ inner) => inner.flex_shrink_1().min_w(HerdrVscodeTabs.SHRINK_MIN_WIDTH))
      .when(Boolean(sizing.width) && !pinned, (/** @type {any} */ inner) => inner.w(/** @type {number} */ (sizing.width)))
      .when(index <= active, (/** @type {any} */ inner) => inner.on_size_change((/** @type {any} */ _s, /** @type {any} */ cx) => { this.scroll.scroll_to_item(active); cx.notify(); }))
      .tooltip(HerdrVscodeTabs.tabTooltip(described, pinned, italic, tab.changed_at))
      .on_hover((/** @type {any} */ hovering, /** @type {any} */ cx) => this.hoverTab(tab.id, hovering, cx, index))
      .on_mouse_move((/** @type {any} */ event, /** @type {any} */ cx) => this.moveOverTab(event, cx, index))
      .on_mouse_down("left", (/** @type {any} */ event, /** @type {any} */ cx) => this.pressTab(event, cx, tab, index, italic))
      .on_mouse_up("left", () => this.releaseTab(tab, index, shown))
      .on_mouse_down("right", (/** @type {any} */ _e, /** @type {any} */ cx) => {
        cx.stop_propagation();
        openOverlay({ mod: HerdrVscodeTabs.MOD, kind: "popup", width: 240, height: 340 + machineMenuItems(machines()).length * HerdrVscodeTabs.MENU_ROW_HEIGHT, props: { menu: { tab: tab.id, preview: italic } } });
      });
    // WB-08: while a tab is dragged, an accent bar marks where it lands.
    const dropSide = this.dropOver === index ? tabDropTarget(this.pressed, index, this.dropSide)?.side ?? null : null;
    this.styleTab(el, t, tab, pinned)
      .when(Boolean(dropSide), (/** @type {any} */ inner) => inner.relative().child(div().absolute().top_0().bottom_0().w(2).bg(t.accent)
        .when(dropSide === "before", (/** @type {any} */ bar) => bar.left_0()).when(dropSide === "after", (/** @type {any} */ bar) => bar.right_0())))
      .when(Boolean(color) && !pinned, (/** @type {any} */ inner) => inner.child(div().w(3).h(14).flex_none().rounded(2).bg(color)))
      .child(tabIcon(described, /** @type {any} */ (this).icons, 14));
    if (pinned) {
      return el.when(Boolean(status), (/** @type {any} */ inner) => inner.child(status));
    }
    return el
      .child(div().max_w(sizing.labelMax).min_w(0).flex_shrink_1().truncate().when(italic, (/** @type {any} */ inner) => inner.italic()).child(tab.zoomed ? `${described.label} Z` : described.label))
      .when(Boolean(described.context) && described.context !== described.label,
        (/** @type {any} */ inner) => inner.child(div().max_w(140).truncate().text_size(11.5).text_color(t.dim).child(described.context)))
      .child(div().w(18).flex_none().flex().items_center().justify_center()
        .child(this.tabTrailing(t, tab, stop, { showClose, dirty, status })));
  }

  // Root path, folder parts and file of the active tab, or null when there's nothing to show.
  /** @param {any} described @param {any} roots */
  static crumbPath(described, roots) {
    if (HerdrVscodeTabs.isFileKind(described.kind) && described.value?.root) {
      return { rootPath: described.value.root, parts: (described.file ?? "").split("/").filter(Boolean), fileIcon: described.file };
    }
    const cwd = described.lead?.cwd;
    if (!cwd) {
      return null;
    }
    const root = rootFor(cwd, roots);
    if (root) {
      return { rootPath: root.path, parts: cwd.slice(root.path.length).split("/").filter(Boolean), fileIcon: null };
    }
    return { rootPath: null, parts: cwd.replace(home(), "~").split("/").filter(Boolean), fileIcon: null };
  }

  /** @param {any} t @param {any} id @param {any} label @param {{ icon?: any, tip?: any, onClick?: any, last?: any }} [options] */
  static crumb(t, id, label, { icon, tip, onClick, last } = {}) {
    return h_flex().id(id).h(20).px(3).gap(4).flex_none().items_center().rounded(4)
      .text_color(last ? t.foreground : t.muted).when(Boolean(tip), (/** @type {any} */ el) => el.tooltip(tip))
      .when(Boolean(onClick), (/** @type {any} */ el) => el.cursor_pointer().hover((/** @type {any} */ s) => s.bg(t.hover).text_color(t.foreground)).on_click((/** @type {any} */ _e, /** @type {any} */ cx) => { onClick(); cx.notify(); }))
      .when(Boolean(icon), (/** @type {any} */ el) => el.child(icon)).child(div().max_w(220).truncate().child(label));
  }

  /** @param {any} root @param {any} roots */
  static revealRoot(root, roots) {
    if (roots.some((/** @type {any} */ candidate) => candidate.path === root.path)) {
      setActive(root, "pick");
    }
    run("layout.select", { stack: "sidebar-views", child: "explorer" });
    run("layout.show", { id: "sidebar" });
  }

  /** @param {any} value */
  static diffScope(value) {
    return value.scope === "commit" ? `@ ${String(value.sha ?? "").slice(0, HerdrVscodeTabs.SHORT_SHA)}` : value.scope;
  }

  renderCrumbs() {
    const t = /** @type {any} */ (theme());
    const space = HerdrVscodeTabs.activeSpace();
    const tab = space?.tabs?.find((x) => x.active);
    const bar = h_flex().id("herdr-vscode-crumbs").size_full().px(12).gap(2).items_center().overflow_hidden().bg(t.background).text_size(TEXT.small).text_color(t.muted);
    if (!tab) {
      return bar;
    }
    const described = describeTab(/** @type {any} */ (tab), space.id);
    if (described.kind === "graph") {
      return bar.child(Icon("git-commit", 13).text_color(t.accent)).child(div().pl(4).child(tab.name));
    }
    const roots = workspace()?.roots ?? [];
    const path = HerdrVscodeTabs.crumbPath(described, roots);
    if (!path) {
      return bar;
    }
    const { rootPath, parts, fileIcon } = path;
    const root = rootPath ? rootFor(rootPath, roots) ?? { name: baseName(rootPath), path: rootPath } : null;
    const items = [];
    if (root) {
      const inTerminal = described.kind === "agent" || described.kind === "terminal";
      items.push(HerdrVscodeTabs.crumb(t, "cr-root", root.name, {
        icon: inTerminal ? Icon("terminal", 13).text_color(t.dim) : RootIcon(false, 13),
        tip: `${root.path}\nShow in the Explorer`,
        onClick: () => HerdrVscodeTabs.revealRoot(root, roots),
      }));
    }
    parts.forEach((/** @type {any} */ part, /** @type {any} */ index) => {
      const last = index === parts.length - 1;
      if (items.length) {
        items.push(Icon("chevron-right", 12).text_color(t.dim));
      }
      items.push(HerdrVscodeTabs.crumb(t, `cr-${index}`, part, { last, icon: last && fileIcon ? FileIcon(/** @type {any} */ (this).icons, fileIcon, { size: 13 }) : null }));
    });
    if (described.kind === "preview" && described.value?.root && described.file) {
      items.push(...this.symbolCrumbs(t, space.id, described.value.root, described.file, described.value.on ?? null));
    }
    if (described.kind === "diff" && described.value?.scope) {
      items.push(div().pl(6).text_size(TEXT.caption).text_color(t.dim).child(HerdrVscodeTabs.diffScope(described.value)));
    }
    return bar.children(items);
  }

  // WB-17: the symbol around the selected line (or "Symbols") after the file; a click opens Go to Symbol.
  /** @param {any} t @param {string} spaceId @param {string} root @param {string} rel @param {string | null} on */
  symbolCrumbs(t, spaceId, root, rel, on) {
    const abs = `${root}/${rel}`;
    const cached = /** @type {any} */ (this).crumbSymbols;
    if (!checking() && (cached?.abs !== abs || Date.now() - cached.at > HerdrVscodeTabs.CRUMB_SYMBOLS_MS) && !(/** @type {any} */ (this).crumbLoading)) {
      /** @type {any} */ (this).crumbLoading = true;
      readTextFile(abs, { on }).then((text) => {
        /** @type {any} */ (this).crumbSymbols = { abs, at: Date.now(), symbols: symbolsOf(text ?? "") };
      }).finally(() => { /** @type {any} */ (this).crumbLoading = false; });
    }
    const symbols = cached?.abs === abs ? cached.symbols : [];
    if (!symbols.length) {
      return [];
    }
    const cursor = /** @type {Record<string, any>} */ (shared(HerdrVscodeTabs.CURSOR_KEY) ?? {})[spaceId];
    const here = cursor?.root === root && cursor?.rel === rel ? enclosingSymbol(symbols, cursor.line) : null;
    return [
      Icon("chevron-right", 12).text_color(t.dim),
      HerdrVscodeTabs.crumb(t, "cr-symbol", here?.name ?? "Symbols", {
        last: Boolean(here),
        icon: Icon(here?.kind === "heading" ? "list" : "file-code", 13).text_color(t.dim),
        tip: `Go to Symbol in Editor (⇧⌘O)\n${symbols.length} symbols`,
        onClick: () => run("herdr-vscode-titlebar.symbols"),
      }),
    ];
  }

  /** @param {any} root @param {any} win @param {any} vs */
  lightsPadding(root, win, vs) {
    const sidebar = findNode(root, "sidebar");
    if (vs || win?.platform !== "macos" || win.titlebar !== "none" || win.fullscreen || !root?.traffic_lights) {
      return HerdrVscodeTabs.EDGE_PADDING;
    }
    const sidebarWidth = sidebar?.hidden ? 0 : /** @type {any} */ (sidebar?.size)?.px ?? 0;
    return Math.max(HerdrVscodeTabs.EDGE_PADDING, (root.traffic_lights[0] + HerdrVscodeTabs.TRAFFIC_LIGHTS_EXTRA) / /** @type {any} */ (settings()).zoom - sidebarWidth);
  }

  /** @param {any} shown @param {any} active */
  followSelection(shown, active) {
    if (shown[active]?.id === this.selected && active === this.selectedIndex) {
      return;
    }
    this.selected = shown[active]?.id;
    this.selectedIndex = active;
    if (active >= 0) {
      this.scroll.scroll_to_item(active);
    }
  }

  /** @param {any} t @param {any} root @param {any} stop */
  panelButtons(t, root, stop) {
    const panel = findNode(root, "panel");
    const body = findNode(root, "panel-body");
    const present = new Set((body?.children ?? []).map((/** @type {any} */ child) => child.id));
    /** @param {string[]} entry */
    const panelButton = ([id, label, icon]) => {
      const on = panel && !panel.hidden && body?.active === id;
      return h_flex().id(`panel-${id}`).h(26).px(8).gap(5).flex_none().items_center().rounded(6).text_size(12)
        .bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted).hover((/** @type {any} */ s) => s.bg(t.hover))
        .on_mouse_down("left", stop)
        .on_click(() => (on ? run("layout.hide", { id: "panel" }) : this.showPanel(id)))
        .child(Icon(icon, 14)).child(label);
    };
    return HerdrVscodeTabs.PANELS.filter(([id]) => present.has(id)).map(panelButton);
  }

  /** @param {"save"|"discard"|"cancel"} action */
  resolveDirtyClose(action) {
    closeOverlay(props()?.overlay);
    if (action !== "cancel") {
      run("tab.select", { id: this.dirtyClose.tab });
      run("pane.focus", { pane: this.dirtyClose.pane });
      setShared(CLOSE_EDITOR_KEY, { ...this.dirtyClose, action });
    }
  }

  renderDirtyClose() {
    const t = /** @type {any} */ (theme());
    return v_flex().id("dirty-close").track_focus(this.confirmFocus).size_full().p(18).gap(10).bg(t.popover ?? t.surface).text_color(t.foreground)
      .on_key_down((event, cx) => {
        if (event.key === "escape" || event.key === "enter") {
          cx.stop_propagation();
          this.resolveDirtyClose(event.key === "enter" ? "save" : "cancel");
        }
      })
      .child(div().text_size(TEXT.title).font_semibold().child(`Save changes to ${this.dirtyClose.name}?`))
      .child(div().text_size(TEXT.body).text_color(t.dim).child("Don't Save discards your unsaved changes."))
      .child(div().flex_1())
      .child(h_flex().gap(8).justify_end()
        .child(Button({ id: "dirty-cancel", label: "Cancel", onClick: () => this.resolveDirtyClose("cancel") }))
        .child(Button({ id: "dirty-discard", label: "Don't Save", danger: true, onClick: () => this.resolveDirtyClose("discard") }))
        .child(Button({ id: "dirty-save", label: "Save", primary: true, onClick: () => this.resolveDirtyClose("save") })));
  }

  render() {
    if (this.dirtyClose) {
      return this.renderDirtyClose();
    }
    if (this.confirmSpec) {
      return ConfirmView(this);
    }
    if (this.menu) {
      return /** @type {any} */ (this).renderMenu();
    }
    if (this.crumbs) {
      return this.renderCrumbs();
    }
    if (/** @type {any} */ (this).list) {
      return /** @type {any} */ (this).renderList();
    }
    const t = /** @type {any} */ (theme());
    const space = HerdrVscodeTabs.activeSpace();
    const shown = visibleTabs(space).filter((x) => !HerdrVscodeTabs.isEmptyTab(x));
    const active = shown.findIndex((x) => x.active);
    this.followSelection(shown, active);
    /** @type {(e: any, cx: any) => void} */
    const stop = (_e, cx) => cx.stop_propagation();
    const vs = this.style === "vscode";
    /** @param {any} id @param {any} label @param {any} action @param {any} [tip] */
    const button = (id, label, action, tip) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.dim)
      .when(Boolean(tip), (/** @type {any} */ el) => el.tooltip(tip))
      .hover((/** @type {any} */ s) => s.bg(t.hover).text_color(t.foreground)).on_mouse_down("left", stop).on_click(action).child(label);
    const root = /** @type {any} */ (layout());
    const win = window();
    const lights = this.lightsPadding(root, win, vs);
    this.syncPanel(space, findNode(root, "panel"), findNode(root, "panel-body"));
    const panelButtons = this.panelButtons(t, root, stop);
    const wrap = vs && getSetting("tabs", "wrap", false) === true;
    const items = shown.map((tab, index) => this.tabEl(t, tab, index, shown, active, space, stop));
    const fillTabs = (/** @type {any} */ list) => list.items_center().gap(vs ? 0 : 3).children(items)
      .when(vs, (/** @type {any} */ el) => el.child(div().id("tab-empty").flex_1().min_w(24).h(HerdrVscodeTabs.TAB_ROW_HEIGHT - 1)
        .on_click((event) => {
          if (event.click_count === 2) {
            HerdrVscodeTabs.openUntitled(space);
          }
        })));
    const tabScroll = h_flex().id("tab-scroll").flex_1().min_w(0).h_full().track_scroll(this.scroll)
      .on_size_change((_size, cx) => {
        if (active >= 0) {
          this.scroll.scroll_to_item(active);
          cx.notify();
        }
      });
    if (wrap) {
      const rows = fillTabs(h_flex().id("tab-rows").w_full().flex_none().flex_wrap());
      tabScroll.items_start().overflow_y_scrollbar().child(rows.on_size_change((/** @type {{height:number}} */ size) => {
        const rowHeight = HerdrVscodeTabs.TAB_ROW_HEIGHT - 1;
        const height = Math.min(rowHeight * HerdrVscodeTabs.MAX_TAB_ROWS, Math.max(rowHeight, size.height)) + 1;
        const block = findNode(/** @type {any} */ (layout()), "tabs");
        if (/** @type {{px?: number}|null} */ (block?.size)?.px !== height) {
          run("layout.resize", { id: "tabs", px: height });
        }
      }));
    } else {
      fillTabs(tabScroll.overflow_x_scrollbar());
      const size = /** @type {{px?: number}|null} */ (findNode(root, "tabs")?.size);
      if (vs && (size?.px ?? 0) > HerdrVscodeTabs.TAB_ROW_HEIGHT) {
        run("layout.resize", { id: "tabs", px: HerdrVscodeTabs.TAB_ROW_HEIGHT });
      }
    }
    return viewRoot("herdr-vscode-tabs", "Tabs", "region", h_flex).size_full().min_w(0).pl(lights).pr(vs ? 6 : 10).gap(vs ? 0 : 3).items_center().bg(t.chrome).when(vs, (el) => el.rounded_t(11)).border_b(1).border_color(t.border)
      .on_mouse_up("left", () => {
        if (this.pressed !== null && this.dropOver !== null) {
          this.releaseTab(shown[this.dropOver], this.dropOver, shown);
        } else {
          this.pressed = null;
          this.dropOver = null;
          this.dropSide = null;
        }
      })
      .when(!wrap, (el) => el.on_scroll_wheel((event) => this.wheel(event)))
      .child(tabScroll)
      .child(button("tab-new", Icon("plus", 14), () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 }), "New terminal or agent"))
      .when(vs, (el) => el.child(button("tab-split", Icon("split", 14), () => HerdrVscodeTabs.splitEditor("right"), "Split Editor Right (⌘\\)")))
      .child(button("tab-list", Icon(vs ? "more" : "chevron-down", 14), () => this.openList(), `All tabs (${shown.length})`))
      .when(Boolean(this.project), (el) => el.child(div().w(6)).child(this.scriptsControl(t, stop)))
      .when(panelButtons.length > 0, (el) => el
        .child(div().w(1).h(18).mx(6).flex_none().bg(t.border))
        .children(panelButtons)
        .child(h_flex().id("graph").h(26).px(8).gap(5).flex_none().items_center().rounded(6).text_size(12).text_color(t.muted)
          .hover((s) => s.bg(t.hover)).tooltip("Commit Graph of the repo the panels show").on_mouse_down("left", stop)
          .on_click((_e, cx) => this.openGraph(cx)).child(Icon("git-commit", 14)).child("Graph")))
      .when(Boolean(win?.buttons) && !vs, (el) => el
        .child(button("minimize", "−", () => run("window.minimize")))
        .child(button("maximize", "□", () => run("window.maximize")))
        .child(button("close-window", Icon("x", 13), () => run("window.close"))));
  }
}

Object.assign(HerdrVscodeTabs.prototype, popupMethods, confirmMethods);
export default HerdrVscodeTabs;
