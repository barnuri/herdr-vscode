import { div } from "gpui-kit";
import { v_flex, h_flex, Input, InputState } from "gpui-base";
import { theme, props, closeOverlay, openOverlay, machines, spaces, panes, run, shared, setShared, exec } from "herdr";
import { floatingEditorOverlay, machineMenuItems } from "./blocked-workbench-core.js";
import { describeTab, tabIcon, repoColor } from "./kinds.js";
import { TEXT, Icon } from "./ui.js";
import { AUTOSAVE_DEFAULT, AUTOSAVE_OFF, AUTOSAVE_AFTER_DELAY, autoSaveMode } from "./fileops-core.js";
import { getSetting, setSetting, terminalsInPanel } from "./settings.js";
import { isTerminalTab } from "./terminal-core.js";

const ROW = 32;
const MAX_VISIBLE_ROWS = 12;
const UNRANKED = 1e6;
const ID_RADIX = 36;
const ID_SUFFIX = [2, 7];
const CMD_KEY = "herdr-vscode.tabs.cmd";
const MRU_KEY = "herdr-vscode.tabs.mru";
const PINNED_KEY = "herdr-vscode.tabs.pinned";
const TRANSPARENT = "#00000000";
const NEEDS_YOU = ["blocked", "done"];

/** @typedef {{ id: string, name?: string, active?: boolean, index?: number, status?: string, settled?: boolean, [key: string]: unknown }} Tab */
/** @typedef {{ id: string, active?: boolean, tabs?: Tab[], [key: string]: unknown }} Space */
/** @typedef {{ kind?: string, label: string, context?: string, preview?: boolean, repo?: string, [key: string]: unknown }} TabDescription */
/** @typedef {{ [key: string]: any }} Theme */
/** @typedef {any} HostContext */
/** @typedef {{ id: string, icon?: string, label?: string, sep?: boolean, twice?: boolean, run?: () => unknown, [key: string]: unknown }} MenuItem */

// Popups close as soon as you choose, so follow-up work is posted to the bar.
/** @param {{ cmd: string, tab?: string, [key: string]: unknown }} cmd */
export const postTabs = (cmd) => setShared(CMD_KEY, { ...cmd, id: `${Date.now()}-${Math.random().toString(ID_RADIX).slice(...ID_SUFFIX)}` });

// With terminal.inPanel, terminal tabs live in the bottom panel, not among the editor tabs.
/** @param {Space | null | undefined} space */
export const visibleTabs = (space) => {
  const hideTerminals = terminalsInPanel();
  const allPanes = hideTerminals ? panes() : [];
  return (space?.tabs ?? []).filter((tab) => !tab.settled && !(hideTerminals && isTerminalTab(tab.id, allPanes)));
};
/** @param {TabDescription} described */
const isItalic = (described) => (described.kind === "preview" || described.kind === "diff" ? described.preview : false);

/**
 * @typedef {{ list?: { mode: "switch" | "list" }, filter?: any, cursor?: number, listFocus?: any, icons?: unknown, armed?: string, menu?: { tab: string, preview?: boolean }, constructor: { closeTab: (tab: Tab, reason?: string) => void }, [key: string]: unknown }} PopupHost
 */

/** @type {Record<string, any>} */
export const popupMethods = {
  /** @param {{ list: { mode: "switch" | "list" } }} options */
  initList(options) {
    this.list = options.list;
    const switching = options.list.mode === "switch";
    this.filter = InputState.new({ placeholder: switching ? "Switch to tab" : "Search tabs" });
    this.filter.on("change", (/** @type {any} */ _e, /** @type {any} */ cx) => { this.cursor = 0; cx.notify(); });
    this.filter.on("submit", (/** @type {any} */ _e, /** @type {any} */ cx) => this.chooseAt(this.cursor ?? 0, cx));
    this.filter.focus();
    this.cursor = switching ? 1 : 0;
  },

  listedTabs() {
    const space = /** @type {Space | undefined} */ (/** @type {unknown} */ (spaces().find((s) => s.active)));
    let tabs = visibleTabs(space);
    if (this.list.mode === "switch") {
      const mru = /** @type {{ [spaceId: string]: string[] }} */ (shared(MRU_KEY) ?? {})[space?.id ?? ""] ?? [];
      /** @param {Tab} tab */
      const rank = (tab) => {
        if (tab.active) {
          return -1;
        }
        const position = mru.indexOf(tab.id);
        return position < 0 ? UNRANKED + (tab.index ?? 0) : position;
      };
      tabs = [...tabs].sort((a, b) => rank(a) - rank(b));
    }
    const query = this.filter.value().trim().toLowerCase();
    return tabs
      .map((tab) => ({ t: tab, d: describeTab(/** @type {any} */ (tab), space.id) }))
      .filter(({ d }) => !query || `${d.label} ${d.context}`.toLowerCase().includes(query));
  },

  /** @param {number} index @param {HostContext} _cx */
  chooseAt(index, _cx) {
    const item = this.listedTabs()[index];
    if (item) {
      run("tab.select", { id: item.t.id });
    }
    closeOverlay(props()?.overlay);
  },

  /** @param {any} event @param {number} cur @param {number} count @param {HostContext} cx */
  onListKey(event, cur, count, cx) {
    const shift = Boolean(event.modifiers?.shift);
    if (event.key === "down" || (event.key === "tab" && !shift)) {
      this.cursor = Math.min(count - 1, cur + 1);
      cx.stop_propagation();
      cx.notify();
    } else if (event.key === "up" || (event.key === "tab" && shift)) {
      this.cursor = Math.max(0, cur - 1);
      cx.stop_propagation();
      cx.notify();
    } else if (event.key === "enter") {
      cx.stop_propagation();
      this.chooseAt(cur, cx);
    } else if (event.key === "escape") {
      cx.stop_propagation();
      closeOverlay(props()?.overlay);
    }
  },

  /** @param {Theme} t @param {{ t: Tab, d: TabDescription }} item @param {number} index @param {number} cur */
  listRow(t, { t: tab, d: described }, index, cur) {
    return h_flex().id(`lt-${tab.id}`).h(ROW).flex_none().px(8).gap(8).items_center().rounded(6).cursor_pointer()
      .bg(index === cur ? t.selected : TRANSPARENT).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => this.chooseAt(index, cx))
      .child(div().w(3).h(16).flex_none().rounded(2).when(Boolean(described.repo), (el) => el.bg(repoColor(described.repo, t))))
      .child(tabIcon(described, this.icons))
      .child(div().flex_none().max_w(220).truncate().text_size(TEXT.small).when(isItalic(described), (el) => el.italic()).child(described.label))
      .child(div().flex_1().min_w(0).truncate().text_size(TEXT.caption).text_color(t.dim).child(described.context))
      .when(tab.status === "working", (el) => el.child(Icon("spinner", 11).text_color(t.working).spin(900)))
      .when(NEEDS_YOU.includes(tab.status), (el) => el.child(div().size(6).rounded(3).bg(t[tab.status])))
      .when(tab.active, (el) => el.child(div().text_size(TEXT.caption).text_color(t.dim).child("current")));
  },

  renderList() {
    const t = /** @type {any} */ (theme());
    const items = this.listedTabs();
    const cur = Math.min(this.cursor ?? 0, Math.max(0, items.length - 1));
    return v_flex().id("herdr-vscode-tabs-list").size_full().p(6).gap(4).bg(t.popover ?? t.surface).text_color(t.foreground)
      .track_focus(this.listFocus)
      .on_key_down((event, cx) => this.onListKey(event, cur, items.length, cx))
      .child(h_flex().h(30).flex_none().px(8).gap(6).items_center().rounded(6).border_1().border_color(t.accent).bg(t.input ?? t.background)
        .child(Icon("search", 12).text_color(t.dim)).child(Input.new(this.filter).flex_1().h(28).text_size(TEXT.small))
        .child(div().text_size(TEXT.caption).text_color(t.dim).child(`${items.length}`)))
      .child(v_flex().id("herdr-vscode-tabs-rows").flex_none().h(Math.max(ROW, Math.min(MAX_VISIBLE_ROWS, items.length) * (ROW + 1))).overflow_y_scrollbar().gap(1)
        .children(items.map((/** @type {any} */ item, /** @type {any} */ index) => this.listRow(t, item, index, cur))))
      .when(!items.length, (el) => el.child(div().p(8).text_size(TEXT.small).text_color(t.dim).child("No matching tabs.")));
  },

  /** @param {{ tab: string, preview?: boolean }} menu */
  menuItems(menu) {
    const space = /** @type {Space | undefined} */ (/** @type {unknown} */ (spaces().find((s) => s.active)));
    const tabs = visibleTabs(space);
    const index = tabs.findIndex((tab) => tab.id === menu.tab);
    const others = tabs.filter((tab) => tab.id !== menu.tab);
    const right = tabs.slice(index + 1);
    const pinned = Boolean(/** @type {{ [key: string]: unknown }} */ (shared(PINNED_KEY) ?? {})[menu.tab]);
    const autoSaveOn = autoSaveMode(getSetting("files", "autoSave", AUTOSAVE_DEFAULT)) !== AUTOSAVE_OFF;
    const current = tabs[index];
    const described = current && space ? describeTab(/** @type {any} */ (current), space.id) : null;
  const root = described?.value?.root?.trim();
  const relOrPath = described?.value?.rel?.trim() ?? described.value.path?.trim();
  const filePath = root and relOrPath ? f"{root}/{relOrPath}" : null;
    const floating = described?.value ? floatingEditorOverlay({ root: described.value.root, rel: described.value.rel ?? described.value.path }, space?.id, {}) : null;
    const remotes = machineMenuItems(machines());
    return [
      menu.preview && { id: "keep", icon: "check", label: "Keep Open", run: () => postTabs({ cmd: "keep", tab: menu.tab }) },
      { id: "pin", icon: pinned ? "minus" : "up", label: pinned ? "Unpin" : "Pin", run: () => postTabs({ cmd: pinned ? "unpin" : "pin", tab: menu.tab }) },
      { id: "rename", icon: "pencil", label: "Rename…", run: () => run("tab.rename", { id: menu.tab }) },
      filePath && { id: "copyPath", icon: "copy", label: "Copy Path", copy: filePath },
      filePath && { id: "reveal", icon: "folder", label: "Reveal in Finder", run: () => exec("open", ["-R", "--", filePath]).catch(/** @returns {void} */ () => {}) },
      floating && { id: "floatEditor", icon: "external", label: "Open in Floating Window", run: () => openOverlay(floating) },
      // Split acts on the active tab, so the row shows only for it.
      current?.active && { id: "splitDown", icon: "split", label: "Split Down", run: () => /** @type {any} */ (this.constructor).splitEditor("down") },
      { sep: true, id: "s1" },
      { id: "close", icon: "x", label: "Close", run: () => { const tab = tabs.find((candidate) => candidate.id === menu.tab); if (tab) /** @type {any} */ (this.constructor).closeTab(tab, "menu Close"); } },
      others.length && { id: "others", icon: "x", label: `Close Others (${others.length})`, twice: true, run: () => others.forEach((tab) => /** @type {any} */ (this.constructor).closeTab(tab, "menu Close Others")) },
      right.length && { id: "right", icon: "x", label: `Close to the Right (${right.length})`, twice: true, run: () => right.forEach((tab) => /** @type {any} */ (this.constructor).closeTab(tab, "menu Close to the Right")) },
      { id: "closeAll", icon: "x", label: "Close All", twice: true, run: () => this.closeTabs(tabs, "menu Close All") },
      { id: "closeSaved", icon: "x", label: "Close Saved", twice: true, run: () => this.closeTabs(tabs, "menu Close Saved", true) },
      { id: "settle", icon: "archive", label: "Put Away (keeps running)", run: () => run("tab.settle", { id: menu.tab }) },
      remotes.length && { sep: true, id: "s3" },
      ...remotes.map((remote) => ({ id: remote.id, icon: "remote", label: remote.label, run: () => remote.ready && run("space.new", { machine: remote.machine }) })),
      { sep: true, id: "s2" },
      { id: "autosave", icon: autoSaveOn ? "check" : "minus", label: autoSaveOn ? "Auto Save: on (after delay)" : "Auto Save: off", run: () => setSetting("files", "autoSave", autoSaveOn ? AUTOSAVE_OFF : AUTOSAVE_AFTER_DELAY) },
    ].filter(Boolean);
  },

  // Closing several tabs ends their terminals: the first click arms it, the second does it.
  /** @param {Tab[]} tabs @param {string} reason @param {boolean} [savedOnly] Close Saved: keep the tabs with unsaved changes. */
  closeTabs(tabs, reason, savedOnly = false) {
    tabs.filter((tab) => !savedOnly || !(/** @type {any} */ (this.constructor)).dirtyPane(tab)).forEach((tab) => /** @type {any} */ (this.constructor).closeTab(tab, reason));
  },

  // Closing several tabs ends their terminals: the first click arms it, the second does it.
  /** @param {MenuItem} item @param {HostContext} cx */
  clickMenuItem(item, cx) {
    if (item.twice && this.armed !== item.id) {
      this.armed = item.id;
      return cx.notify();
    }
    if (item.copy) {
      cx.write_to_clipboard(item.copy);
    } else {
      item.run();
    }
    closeOverlay(props()?.overlay);
  },

  /** @param {Theme} t @param {MenuItem} item */
  menuRow(t, item) {
    if (item.sep) {
      return div().id(item.id).h(1).my(4).flex_none().bg(t.border);
    }
    const armed = this.armed === item.id;
    return h_flex().id(`tm-${item.id}`).h(28).flex_none().px(8).gap(8).items_center().rounded(6).cursor_pointer().hover((s) => s.bg(t.hover))
      .when(armed, (el) => el.bg(t.ansi1).text_color(t.background))
      .on_click((_e, cx) => this.clickMenuItem(item, cx))
      .child(Icon(item.icon, 13).text_color(armed ? t.background : t.dim))
      .child(div().flex_1().truncate().child(armed ? `${item.label}: click again` : item.label));
  },

  renderMenu() {
    const t = /** @type {any} */ (theme());
    return v_flex().id("herdr-vscode-tabs-menu").size_full().p(6).bg(t.popover ?? t.surface).text_color(t.foreground).text_size(TEXT.small)
      .children(this.menuItems(this.menu).map((/** @type {any} */ item) => this.menuRow(t, item)));
  },
};
