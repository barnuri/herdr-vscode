import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { theme, layout, run, window, settings, openOverlay, props, nextCommand, checking, spaces, panes, updates, shared, setShared, focused, setWindowTitle } from "herdr";
import { workspace, ctx } from "./ws.js";
import { quickMethods, QO_ROW, QO_ROWS, QO_HEAD, QUICK_FILE_KEY } from "./quickopen.js";
import { createFileEditor, fileEditors, showInViewer } from "./tabs.js";
import { TEXT, Icon, viewRoot } from "./ui.js";
import { loadIcons } from "./icons.js";
import { findNode } from "./layout-core.js";
import { versionsLabel, UPDATES_VIEW } from "./updates-core.js";
import { featureEnabled, getSetting, whenSettings } from "./settings.js";
import UpdatesWorker from "./updates-worker.js";
import { SAVE_ALL_KEY } from "./fileops-core.js";
import { NAV_KEY, stepLocation } from "./nav-core.js";
import { DIRTY_EDITORS_KEY } from "./untitled-core.js";
import { resolveWindowTitle, windowTitleSeparator } from "./window-title-core.js";
import { requestEditorSelection } from "./terminal-core.js";
import { toast } from "./log.js";

class HerdrVscodeTitlebar extends View {
  static MOD = "herdr-vscode-titlebar";
  static DEFAULT_WIDTH = 1200;
  static TRACK_MS = 300;
  static RESIZE_THRESHOLD = 4;
  static DEFAULT_LIGHTS_PADDING = 12;
  static TRAFFIC_LIGHTS_EXTRA = 64;
  static DISABLED_OPACITY = 0.4;
  static QUICK_MIN_WIDTH = 440;
  static QUICK_MAX_WIDTH = 720;
  static QUICK_WIDTH_RATIO = 0.42;
  static QUICK_TOP = 5;
  static QUICK_PADDING = 6;
  static CENTER_MIN_WIDTH = 200;
  static CENTER_MAX_WIDTH = 520;
  static CENTER_WIDTH_RATIO = 0.34;
  static GOTO_PREFIXES = { goto: "", commands: ">", symbols: "@", workspaceSymbols: "#", line: ":", help: "?" };
  static STEPS = { back: -1, forward: 1 };
  static VERSIONS_MIN_WIDTH = 900;

  /** @type {string|null} */
  nativeTitle = null;

  init(/** @type {any} */ given, /** @type {any} */ cx) {
    const options = props() ?? given ?? {};
    loadIcons(/** @type {any} */ (this), cx);
    if (options.goto) {
      return /** @type {any} */ (this).initQuick(options, cx);
    }
    this.width = HerdrVscodeTitlebar.DEFAULT_WIDTH;
    if (checking()) {
      return;
    }
    whenSettings(cx);
    this.updatesWorker = new UpdatesWorker();
    if (featureEnabled("updates")) {
      this.updatesWorker.start(cx);
    }
    cx.spawn(async (/** @type {any} */ cx) => {
      for (;;) {
        const command = await nextCommand();
        this.handleCommand(command);
        cx.notify();
      }
    });
  }

  handleCommand(/** @type {any} */ command) {
    if (command === "runSelectedText") {
      const focus = focused();
      const panel = /** @type {{shown?:string|null}|null} */ (shared("herdr-vscode.panel"));
      requestEditorSelection(focus?.pane ?? null, focus?.shown ?? focus?.terminal ?? panel?.shown ?? null, panes(), setShared, (title) => toast(HerdrVscodeTitlebar.MOD, { title, level: "warning" }));
      return;
    }
    if (command === "openQuickFile") {
      this.openQuickFile();
      return;
    }
    if (command === "saveAll") {
      setShared(SAVE_ALL_KEY, Number(shared(SAVE_ALL_KEY) ?? 0) + 1);
      return;
    }
    if (command === "openRecent") {
      this.openGoto("", true);
      return;
    }
    if (Object.hasOwn(HerdrVscodeTitlebar.GOTO_PREFIXES, command)) {
      this.openGoto(/** @type {Record<string, string>} */ (HerdrVscodeTitlebar.GOTO_PREFIXES)[command]);
    }

  }

  openQuickFile() {
    // The title bar outlives the Quick Open overlay and can await the host reply.
    const request = /** @type {any} */ (shared(QUICK_FILE_KEY));
    setShared(QUICK_FILE_KEY, null);
    if (!request) {
      return;
    }
    const { value, name, space, side } = request;
    if (!side) {
      void showInViewer("herdr-vscode-files", value, name, { quickOpen: true, space });
      return;
    }
    void createFileEditor("pane.split", { direction: "right" }, { space, fixed: true, file: value });
  }

  canGo(/** @type {any} */ step) {
    const space = spaces().find((s) => s.active);
    const all = /** @type {Record<string, any>} */ (shared(NAV_KEY) ?? {});
    const history = space && all[space.id];
    return Boolean(history && stepLocation(history, step, new Set(space.tabs.map((tab) => tab.id))));
  }

  // Quick Open sits over the command center, like VS Code's.
  openGoto(query = "", recent = false) {
    const width = Math.round(Math.min(HerdrVscodeTitlebar.QUICK_MAX_WIDTH, Math.max(HerdrVscodeTitlebar.QUICK_MIN_WIDTH, /** @type {any} */ (this).width * HerdrVscodeTitlebar.QUICK_WIDTH_RATIO)));
    const height = QO_HEAD + QO_ROWS * QO_ROW + HerdrVscodeTitlebar.QUICK_PADDING;
    const center = getSetting("quickOpen", "position", "top") === "center";
    const focus = focused();
    openOverlay({
      mod: HerdrVscodeTitlebar.MOD, kind: "popup", width, height,
      at: { x: Math.round((this.width - width) / 2), y: center ? Math.round((/** @type {any} */ (window()))?.height / 2 - height / 2) : HerdrVscodeTitlebar.QUICK_TOP }, props: { goto: { query, recent, pane: focus?.pane ?? null, terminal: focus?.shown ?? focus?.terminal ?? null } },
    });
  }

  static lightsPadding(/** @type {any} */ root, /** @type {any} */ win) {
    const zoom = /** @type {any} */ (settings()).zoom || 1;
    if (win?.platform === "macos" && !win.fullscreen && root?.traffic_lights) {
      return (root.traffic_lights[0] + HerdrVscodeTitlebar.TRAFFIC_LIGHTS_EXTRA) / zoom;
    }
    return HerdrVscodeTitlebar.DEFAULT_LIGHTS_PADDING;
  }

  // Like herdr's auto-update status item: "app 1.2.3 · core 0.4.0", then "↑ 1.2.4" when one waits.
  versions(/** @type {any} */ t, /** @type {any} */ stop) {
    if (!featureEnabled("updates")) {
      return div();
    }
    const label = versionsLabel(updates());
    if (!label) {
      return div();
    }
    return h_flex().id("tb-versions").h(24).px(6).mr(4).gap(6).flex_none().items_center().rounded(5).cursor_pointer()
      .text_size(TEXT.caption).text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.muted)).tooltip("Updates")
      .on_mouse_down("left", stop).on_click(() => run(`herdr-vscode-activity.${UPDATES_VIEW}`))
      .child(label.text)
      .when(Boolean(label.waiting), (el) => el.child(div().text_color(t.accent).font_medium().child(`↑ ${label.waiting}`)));
  }

  /** @param {ReturnType<typeof workspace>} ws @param {ReturnType<typeof window>} win */
  updateNativeTitle(ws, win) {
    if (checking() || !win) {
      return;
    }
    const template = getSetting("window", "title", "");
    let title = null;
    if (typeof template === "string" && template.trim()) {
      const focus = focused();
      const pane = !focus?.terminal ? focus?.pane : null;
      const file = pane ? fileEditors()[pane]?.value : null;
      const dirtyKey = file && pane ? /** @type {Record<string, string>|null} */ (shared(DIRTY_EDITORS_KEY))?.[pane] : undefined;
      const separator = windowTitleSeparator(getSetting("window", "titleSeparator"), win.platform);
      title = resolveWindowTitle(template, { workspace: ws, file, dirtyKey, separator });
    }
    if (title !== this.nativeTitle) {
      setWindowTitle(title);
      this.nativeTitle = title;
    }
  }

  render() {
    if (/** @type {any} */ (this).quick) {
      return /** @type {any} */ (this).renderQuick();
    }
    const t = /** @type {any} */ (theme());
    const root = /** @type {any} */ (layout());
    const win = window();
    const lights = HerdrVscodeTitlebar.lightsPadding(root, win);
    const stop = (/** @type {any} */ _e, /** @type {any} */ cx) => cx.stop_propagation();
    const ws = workspace();
    this.updateNativeTitle(ws, win);
    const label = ws?.name ?? (ctx().root?.name ?? "Herdr");
    const toggle = (/** @type {any} */ id, /** @type {any} */ icon, /** @type {any} */ tip, /** @type {any} */ on, /** @type {any} */ action) => div().id(`tb-${id}`).size(26).flex_none().flex().items_center().justify_center().rounded(5)
      .text_color(on ? t.foreground : t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(tip)
      .on_mouse_down("left", stop).on_click(action).child(Icon(icon, 15));
    const side = findNode(root, "sidebar");
    const bottom = findNode(root, "bottom");
    const right = findNode(root, "panel");
    const center = Math.min(HerdrVscodeTitlebar.CENTER_MAX_WIDTH, Math.max(HerdrVscodeTitlebar.CENTER_MIN_WIDTH, this.width * HerdrVscodeTitlebar.CENTER_WIDTH_RATIO));
    return viewRoot("herdr-vscode-titlebar", "Title bar", "region", h_flex).size_full().items_center().bg(t.canvas ?? t.chrome).text_size(TEXT.small)
      .on_size_change((size, cx) => {
        if (Math.abs(size.width - this.width) > HerdrVscodeTitlebar.RESIZE_THRESHOLD) {
          this.width = size.width;
          cx.notify();
        }
      })
      .child(h_flex().flex_1().min_w(0).h_full().pl(lights).gap(6).items_center()
        .child(div().id("tb-ws").px(6).h(24).flex().items_center().rounded(5).truncate().text_color(t.muted).font_medium()
          .hover((s) => s.bg(t.hover)).tooltip(ws?.file ? `Workspace: ${ws.file}` : "No workspace open")
          .on_mouse_down("left", stop)
          .on_click(() => { run("layout.select", { stack: "sidebar-views", child: "explorer" }); run("layout.show", { id: "sidebar" }); })
          .child(label)))
      .child(toggle("back", "back", "Go Back", false, () => run("herdr-vscode-tabs.back")).when(!this.canGo(-1), (el) => el.opacity(HerdrVscodeTitlebar.DISABLED_OPACITY)))
      .child(toggle("fwd", "forward", "Go Forward", false, () => run("herdr-vscode-tabs.forward")).when(!this.canGo(1), (el) => el.opacity(HerdrVscodeTitlebar.DISABLED_OPACITY)))
      .child(div().w(6))
      .child(h_flex().id("tb-cc").w(center).h(24).flex_none().px(8).gap(6).items_center().justify_center().rounded(6)
        .border_1().border_color(t.border).bg(t.input ?? t.background).text_color(t.dim).cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.muted)).tooltip("Search files by name (⌘P) · > for commands · ? for help")
        .on_mouse_down("left", stop).on_click(() => this.openGoto())
        .child(Icon("search", 12)).child(div().truncate().child(ws?.file ? `${label} (Workspace)` : label)))
      .child(h_flex().flex_1().min_w(0).h_full().pr(8).gap(2).items_center().justify_end()
        .when(this.width >= HerdrVscodeTitlebar.VERSIONS_MIN_WIDTH, (el) => el.child(this.versions(t, stop)))
        .when(getSetting("workbench", "layoutControl", true) !== false, (el) => el
          .child(toggle("look", "layout", "Customize Layout (Settings › Look)", false, () => run("app.settings", { section: "look" }))))
        .when(Boolean(side) && getSetting("workbench", "layoutControl", true) !== false, (el) => el.child(toggle("side", "sidebar", "Toggle Side Bar (⌘B)", !side.hidden, () => run("layout.toggle", { id: "sidebar" }))))
        .when(Boolean(bottom), (el) => el.child(toggle("bottom", "panel", "Toggle Panel (⌘J)", !bottom.hidden, () => run("herdr-vscode-activity.panel"))))
        .when(Boolean(right), (el) => el.child(toggle("right", "panel-right", "Toggle Right Panel", !right.hidden, () => run("layout.toggle", { id: "panel" }))))
        .when(Boolean(win?.buttons), (el) => el
          .child(toggle("min", "minus", "Minimize", false, () => run("window.minimize")))
          .child(toggle("max", "maximize", "Maximize", false, () => run("window.maximize")))
          .child(toggle("close", "x", "Close", false, () => run("window.close")))));
  }
}

Object.assign(HerdrVscodeTitlebar.prototype, quickMethods);
export default HerdrVscodeTitlebar;
