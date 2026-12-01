// EX-05 Open Editors: an Explorer section that lists the active space's editor tabs. A click
// selects the tab; the x asks herdr-vscode-tabs to close it (its close checks unsaved files).
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, spaces, panes, run, setShared } from "herdr";
import { describeTab, tabIcon } from "./kinds.js";
import { SectionHead, sectionOpen } from "./side-sections.js";
import { openEditorTabs } from "./terminal-core.js";
import { terminalsInPanel } from "./settings.js";
import { TEXT, Icon } from "./ui.js";

const ROW_HEIGHT = 22;
const REFRESH_MS = 500;
const TABS_CMD_KEY = "herdr-vscode.tabs.cmd";
const ID_RADIX = 36;
const ID_SUFFIX_END = 7;

/** @param {string} tab */
const postClose = (tab) => setShared(TABS_CMD_KEY, { cmd: "close", tab, id: `${Date.now()}-${Math.random().toString(ID_RADIX).slice(2, ID_SUFFIX_END)}` });

/** @type {Object<string, any>} */
export const openEditorsMethods = {
  /** @param {any} initProps @param {any} cx */
  initOpenEditors(initProps, cx) {
    this.section = initProps.block ?? "open-editors";
    this.oeKey = "";
    // Tabs change without an event this view gets: re-render when the list changes.
    cx.timer.every(REFRESH_MS, (/** @type {any} */ cx) => {
      const space = spaces().find((candidate) => candidate.active);
      const key = JSON.stringify(openEditorTabs(space, panes(), terminalsInPanel()).map((tab) => [tab.id, tab.name, tab.active]));
      if (key !== this.oeKey) {
        this.oeKey = key;
        cx.notify();
      }
    });
  },

  renderOpenEditors() {
    const t = /** @type {any} */ (theme());
    const open = sectionOpen(this.section);
    const space = spaces().find((candidate) => candidate.active);
    const tabs = openEditorTabs(space, panes(), terminalsInPanel());
    const root = v_flex().id("herdr-vscode-open-editors").size_full().bg(t.chrome).text_color(t.foreground).overflow_hidden()
      .child(SectionHead(t, { block: this.section, title: "Open Editors", open, count: tabs.length }));
    if (!open) {
      return root;
    }
    if (!tabs.length) {
      return root.child(div().px(20).py(6).text_size(TEXT.small).text_color(t.dim).child("No open editors."));
    }
    return root.child(v_flex().id("oe-rows").flex_1().min_h(0).overflow_y_scrollbar().children(tabs.map((tab) => {
      const described = describeTab(tab, space?.id);
      return h_flex().id(`oe-${tab.id}`).h(ROW_HEIGHT).flex_none().pl(20).pr(6).gap(6).items_center().cursor_pointer()
        .bg(tab.active ? t.selected : "#00000000").when(!tab.active, (el) => el.hover((style) => style.bg(t.hover)))
        .tooltip(described.context ? `${described.label}\n${described.context}` : described.label)
        .on_click(() => run("tab.select", { id: tab.id }))
        .child(tabIcon(described, this.icons, 14))
        .child(div().flex_none().max_w_full().truncate().text_size(TEXT.small).child(described.label))
        .child(div().flex_1().min_w(0).truncate().text_size(TEXT.caption).text_color(t.dim).child(described.context ?? ""))
        .child(div().id(`oe-x-${tab.id}`).flex_none().size(16).flex().items_center().justify_center().rounded(3).hover((style) => style.bg(t.hover))
          .on_click((/** @type {any} */ _event, /** @type {any} */ cx) => {
            cx.stop_propagation();
            postClose(tab.id);
          })
          .child(Icon("x", 12).text_color(t.dim)));
    })));
  },
};
