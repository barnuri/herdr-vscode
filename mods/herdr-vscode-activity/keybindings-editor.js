// The read-only Keyboard Shortcuts list (VS Code's Keyboard Shortcuts editor, without rebinding):
// every key binding in keys.json and every command without a key, from Herdr's commands() and
// each installed mod.json palette. Rebinding is keys.json's job (Open Keyboard Shortcuts (JSON)).
import { div } from "gpui-kit";
import { v_flex, h_flex, Input, InputState, v_virtual_list, Scrollbar } from "gpui-base";
import { theme, exec, readTextFile, appHome, commands, keys, checking, window } from "herdr";
import { shortcutRows, filterShortcuts, parseManifests } from "./keybindings-core.js";
import { keyLabel } from "./quickopen-core.js";
import { showInViewer } from "./tabs.js";
import { Icon, IconButton, TEXT } from "./ui.js";
import { partialKeybindings } from "./blocked-features.js";
import { partialFeatureWiring } from "./partial-feature-core.js";

export function applyFutureKeybinding(command) {
  const prepared = partialFeatureWiring("ST-08", partialKeybindings());
  return prepared.apply ? prepared.apply({ command }) : false;
}

const ROW_HEIGHT = 26;
// The search box is mounted on the first render, after init: focus again once it exists.
const QUERY_FOCUS_RETRY_MS = 300;
const KEY_COLUMN = 170;
const WHEN_COLUMN = 170;
const SOURCE_COLUMN = 170;
const SCAN_TIMEOUT_MS = 10000;
const KEYS_FILE = "keys.json";
const MOD_FILE = "mod.json";
// Prints the folder name of every installed mod with a mod.json.
const LIST_SCRIPT = 'for d in "$1"/*/; do if [ -f "$d$2" ]; then basename "$d"; fi; done; exit 0';

/** @param {string} label @param {number} width */
const heading = (label, width) => div().w(width).flex_none().child(label);

export const openKeybindingsJson = () => showInViewer("herdr-vscode-files", { root: appHome(), on: null, rel: KEYS_FILE, edit: true }, KEYS_FILE);

async function loadManifests() {
  const listing = await exec("sh", ["-c", LIST_SCRIPT, "herdr-vscode-mods", `${appHome()}/mods`, MOD_FILE], { timeout: SCAN_TIMEOUT_MS }).catch(/** @returns {null} */ () => null);
  const mods = (listing?.stdout ?? "").split("\n").filter(Boolean);
  const files = await Promise.all(mods.map(async (mod) => ({ mod, text: await readTextFile(`${appHome()}/mods/${mod}/${MOD_FILE}`).catch(/** @returns {null} */ () => null) })));
  return parseManifests(files);
}

/** @type {Object<string, any>} */
export const keybindingsEditorMethods = {
  /** @param {any} cx */
  initKeybindingsEditor(cx) {
    this.query = InputState.new({ placeholder: "Type to search in keybindings" });
    this.query.on("change", (/** @type {any} */ _e, /** @type {any} */ cx) => cx.notify());
    this.query.focus();
    cx.timer.after(QUERY_FOCUS_RETRY_MS, () => this.query.focus());
    this.palettes = [];
    this.manifestBindings = [];
    this.reloadPalettes(cx);
  },

  /** @param {any} cx */
  reloadPalettes(cx) {
    if (checking()) {
      return;
    }
    cx.spawn(async (/** @type {any} */ cx) => {
      const found = await loadManifests();
      this.palettes = found.palettes;
      this.manifestBindings = found.bindings;
      cx.notify();
    });
  },

  /** @param {any[]} runtime @param {any[]} manifests */
  mergeManifestBindings(runtime, manifests) {
    const present = new Set(runtime.map((binding) => `${binding.section}\0${binding.keys}`));
    return [...runtime, ...manifests.filter((binding) => !present.has(`${binding.section}\0${binding.keys}`))];
  },

  /** @param {any} t @param {import("./keybindings-core.js").ShortcutRow} row @param {boolean} mac */
  shortcutRow(t, row, mac) {
    return h_flex().w_full().h(ROW_HEIGHT).px(16).gap(8).items_center().hover((/** @type {any} */ style) => style.bg(t.hover))
      .tooltip(`${row.action}${row.words ? `\n${row.words}` : ""}\nRead-only: change keys in keys.json`)
      .child(h_flex().flex_1().min_w(0).gap(8).items_center()
        .child(div().flex_none().max_w(360).truncate().text_color(t.foreground).child(row.title))
        .child(div().flex_1().min_w(0).truncate().text_size(TEXT.caption).text_color(t.dim).child(row.action)))
      .child(div().w(KEY_COLUMN).flex_none().child(row.keys
        ? div().px(5).h(18).flex().items_center().self_start().rounded(3).border_1().border_color(t.border).bg(t.raised).text_size(TEXT.caption).text_color(t.muted).child(keyLabel(row.keys, mac))
        : div().text_color(t.dim).child("")))
      .child(div().w(WHEN_COLUMN).flex_none().truncate().text_color(t.muted).child(row.when ?? ""))
      .child(div().w(SOURCE_COLUMN).flex_none().truncate().text_color(t.muted).child(row.source));
  },

  renderKeybindingsEditor() {
    const t = /** @type {any} */ (theme());
    const mac = window()?.platform === "macos";
    const bindings = this.mergeManifestBindings(keys() ?? [], this.manifestBindings);
    const all = shortcutRows({ commands: /** @type {any} */ (commands() ?? []), bindings, palettes: this.palettes });
    const rows = filterShortcuts(all, this.query.value(), mac);
    const listId = `kb-${rows.length}`;
    return v_flex().id("herdr-vscode-keybindings").size_full().bg(t.background).text_color(t.foreground).text_size(TEXT.small)
      .child(v_flex().flex_none().px(16).pt(14).pb(8).gap(8)
        .child(h_flex().gap(6).items_center()
          .child(h_flex().flex_1().h(30).px(8).gap(6).items_center().rounded(3).border_1().border_color(t.input ?? t.border).bg(t.chrome)
            .child(Icon("search", 14)).child(Input.new(this.query).flex_1().h(26).text_size(TEXT.body)))
          .child(IconButton({ id: "kb-refresh", icon: "refresh", label: "Reload the mods' commands", onClick: (/** @type {any} */ cx) => this.reloadPalettes(cx) }))
          .child(IconButton({ id: "kb-json", icon: "file-code", label: "Open Keyboard Shortcuts (JSON)", onClick: () => openKeybindingsJson() })))
        .child(div().text_size(TEXT.caption).text_color(t.dim).child(`${rows.length} of ${all.length} · read-only; search by command, key (⌘P, cmd+p), when or source`)))
      .child(h_flex().flex_none().h(ROW_HEIGHT).px(16).gap(8).items_center().border_b_1().border_color(t.border).text_size(TEXT.caption).font_semibold().text_color(t.muted)
        .child(div().flex_1().child("Command")).child(heading("Keybinding", KEY_COLUMN)).child(heading("When", WHEN_COLUMN)).child(heading("Source", SOURCE_COLUMN)))
      .child(div().id("kb-rows").flex_1().min_h(0).relative()
        .child(v_virtual_list(listId, rows.length, ROW_HEIGHT, (index) => `${rows[index]?.action}|${rows[index]?.keys}|${rows[index]?.when}|${index}`,
          (range) => rows.slice(range.start, range.end).map((row) => this.shortcutRow(t, row, mac))).size_full())
        .child(Scrollbar.vertical(listId).viewport_from_layout().absolute().inset_0()));
  },
};
