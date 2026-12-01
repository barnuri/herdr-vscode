import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, appHome, readTextFile } from "herdr";
import { FileIcon, TEXT } from "./ui.js";
import { blockedFeatureCapabilities } from "./blocked-features.js";
import { blockedProductIcon } from "./blocked-wiring-core.js";

export default class HerdrVscodeIcons extends View {
  static TABLE_PATH = "mods/herdr-vscode-icons/icons.json";
  static SAMPLES = [["src", true], [".github/workflows", true], ["package.json", false], ["main.ts", false], ["main.spec.ts", false], ["Dockerfile", false]];

  /** @param {any} _props @param {any} cx */
  init(_props, cx) {
    this.table = null;
    this.blockedIcons = blockedFeatureCapabilities();
    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        this.table = JSON.parse((await readTextFile(`${appHome()}/${HerdrVscodeIcons.TABLE_PATH}`)) ?? "null");
      } catch {}
      cx.notify();
    });
  }

  render() {
    const t = theme();
    return v_flex().id("herdr-vscode-icons").size_full().p(10).gap(4).bg(/** @type {`#${string}`} */ (t.background)).text_color(/** @type {`#${string}`} */ (t.foreground)).text_size(TEXT.body)
      .child(div().text_size(TEXT.caption).text_color(/** @type {`#${string}`} */ (t.dim)).child(this.table ? "vscode-icons (MIT)" : "Loading…"))
      .children(HerdrVscodeIcons.SAMPLES.map(([name, dir]) => h_flex().id(`s-${name}`).h(24).gap(8).items_center()
        .child(FileIcon(this.table, /** @type {string} */ (name), { dir: /** @type {boolean} */ (dir) })).child(div().child(blockedProductIcon(this.blockedIcons ?? {}, String(name), String(name))))));
  }
}
