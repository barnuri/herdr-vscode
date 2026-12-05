import { appHome, readTextFile } from "herdr";
import { getSetting } from "./settings.js";
import { resolveIconTheme } from "./icons-core.js";

const ICON_TABLE = "mods/herdr-vscode-icons/icons.json";

/** @param {{ icons: unknown }} view @param {{ spawn: (body: (cx: { notify: () => void }) => unknown) => unknown }} cx */
export function loadIcons(view, cx) {
  view.icons ??= null;
  cx.spawn(async (cx) => {
    try {
      const table = JSON.parse((await readTextFile(`${appHome()}/${ICON_TABLE}`)) ?? "null");
      // A null table makes FileIcon draw the plain outline glyph.
      view.icons = resolveIconTheme(getSetting("icons", "theme", "vscode-icons")) === "plain" ? null : table;
    } catch {
      view.icons = null;
    }
    cx.notify();
  });
}
