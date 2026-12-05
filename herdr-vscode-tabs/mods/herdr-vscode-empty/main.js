import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, run } from "herdr";
import { TEXT, viewRoot } from "./ui.js";
import { EMPTY_SHORTCUTS } from "./web-mods-core.js";

// The placeholder herdr-vscode-tabs opens when the last tab closes, so the space stays open (VS Code's empty editor).
class HerdrVscodeEmpty extends View {
  static SHORTCUTS = EMPTY_SHORTCUTS.map((shortcut) => ({ ...shortcut, action: `herdr-vscode-${shortcut.action === "goto" ? "titlebar.goto" : shortcut.action === "newterm" ? "activity.newterm" : shortcut.action === "untitled" ? "tabs.untitled" : "activity.projects"}` }));
  static LABEL_WIDTH = 170;

  render() {
    const t = theme();
    return viewRoot("herdr-vscode-empty", "Welcome").size_full().items_center().justify_center().gap(10).bg(/** @type {`#${string}`} */ (t.background))
      .children(HerdrVscodeEmpty.SHORTCUTS.map((shortcut) => h_flex().id(`empty-${shortcut.id}`).gap(16).px(12).py(4).rounded(6)
        .cursor_pointer().hover((s) => s.bg(/** @type {`#${string}`} */ (t.hover))).on_click(() => run(shortcut.action))
        .child(div().w(HerdrVscodeEmpty.LABEL_WIDTH).text_right().text_size(TEXT.body).text_color(/** @type {`#${string}`} */ (t.muted)).child(shortcut.label))
        .child(div().text_size(TEXT.body).text_color(/** @type {`#${string}`} */ (t.dim)).child(shortcut.keys))));
  }
}

export default HerdrVscodeEmpty;
