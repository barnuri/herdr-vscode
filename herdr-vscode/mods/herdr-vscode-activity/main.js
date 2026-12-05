import * as herdr from "herdr";
import { View, div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { theme, layout, run, shared, setShared, agents, nextCommand, checking, props, openOverlay, closeOverlay, watchFolder, spaces, panes, exec, settings, themes, layouts } from "herdr";
import { OS_SCHEME_ARGS, osScheme, themeForScheme, applyColorOverrides } from "./theme-core.js";
import { ctx, repoTop, baseName, workspace } from "./ws.js";
import { showInViewer } from "./tabs.js";
import { IconAt, viewRoot } from "./ui.js";
import { findNode, zenToggle, withPanelAt, withViewMoved, withViewMovedTo, stackOf, SECONDARY } from "./layout-core.js";
import { extensions, scanExtensions, publishExtensions, modsDir } from "./extensions.js";
import { mergeViews, badgeText, stackChild, withStackChild } from "./extensions-core.js";
import { toast } from "./log.js";
import { layoutChoices } from "./blocked-workbench-core.js";
import { blockedFeatureCapabilities } from "./blocked-features.js";
import { blockedAccessibilityView, runBlockedCommand } from "./blocked-wiring-core.js";
import { loadSettings, getSetting, setSetting, setSettings, watchSettings, featureEnabled, pollInterval } from "./settings.js";
import { settingsEditorMethods, openSettingsJson, exportSettingsJson, importSettingsJson, switchProfile, syncSettingsPush, syncSettingsPull, applyFutureSettingsSync } from "./settings-editor.js";
import { extensionBisectSteps } from "./parity-workarounds.js";
import { blockedOwnerRegistration } from "./blocked-features.js";
import { keybindingsEditorMethods, openKeybindingsJson, applyFutureKeybinding } from "./keybindings-editor.js";
import { partialExtensions } from "./blocked-features.js";
import { partialFeatureWiring } from "./partial-feature-core.js";
import { ACTIVITY_ITEMS } from "./web-mods-core.js";
import { panelRestoreTarget } from "./panel-core.js";
import { containerSpaceArgs, listRunningContainers } from "./container-target-core.js";

/** @typedef {any} HostContext */
/** @typedef {any} HostElement */
/** @typedef {{ id: string, title?: string, name?: string, icon?: string, extension?: boolean, [key: string]: unknown }} ActivityView */
/** @typedef {{ [key: string]: unknown, roots?: Array<{ name?: string, path: string, on?: string | null }> }} Workspace */
/** @typedef {{ [key: string]: unknown, shown?: string, view?: string }} PanelState */
/** @typedef {{ [key: string]: any }} Theme */

class HerdrVscodeActivity extends View {
  static STACK = "sidebar-views";
  static SIDEBAR = "sidebar";
  static BOTTOM = "bottom";
  static ZEN_KEY = "herdr-vscode.zen";
  static OS_THEME_MS = 3000;
  /** @type {Promise<void> | null} */
  static themeCheck = null;
  static ZEN_BLOCKS = ["activity", "sidebar", "sidebar2", "bottom", "status"];
  static PANEL_KEY = "herdr-vscode.panel";
  static TITLE_REFRESH_MS = 300;
  static BADGE_REFRESH_MS = 1500;
  static PANEL_ACTION_DELAY_MS = 600;
  static BADGE_MAX = 999;
  static PANEL_VIEWS = ["problems", "terminal", "ports", "tests", "output"];
  static WAITING_STATUSES = ["blocked", "done"];
  static WORKING_STATUS = "working";
  static EXPLORER_SECTIONS = [
    { id: "open-editors", icon: "layers", name: "Explorer: Open Editors" },
    { id: "timeline", icon: "history", name: "Explorer: Timeline" },
    { id: "npm", icon: "play", name: "Explorer: NPM Scripts" },
  ];
  static MENU_WIDTH = 220;
  static MENU_ROW_PX = 26;
  static MENU_PAD_PX = 12;
  static DROP_BAR_PX = 2;
  static END_TARGET = "end";
  static DEFAULT_ACCENT_FOREGROUND = "#ffffff";
  static COLOR_PREFIX = "#";
  static EXTENSIONS_RESCAN_MS = 30000;
  static SELECT_AFTER_SET_MS = 150;
  /** @type {Record<string, string>} */
  static PANEL_MOVES = { panelleft: "left", panelright: "right", panelbottom: "bottom" };
  static MOD = "herdr-vscode-activity";
  // Editor-tab pages, by command: the tab name, and the props.page its copy renders.
  static PAGES = { settings: "Settings", keybindings: "Keyboard Shortcuts" };
  static PAGE_PENDING_MS = 2000;
  /** @type {Record<string, number>} */
  static opening = {};
  // The gear's Manage menu, like VS Code's: [label, command, key].
  static MANAGE_MENU = [
    ["Command Palette…", "app.palette", "⇧⌘P"],
    ["Settings", "herdr-vscode-activity.settings", "⌘,"],
    ["Keyboard Shortcuts", "herdr-vscode-activity.keybindings", ""],
    ["Herdr Settings", "app.settings", ""],
  ];
  static MANAGE_MENU_WIDTH = 240;

  static {
    Object.assign(HerdrVscodeActivity.prototype, settingsEditorMethods, keybindingsEditorMethods);
  }
  static VIEWS = ACTIVITY_ITEMS;
  static VIEW_FEATURES = /** @type {Record<string, string>} */ ({ search: "search", history: "gitHistory" });

  /** @param {any} given @param {HostContext} cx */
  init(given, cx) {
    const options = props() ?? given ?? {};
    this.tops = new Map();
    if (options.page === "settings" || options.page === "keybindings") {
      this.page = options.page;
      if (this.page === "settings") {
        /** @type {any} */ (this).initSettingsEditor(cx);
      } else {
        /** @type {any} */ (this).initKeybindingsEditor(cx);
      }
      return;
    }
    if (options.manageMenu) {
      this.manageMenu = true;
      return;
    }
    if (options.visibilityMenu) {
      this.visibilityMenu = true;
      return;
    }
    if (options.layoutMenu) {
      this.layoutMenu = true;
      return;
    }
    if (options.containerMenu) {
      this.containerMenu = /** @type {string[]} */ (options.containerMenu.names);
      return;
    }
    if (options.title) {
      this.title = true;
      this.titleStack = options.stack ?? HerdrVscodeActivity.STACK;
      if (!checking()) {
        cx.timer.every(HerdrVscodeActivity.TITLE_REFRESH_MS, (/** @type {HostContext} */ cx) => cx.notify());
      }
      return;
    }
    if (checking()) {
      return;
    }
    let lastBadgeAt = 0;
    cx.timer.every(250, (/** @type {HostContext} */ cx) => {
      const now = Date.now();
      if ((featureEnabled("activityBar") || featureEnabled("notifications")) && now - lastBadgeAt >= pollInterval("activityMs", HerdrVscodeActivity.BADGE_REFRESH_MS, 250)) {
        lastBadgeAt = now;
        cx.notify();
      }
    });
    cx.spawn(async (/** @type {HostContext} */ cx) => {
      await HerdrVscodeActivity.loadConfig();
      HerdrVscodeActivity.restorePanel();
      cx.notify();
    });
    this.watchExtensions(cx);
    watchSettings(cx);
    let lastThemeAt = 0;
    cx.timer.every(500, () => {
      const now = Date.now();
      if (getSetting("window", "autoDetectColorScheme", false) && now - lastThemeAt >= pollInterval("appearanceMs", HerdrVscodeActivity.OS_THEME_MS, 500)) {
        lastThemeAt = now;
        HerdrVscodeActivity.followOsTheme();
      }
    });
    cx.spawn(async (/** @type {HostContext} */ cx) => {
      for (;;) {
        const command = await nextCommand();
        this.handleCommand(command, cx);
        cx.notify();
      }
    });
  }

  // Every view: the built-in ones, then the installed extensions.
  static views() {
    const debug = blockedOwnerRegistration("debug", herdr, featureEnabled);
    const notebooks = blockedOwnerRegistration("notebooks", herdr, featureEnabled);
    const prepared = [debug, notebooks].flatMap((registration) => registration?.views ?? []);
    const built = HerdrVscodeActivity.VIEWS.filter((view) => HerdrVscodeActivity.viewEnabled(view.id));
    return mergeViews([...built, ...prepared], extensions());
  }

  // A built-in view whose features.* switch is off is not offered (no icon, no palette command).
  /** @param {string} id */
  static viewEnabled(id) {
    const feature = HerdrVscodeActivity.VIEW_FEATURES[id];
    return !feature || featureEnabled(feature);
  }

  // panel.position: the bottom panel returns to the side it was last moved to, at start.
  static restorePanel() {
    const position = getSetting("panel", "position", null);
    const next = typeof position === "string" ? withPanelAt(/** @type {any} */ (layout()), position) : null;
    if (next) {
      run("layout.set", { layout: next });
    }
  }

  /** @param {HostContext} cx */
  rescanExtensions(cx) {
    cx.spawn(async (/** @type {HostContext} */ cx) => {
      const found = await scanExtensions();
      for (const error of found.errors) {
        console.log(`herdr-vscode-activity: ${error}`);
      }
      if (publishExtensions(found)) {
        cx.notify();
      }
    });
  }

  /** @param {HostContext} cx */
  watchExtensions(cx) {
    this.rescanExtensions(cx);
    cx.timer.every(HerdrVscodeActivity.EXTENSIONS_RESCAN_MS, (/** @type {HostContext} */ cx) => {
      if (featureEnabled("extensions")) {
        this.rescanExtensions(cx);
      }
    });
    cx.spawn(async (/** @type {HostContext} */ cx) => {
      for (;;) {
        try {
          await watchFolder(modsDir());
        } catch {
          return;
        }
        if (featureEnabled("extensions")) {
          this.rescanExtensions(cx);
        }
      }
    });
  }

  /** @param {string} command @param {HostContext} cx */
  handleCommand(command, cx) {
    const preparedCommands = [blockedOwnerRegistration("debug", herdr, featureEnabled), blockedOwnerRegistration("notebooks", herdr, featureEnabled)]
      .flatMap((registration) => registration?.commands ?? []);
    if (preparedCommands.some((item) => item.id === command)) {
      this.show(command.startsWith("notebook.") ? "notebook" : "debug", cx);
    }
    const blocked = command.startsWith("extension.") || command === "view.showExtensionsMarketplace" || command === "view.toggleAccessibleView" ? blockedFeatureCapabilities() : null;
    if (blocked) {
      runBlockedCommand(blocked, { command, ...props() }).then(() => cx.notify());
    }
    if (HerdrVscodeActivity.views().some((view) => view.id === command)) {
      this.show(command, cx);
    }
    if (command in HerdrVscodeActivity.PAGES) {
      this.openPage(command);
    }
    if (command === "settingsJson") {
      openSettingsJson();
    }
    if (command === "settingsExport") {
      exportSettingsJson();
    }
    if (command === "settingsImport") {
      importSettingsJson();
    }
    if (command === "settingsSyncPush") {
      if (applyFutureSettingsSync("push") === false) {
        syncSettingsPush();
      }
    }
    if (command === "settingsSyncPull") {
      if (applyFutureSettingsSync("pull") === false) {
        syncSettingsPull();
      }
    }
    if (command === "profileDefault") {
      switchProfile("");
    }
    if (command === "extensionDetails") {
      const prepared = partialFeatureWiring("XT-03", partialExtensions());
      if (prepared.render) {
        return showInViewer("herdr-vscode-files", { root: modsDir(), rel: "", text: JSON.stringify(partialExtensions().details(), null, 2) }, "Extension Details");
      }
      const details = extensions().map((extension) => `${extension.title ?? extension.name}\n${extension.description ?? "No description"}\n${extension.publisher ?? "Unknown publisher"}\n${extension.homepage ?? `${modsDir()}/${extension.folder}`}`);
      showInViewer("herdr-vscode-files", { root: modsDir(), rel: "", text: details.join("\n\n") }, "Installed Extensions");
    }
    if (command === "extensionBisect" && featureEnabled("extensionBisect")) {
      const installed = extensions().map((extension) => extension.id);
      const previous = getSetting("extensions", "disabled", []);
      const candidates = installed.filter((id) => !previous.includes(id));
      const steps = extensionBisectSteps(candidates.length > 1 ? candidates : installed);
      const disabled = steps[0]?.disabled ?? [];
      setSetting("extensions", "disabled", disabled);
      toast("herdr-vscode-activity", { title: "Extension bisect prepared", body: disabled.length ? `${disabled.join(", ")} marked disabled. Restart Herdr to test this half.` : "No extension group was disabled.", level: "info" });
    }
    if (command === "editKeybinding" || command === "resolveKeybindingConflict") {
      applyFutureKeybinding(command);
    }
    if (command === "keybindingsJson") {
      openKeybindingsJson();
    }
    if (command === "visibility") {
      this.openVisibilityMenu();
    }
    if (command === "applyLayout") {
      HerdrVscodeActivity.openLayoutMenu();
    }
    if (command === "openInContainer") {
      HerdrVscodeActivity.openContainerMenu();
    }
    if (command === "panel") {
      this.togglePanel();
    }
    if (command === "zen") {
      HerdrVscodeActivity.toggleZen();
    }
    if (command === "followos") {
      const on = !getSetting("window", "autoDetectColorScheme", false);
      setSetting("window", "autoDetectColorScheme", on);
      toast("herdr-vscode-activity", { title: on ? "The theme follows the OS appearance" : "The theme no longer follows the OS appearance", level: "info" });
      if (on) {
        HerdrVscodeActivity.followOsTheme();
      }
    }
    if (command === "secondary") {
      HerdrVscodeActivity.toggleSecondary();
    }
    if (command === "moveview" || command === "moveback") {
      HerdrVscodeActivity.moveActiveView(command === "moveview" ? HerdrVscodeActivity.STACK : SECONDARY.stack);
    }
    const panelAt = HerdrVscodeActivity.PANEL_MOVES[command];
    if (panelAt) {
      HerdrVscodeActivity.movePanel(panelAt);
    }
    // The bottom panel's tabs and actions, from anywhere (its header only hears keys while shown).
    if (HerdrVscodeActivity.PANEL_VIEWS.includes(command)) {
      this.panelView(command);
    }
    if (command === "checks") {
      this.panelView("problems", "herdr-vscode-panel.checks", cx);
    }
    if (command === "runtests") {
      this.panelView("tests", "herdr-vscode-panel.runTests", cx);
    }
    if (command === "rerunfailed") {
      this.panelView("tests", "herdr-vscode-panel.rerunFailedTests", cx);
    }
    if (command === "newterm") {
      this.panelView("terminal", "herdr-vscode-panel.new", cx);
    }
  }

  // TH-02: with window.autoDetectColorScheme on, switch to the preferred light or dark theme when
  // the OS appearance changes.
  static followOsTheme() {
    if (!getSetting("window", "autoDetectColorScheme", false) || HerdrVscodeActivity.themeCheck) {
      return;
    }
    HerdrVscodeActivity.themeCheck = exec("defaults", OS_SCHEME_ARGS).catch(() => /** @type {any} */ (null)).then(/** @returns {void} */ (result) => {
      const prefs = { light: String(getSetting("window", "preferredLightColorTheme", "")), dark: String(getSetting("window", "preferredDarkColorTheme", "")) };
      const next = themeForScheme(osScheme(result), /** @type {string | undefined} */ (settings().theme), themes(), prefs);
      if (next) {
        run("app.theme", { name: next });
      }
    }).finally(() => { HerdrVscodeActivity.themeCheck = null; });
  }

  // View: Toggle Secondary Side Bar Visibility (⌥⌘B).
  static toggleSecondary() {
    if (!findNode(/** @type {any} */ (layout()), SECONDARY.column)) {
      return toast("herdr-vscode-activity", { title: "The Secondary Side Bar is empty", body: "Run View: Move View to Secondary Side Bar to put the open view there." });
    }
    run("layout.toggle", { id: SECONDARY.column });
  }

  // View: Move View to Secondary Side Bar / Move View to Primary Side Bar: the active view of `fromStack`.
  /** @param {string} fromStack */
  static moveActiveView(fromStack) {
    const root = /** @type {any} */ (layout());
    const viewId = /** @type {string | undefined} */ (findNode(root, fromStack)?.active);
    const next = viewId ? withViewMoved(root, viewId, { primaryStack: HerdrVscodeActivity.STACK, primaryColumn: HerdrVscodeActivity.SIDEBAR }) : null;
    if (!next) {
      return toast("herdr-vscode-activity", { title: "No view to move", body: "The side bar keeps at least one view." });
    }
    run("layout.set", { layout: next });
    const shownColumn = fromStack === HerdrVscodeActivity.STACK ? SECONDARY.column : HerdrVscodeActivity.SIDEBAR;
    if (findNode(next, shownColumn)) {
      run("layout.show", { id: shownColumn });
    }
  }

  // View: Move Panel Left / Right / To Bottom (WB-04); panel.position remembers the last choice.
  /** @param {string} position */
  static movePanel(position) {
    const next = withPanelAt(/** @type {any} */ (layout()), position);
    setSetting("panel", "position", position);
    if (next) {
      run("layout.set", { layout: next });
    }
  }

  shown() {
    const root = layout();
    const side = findNode(/** @type {any} */ (root), HerdrVscodeActivity.SIDEBAR);
    if (!side || side.hidden) {
      return null;
    }
    return findNode(/** @type {any} */ (root), HerdrVscodeActivity.STACK)?.active ?? null;
  }

  shownSecondary() {
    const column = findNode(/** @type {any} */ (layout()), SECONDARY.column);
    return column && !column.hidden ? findNode(column, SECONDARY.stack)?.active ?? null : null;
  }

  // An extension's view joins the side-bar stack the first time it is shown.
  /** @param {string} id @param {HostContext} cx */
  show(id, cx) {
    const view = HerdrVscodeActivity.views().find((candidate) => candidate.id === id);
    const next = view?.extension ? withStackChild(layout(), HerdrVscodeActivity.STACK, stackChild(view)) : null;
    if (next) {
      run("layout.set", { layout: next });
      cx.timer.after(HerdrVscodeActivity.SELECT_AFTER_SET_MS, () => this.select(id));
      return;
    }
    this.select(id);
  }

  /** @param {string} id */
  select(id) {
    const secondary = stackOf(/** @type {any} */ (layout()), id, HerdrVscodeActivity.STACK) === SECONDARY.stack;
    run("layout.select", { stack: secondary ? SECONDARY.stack : HerdrVscodeActivity.STACK, child: id });
    run("layout.show", { id: secondary ? SECONDARY.column : HerdrVscodeActivity.SIDEBAR });
    if (id === "search") {
      run("herdr-vscode-search.focus");
    }
    if (id === "projects") {
      run("herdr-vscode-projects.focus");
    }
  }

  /** @param {string} id @param {HostContext} cx */
  click(id, cx) {
    if (this.shownSecondary() === id) {
      run("layout.hide", { id: SECONDARY.column });
    } else if (this.shown() === id) {
      run("layout.hide", { id: HerdrVscodeActivity.SIDEBAR });
    } else {
      this.show(id, cx);
    }
  }

  // herdr-vscode-panel starts a shell when it appears with none.
  // View: Toggle Zen Mode. Herdr has no full-screen window command, so Zen hides the blocks only.
  static toggleZen() {
    const plan = zenToggle(/** @type {any} */ (layout()), /** @type {string[] | null} */ (shared(HerdrVscodeActivity.ZEN_KEY)), HerdrVscodeActivity.ZEN_BLOCKS);
    plan.hide.forEach((id) => run("layout.hide", { id }));
    plan.show.forEach((id) => run("layout.show", { id }));
    setShared(HerdrVscodeActivity.ZEN_KEY, plan.saved);
  }

  togglePanel() {
    const bottom = findNode(/** @type {any} */ (layout()), HerdrVscodeActivity.BOTTOM);
    if (!bottom) {
      return toast("herdr-vscode-activity", { title: "No bottom panel in this layout" });
    }
    if (!bottom.hidden) {
      return run("layout.hide", { id: HerdrVscodeActivity.BOTTOM });
    }
    run("layout.show", { id: HerdrVscodeActivity.BOTTOM });
    const panelState = /** @type {PanelState | null} */ (shared(HerdrVscodeActivity.PANEL_KEY));
    const target = panelRestoreTarget(panelState ?? { view: getSetting("panel", "view", "terminal") });
    if (target) {
      run("pane.focus", { terminal: target });
    }
  }

  /** @param {string} view @param {string} [then] @param {HostContext} [cx] */
  panelView(view, then, cx) {
    const panelState = /** @type {PanelState} */ (shared(HerdrVscodeActivity.PANEL_KEY) ?? {});
    setShared(HerdrVscodeActivity.PANEL_KEY, { ...panelState, view });
    run("layout.show", { id: HerdrVscodeActivity.BOTTOM });
    if (then) {
      cx.timer.after(HerdrVscodeActivity.PANEL_ACTION_DELAY_MS, () => run(then));
    }
  }

  // One tab per page in the active space: selected when open, else made.
  /** @param {string} page */
  openPage(page) {
    const space = spaces().find((candidate) => candidate.active);
    if (!space) {
      return;
    }
    const name = /** @type {Record<string, string>} */ (HerdrVscodeActivity.PAGES)[page];
    const tabIds = new Set((space.tabs ?? []).filter((tab) => tab.name === name).map((tab) => tab.id));
    const open = panes().find((pane) => pane.mod === HerdrVscodeActivity.MOD && tabIds.has(pane.tab));
    if (open) {
      run("tab.select", { id: open.tab });
      return;
    }
    const opening = HerdrVscodeActivity.opening;
    if (Date.now() - (opening[page] ?? 0) < HerdrVscodeActivity.PAGE_PENDING_MS) {
      return;
    }
    opening[page] = Date.now();
    run("tab.new", { space: space.id, name, mod: HerdrVscodeActivity.MOD, props: { page } });
  }

  openManageMenu() {
    const height = HerdrVscodeActivity.MANAGE_MENU.length * HerdrVscodeActivity.MENU_ROW_PX + HerdrVscodeActivity.MENU_PAD_PX * 2;
    openOverlay({ mod: HerdrVscodeActivity.MOD, kind: "popup", width: HerdrVscodeActivity.MANAGE_MENU_WIDTH, height, props: { manageMenu: true } });
  }

  renderManageMenu() {
    const t = /** @type {any} */ (theme());
    return v_flex().id("herdr-vscode-manage-menu").size_full().p(6).bg(/** @type {`#${string}`} */ (t.popover ?? t.surface)).text_size(12).text_color(/** @type {`#${string}`} */ (t.foreground))
      .children(HerdrVscodeActivity.MANAGE_MENU.map(([label, command, key], index) => div().id(`manage-${index}`).h(HerdrVscodeActivity.MENU_ROW_PX).px(8).gap(8).flex().items_center()
        .rounded(4).cursor_pointer().hover((style) => style.bg(t.hover))
        .on_click(() => {
          closeOverlay(props()?.overlay);
          run(command);
        })
        .child(div().flex_1().child(label))
        .child(div().text_color(/** @type {`#${string}`} */ (t.dim)).child(key))))
      .on_key_down((event) => {
        if (/** @type {{ key?: string }} */ (event).key === "escape") {
          closeOverlay(props()?.overlay);
        }
      });
  }

  /** @param {HostContext} cx */
  openGraph(cx) {
    const context = ctx();
    if (!context.cwd) {
      return toast("herdr-vscode-activity", { title: "No repo to graph", body: "Pick a repo in the Explorer, or focus a terminal inside one." });
    }
    cx.spawn(async () => {
      const top = await repoTop(this.tops, context.cwd, context.on);
      if (!top) {
        return toast("herdr-vscode-activity", { title: "Not a git repository", body: context.cwd });
      }
      showInViewer("herdr-vscode-graph", { root: top, on: context.on ?? null }, `Graph · ${baseName(top)}`);
    });
  }

  /** @param {Theme} t */
  badges(t) {
    const roots = /** @type {Array<{path: string}>} */ (/** @type {any} */ (workspace())?.roots ?? []);
    const gitByRoot = /** @type {{ [path: string]: { changed?: number } }} */ (shared("herdr-vscode.git") ?? {});
    const changed = roots.reduce((sum, root) => sum + (gitByRoot[root.path]?.changed ?? 0), 0);
    const ciByRoot = /** @type {{ [path: string]: { kind?: string } }} */ (shared("herdr-vscode.ci.summary") ?? {});
    const kinds = roots.map((root) => ciByRoot[root.path]?.kind).filter(Boolean);
    const ciDot = HerdrVscodeActivity.ciDotColor(kinds, t);
    const all = agents() ?? [];
    const total = all.length ? String(all.length) : null;
    const extensionBadges = HerdrVscodeActivity.views().filter((view) => view.extension?.badge)
      .map((view) => [view.id, badgeText(shared(view.extension.badge))]);
    return {
      ...Object.fromEntries(extensionBadges),
      scm: changed ? String(changed > HerdrVscodeActivity.BADGE_MAX ? `${HerdrVscodeActivity.BADGE_MAX}+` : changed) : null,
      ci: ciDot,
      agents: total,
      running: total,
    };
  }

  /** @param {Array<string>} kinds @param {Theme} t */
  static ciDotColor(kinds, t) {
    if (kinds.includes("failure")) {
      return t.ansi1;
    }
    if (kinds.includes("running")) {
      return t.ansi4;
    }
    return null;
  }

  static prefs() {
    const order = getSetting("activity", "order", []);
    const hidden = getSetting("activity", "hidden", []);
    return { order: Array.isArray(order) ? order : [], hidden: Array.isArray(hidden) ? hidden : [] };
  }

  /** @param {{ order?: Array<string>, hidden?: Array<string>, [key: string]: unknown }} patch */
  static savePrefs(patch) {
    setSettings("activity", patch);
  }

  // The activity mod re-reads settings.json at startup for every mod, then applies the
  // Explorer sections; a first run writes the current activity section.
  static async loadConfig() {
    const settings = await loadSettings({ force: true });
    if (!settings.activity) {
      const { order, hidden } = HerdrVscodeActivity.prefs();
      await setSettings("activity", { order, hidden, explorerSections: HerdrVscodeActivity.sectionsShown() });
      return;
    }
    const shown = /** @type {{ [key: string]: unknown }} */ (getSetting("activity", "explorerSections", {}) ?? {});
    for (const section of HerdrVscodeActivity.EXPLORER_SECTIONS) {
      const node = findNode(/** @type {any} */ (layout()), section.id);
      if (!node || typeof shown[section.id] !== "boolean" || shown[section.id] === !node.hidden) {
        continue;
      }
      run(shown[section.id] ? "layout.show" : "layout.hide", { id: section.id });
    }
  }

  static sectionsShown(override = {}) {
    const shown = /** @type {{ [key: string]: boolean }} */ ({});
    for (const section of HerdrVscodeActivity.EXPLORER_SECTIONS) {
      const node = findNode(/** @type {any} */ (layout()), section.id);
      if (node) {
        shown[section.id] = /** @type {{ [key: string]: boolean }} */ (override)[section.id] ?? !node.hidden;
      }
    }
    return shown;
  }

  /** @param {string} id */
  toggleHidden(id) {
    const hidden = new Set(HerdrVscodeActivity.prefs().hidden);
    if (hidden.has(id)) {
      hidden.delete(id);
    } else {
      hidden.add(id);
    }
    HerdrVscodeActivity.savePrefs({ hidden: [...hidden] });
  }

  openVisibilityMenu() {
    const sections = HerdrVscodeActivity.EXPLORER_SECTIONS.filter((section) => findNode(/** @type {any} */ (layout()), section.id));
    const rows = HerdrVscodeActivity.views().length + sections.length;
    const height = rows * HerdrVscodeActivity.MENU_ROW_PX + HerdrVscodeActivity.MENU_PAD_PX * 2;
    openOverlay({ mod: "herdr-vscode-activity", kind: "popup", width: HerdrVscodeActivity.MENU_WIDTH, height, props: { visibilityMenu: true } });
  }

  // View: Apply Layout...: a popup of `layouts()`; a click runs `layout.switch {name}`.
  static openLayoutMenu() {
    const rows = layoutChoices(layouts(), shared("layout")).length;
    if (!rows) {
      return toast("herdr-vscode-activity", { title: "No layouts found", body: "layouts/ has no layout to apply." });
    }
    const height = rows * HerdrVscodeActivity.MENU_ROW_PX + HerdrVscodeActivity.MENU_PAD_PX * 2;
    openOverlay({ mod: "herdr-vscode-activity", kind: "popup", width: HerdrVscodeActivity.MENU_WIDTH, height, props: { layoutMenu: true } });
  }

  // Dev Containers: Open Folder in Container...: a popup of the running containers (`docker ps`); a click
  // opens a space with a shell inside it (`docker exec`).
  static async openContainerMenu() {
    const names = await listRunningContainers((command, args) => exec(command, args)).catch((/** @type {Error} */ error) => {
      toast("herdr-vscode-activity", { title: "Cannot list containers", body: error.message, level: "error" });
      return /** @type {string[] | null} */ (null);
    });
    if (!names) {
      return;
    }
    if (!names.length) {
      return toast("herdr-vscode-activity", { title: "No running containers", body: "docker ps lists none." });
    }
    const height = names.length * HerdrVscodeActivity.MENU_ROW_PX + HerdrVscodeActivity.MENU_PAD_PX * 2;
    openOverlay({ mod: "herdr-vscode-activity", kind: "popup", width: HerdrVscodeActivity.MENU_WIDTH, height, props: { containerMenu: { names } } });
  }

  renderContainerMenu() {
    const t = theme();
    return v_flex().id("herdr-vscode-activity-container-menu").size_full().p(6).bg(/** @type {`#${string}`} */ (t.popover ?? t.surface)).text_size(12).text_color(/** @type {`#${string}`} */ (t.foreground))
      .children(this.containerMenu.map((name) => div().id(`container-${name}`).h(HerdrVscodeActivity.MENU_ROW_PX).px(8).flex().items_center()
        .rounded(4).cursor_pointer().hover((style) => style.bg(t.hover))
        .on_click(() => {
          closeOverlay(props()?.overlay);
          run("space.new", containerSpaceArgs(name));
        })
        .child(div().flex_1().child(name))))
      .on_key_down((event) => {
        if (/** @type {{ key?: string }} */ (event).key === "escape") {
          closeOverlay(props()?.overlay);
        }
      });
  }

  renderLayoutMenu() {
    const t = theme();
    return v_flex().id("herdr-vscode-activity-layout-menu").size_full().p(6).bg(/** @type {`#${string}`} */ (t.popover ?? t.surface)).text_size(12).text_color(/** @type {`#${string}`} */ (t.foreground))
      .children(layoutChoices(layouts(), shared("layout")).map((row) => div().id(row.id).h(HerdrVscodeActivity.MENU_ROW_PX).px(8).gap(8).flex().items_center()
        .rounded(4).cursor_pointer().hover((style) => style.bg(t.hover))
        .on_click(() => {
          closeOverlay(props()?.overlay);
          if (!row.active) {
            run("layout.switch", { name: row.name });
          }
        })
        .child(div().w(14).flex_none().child(row.active ? "✓" : ""))
        .child(div().flex_1().child(row.name))))
      .on_key_down((event) => {
        if (/** @type {{ key?: string }} */ (event).key === "escape") {
          closeOverlay(props()?.overlay);
        }
      });
  }

  /** @param {Theme} t @param {string} id @param {string} icon @param {string} name @param {boolean} checked @param {() => void} onClick */
  menuRow(t, id, icon, name, checked, onClick) {
    return div().id(`vis-${id}`).h(HerdrVscodeActivity.MENU_ROW_PX).px(8).gap(8).flex().items_center()
      .rounded(4).cursor_pointer().hover((style) => style.bg(t.hover))
      .on_click(onClick)
      .child(div().w(14).flex_none().child(checked ? "✓" : ""))
      .child(IconAt(icon, 14))
      .child(div().flex_1().child(name));
  }

  /** @param {string} id */
  static toggleSection(id) {
    const hidden = Boolean(findNode(/** @type {any} */ (layout()), id)?.hidden);
    run(hidden ? "layout.show" : "layout.hide", { id });
    setSetting("activity", "explorerSections", HerdrVscodeActivity.sectionsShown({ [id]: hidden }));
  }

  renderVisibilityMenu() {
    const t = theme();
    const hidden = new Set(HerdrVscodeActivity.prefs().hidden);
    const root = layout();
    return v_flex().id("herdr-vscode-activity-menu").size_full().p(6).bg(/** @type {`#${string}`} */ (t.popover ?? t.surface)).text_size(12).text_color(/** @type {`#${string}`} */ (t.foreground))
      .children(this.orderedViews().map((view) => this.menuRow(t, view.id, view.icon, view.name, !hidden.has(view.id), () => this.toggleHidden(view.id))))
      .child(div().h(1).my(5).bg(/** @type {`#${string}`} */ (t.border)))
      .children(HerdrVscodeActivity.EXPLORER_SECTIONS.filter((section) => findNode(/** @type {any} */ (root), section.id))
        .map((section) => this.menuRow(t, section.id, section.icon, section.name, !findNode(/** @type {any} */ (root), section.id).hidden, () => HerdrVscodeActivity.toggleSection(section.id))))
      .on_key_down((event) => {
        if (/** @type {{ key?: string }} */ (event).key === "escape") {
          closeOverlay(props()?.overlay);
        }
      });
  }

  orderedViews() {
    const order = HerdrVscodeActivity.prefs().order;
    const views = HerdrVscodeActivity.views();
    /** @param {string} id */
    const position = (id) => {
      const index = order.indexOf(id);
      return index === -1 ? order.length + views.findIndex((view) => view.id === id) : index;
    };
    return [...views].sort((left, right) => position(left.id) - position(right.id));
  }

  /** @param {string} from @param {string} to */
  moveView(from, to) {
    const ids = this.orderedViews().map((view) => view.id).filter((id) => id !== from);
    const index = to === HerdrVscodeActivity.END_TARGET ? ids.length : ids.indexOf(to);
    ids.splice(index, 0, from);
    HerdrVscodeActivity.savePrefs({ order: ids });
  }

  /** @param {any} el @param {Theme} t @param {string} id */
  /** @param {any} el @param {Theme} t @param {string} id */
  draggable(el, t, id) {
    /** @type {any} */
    const target = this.drag && this.drag !== id && /** @type {any} */ (this).dropTarget === id;
    return el
      .on_mouse_down("right", (/** @type {any} */ _e, /** @type {HostContext} */ cx) => {
        cx.stop_propagation();
        this.openVisibilityMenu();
      })
      .on_mouse_down("left", () => {
        if (id === HerdrVscodeActivity.END_TARGET) {
          return;
        }
        this.drag = id;
        this.dropTarget = /** @type {string | null} */ (null);
      })
      .on_hover((/** @type {boolean} */ hovered, /** @type {HostContext} */ cx) => {
        if (this.drag && hovered && /** @type {any} */ (this).dropTarget !== id) {
          this.dropTarget = id;
          cx.notify();
        }
      })
      .on_mouse_up("left", (/** @type {any} */ _e, /** @type {HostContext} */ cx) => {
        this.finishViewDrag(id, cx);
      })
      .when(target, (/** @type {any} */ item) => item.child(div().absolute().top(0).left(6).right(6).h(HerdrVscodeActivity.DROP_BAR_PX).bg(/** @type {`#${string}`} */ (t.accent))));
  }

  /** @param {string} id @param {HostContext} cx */
  finishViewDrag(id, cx) {
    const from = this.drag;
    this.drag = null;
    this.dropTarget = null;
    if (!from || from === id) {
      cx.notify();
      return;
    }
    const targetStack = stackOf(/** @type {any} */ (layout()), id, HerdrVscodeActivity.STACK);
    const moved = targetStack ? withViewMovedTo(/** @type {any} */ (layout()), from, { primaryStack: HerdrVscodeActivity.STACK, primaryColumn: HerdrVscodeActivity.SIDEBAR }, targetStack) : null;
    if (moved) {
      run("layout.set", { layout: moved });
      run("layout.show", { id: targetStack === SECONDARY.stack ? SECONDARY.column : HerdrVscodeActivity.SIDEBAR });
    } else {
      this.moveView(from, id);
    }
    cx.notify();
  }

  /** @param {Theme} t @param {string} id @param {string} icon @param {string} title @param {boolean} on @param {(cx: HostContext) => void} onClick @param {string | null} badge */
  item(t, id, icon, title, on, onClick, badge) {
    const foreground = t.accent_foreground ?? HerdrVscodeActivity.DEFAULT_ACCENT_FOREGROUND;
    const isText = typeof badge === "string" && !badge.startsWith(HerdrVscodeActivity.COLOR_PREFIX);
    const isDot = typeof badge === "string" && badge.startsWith(HerdrVscodeActivity.COLOR_PREFIX);
    return div().id(`act-${id}`).w_full().h(48).flex_none().relative().flex().items_center().justify_center().cursor_pointer()
      .text_color(on ? t.foreground : t.dim).hover((s) => s.text_color(t.foreground)).tooltip(title)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { onClick(cx); cx.notify(); })
      .child(IconAt(icon, 22))
      .when(isText, (el) => el.child(div().absolute().right(6).bottom(8).h(15).min_w(15).px(4).rounded(8)
        .flex().items_center().justify_center().bg(t.accent).text_color(foreground).text_size(9.5).font_medium().child(badge)))
      .when(isDot, (el) => el.child(div().absolute().right(10).bottom(11).size(8).rounded(4).bg(/** @type {`#${string}`} */ (badge))));
  }

  renderTitle() {
    const t = theme();
    const view = HerdrVscodeActivity.views().find((candidate) => candidate.id === findNode(/** @type {any} */ (layout()), this.titleStack ?? HerdrVscodeActivity.STACK)?.active);
    return div().id("herdr-vscode-side-title").size_full().pl(20).pr(8).flex().items_center().bg(/** @type {`#${string}`} */ (t.chrome))
      .text_size(11).font_medium().text_color(/** @type {`#${string}`} */ (t.foreground)).child((view?.name ?? "").toUpperCase());
  }

  render() {
    this.colors = applyColorOverrides(/** @type {Record<string, string>} */ (theme()), getSetting("workbench", "colorCustomizations", {}));
    if (this.page === "settings") {
      return /** @type {any} */ (this).renderSettingsEditor();
    }
    if (this.page === "keybindings") {
      return /** @type {any} */ (this).renderKeybindingsEditor();
    }
    if (this.manageMenu) {
      return this.renderManageMenu();
    }
    if (this.visibilityMenu) {
      return this.renderVisibilityMenu();
    }
    if (this.layoutMenu) {
      return this.renderLayoutMenu();
    }
    if (this.containerMenu) {
      return this.renderContainerMenu();
    }
    if (this.title) {
      return this.renderTitle();
    }
    const t = this.colors ?? theme();
    const blocked = blockedFeatureCapabilities();
    this.blockedA11y = blockedAccessibilityView(blocked);
    const root = /** @type {any} */ (layout());
    const present = new Set([HerdrVscodeActivity.STACK, SECONDARY.stack].flatMap((id) => (findNode(root, id)?.children ?? []).map((child) => child.id)));
    const shownIds = [this.shown(), this.shownSecondary()];
    const badges = this.badges(t);
    const hidden = new Set(HerdrVscodeActivity.prefs().hidden);
    return viewRoot("herdr-vscode-activity", "Activity Bar").size_full().items_center().bg(/** @type {`#${string}`} */ (t.canvas ?? t.chrome))
      .when(Boolean(this.blockedA11y), (el) => el.opacity(this.blockedA11y.opacity))
      .on_window_mouse_up("left", (/** @type {any} */ _e, /** @type {HostContext} */ cx) => {
        if (this.drag) {
          this.drag = null;
          this.dropTarget = null;
          cx.notify();
        }
      })
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation();
        this.openVisibilityMenu();
      })
      .children(this.orderedViews().filter((view) => (present.has(view.id) || view.extension) && !hidden.has(view.id))
        .map((view) => this.draggable(this.item(t, view.id, view.icon, view.title, shownIds.includes(view.id), (cx) => this.click(view.id, cx), badges[view.id] ?? null), t, view.id)))
      .child(this.draggable(div().id("act-end").w_full().flex_1().relative(), t, HerdrVscodeActivity.END_TARGET))
      .child(this.item(t, "graph", "git-commit", "Commit Graph of the context repo", false, (cx) => this.openGraph(cx), null))
      .child(this.item(t, "settings", "gear", "Manage", false, () => this.openManageMenu(), null));
  }
}

export default HerdrVscodeActivity;
