// The Keyboard Shortcuts editor (VS Code's): every key binding in keys.json and every command
// without a key, from Herdr's commands() and each installed mod.json palette. Click a row to change
// its key, set a key on a command without one, or remove it: the edit writes keys.json and keeps
// every other entry. Herdr applies keys.json on its next reload (X14).
import { div } from "gpui-kit";
import { v_flex, h_flex, Input, InputState, v_virtual_list, Scrollbar } from "gpui-base";
import { theme, exec, readTextFile, writeTextFile, appHome, commands, keys, checking, window } from "herdr";
import { shortcutRows, filterShortcuts, parseManifests, editKeysJson } from "./keybindings-core.js";
import { keyLabel } from "./quickopen-core.js";
import { showInViewer } from "./tabs.js";
import { Icon, IconButton, Button, TEXT } from "./ui.js";
import { logError, toast } from "./log.js";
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

/** @param {{action: string, keys: string | null, when: string | null} | undefined} row @param {number} index The virtual list key and the row element id: they must match. */
const rowKey = (row, index) => `kb-row-${index}-${row?.action}|${row?.keys}|${row?.when}`;

/** @param {string} label @param {number} width */
const heading = (label, width) => div().w(width).flex_none().child(label);

// child() throws for anything but an element or a string: a row field can be missing or not text.
/** @param {unknown} value */
const cell = (value) => (typeof value === "string" ? value : value == null ? "" : String(value));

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
    this.keyInput = InputState.new({ placeholder: "New key, e.g. cmd-shift-o" });
    this.keyInput.on("submit", (/** @type {any} */ _e, /** @type {any} */ cx) => this.saveKeyEdit(cx, false));
    /** @type {import("./keybindings-core.js").ShortcutRow | null} */
    this.editRow = null;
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

  /** @param {import("./keybindings-core.js").ShortcutRow} row @param {any} cx */
  startKeyEdit(row, cx) {
    this.editRow = row;
    this.keyInput.set_value(row.keys ?? "");
    this.keyInput.focus();
    cx.notify();
  },

  // Writes the typed key (or removes the key) into keys.json; the file is re-read first and the write
  // fails when it changed since, so a concurrent edit is never overwritten.
  /** @param {any} cx @param {boolean} remove */
  saveKeyEdit(cx, remove) {
    const row = this.editRow;
    if (!row || checking()) {
      return;
    }
    const typed = String(this.keyInput.value() ?? "");
    cx.spawn(async (/** @type {any} */ cx) => {
      const path = `${appHome()}/${KEYS_FILE}`;
      try {
        const text = await readTextFile(path);
        const edit = editKeysJson(text, { section: row.section ?? "global", oldKeys: row.keys, newKeys: remove ? null : typed, action: row.action });
        if (!edit.ok) {
          toast("herdr-vscode-activity", { title: "Keybinding not saved", body: edit.error, level: "warning" });
          return;
        }
        await writeTextFile(path, edit.text, text);
        this.editRow = null;
        toast("herdr-vscode-activity", { title: remove ? "Keybinding removed" : "Keybinding saved", body: `${path}. Reload Herdr to apply it.`, level: "success" });
      } catch (error) {
        logError("herdr-vscode-activity", "keybinding write failed", error);
        toast("herdr-vscode-activity", { title: "Keybinding not saved", body: String(/** @type {any} */ (error)?.message ?? error), level: "error" });
      }
      cx.notify();
    });
  },

  /** @param {any} t */
  keyEditBar(t) {
    const row = this.editRow;
    if (!row) {
      return null;
    }
    return h_flex().flex_none().mx(16).mb(8).px(8).py(6).gap(8).items_center().rounded(3).border_1().border_color(t.border).bg(t.raised)
      .child(div().flex_none().max_w(300).truncate().text_color(t.foreground).child(`${cell(row.title)} (${row.when ?? "always"})`))
      .child(Input.new(this.keyInput).w(200).h(26).text_size(TEXT.body))
      .child(Button({ id: "kb-save", label: "Save", primary: true, onClick: (/** @type {any} */ cx) => this.saveKeyEdit(cx, false) }))
      .when(Boolean(row.keys), (/** @type {any} */ el) => el.child(Button({ id: "kb-remove", label: "Remove", danger: true, onClick: (/** @type {any} */ cx) => this.saveKeyEdit(cx, true) })))
      .child(Button({ id: "kb-cancel", label: "Cancel", onClick: (/** @type {any} */ cx) => { this.editRow = null; cx.notify(); } }));
  },

  /** @param {any} t @param {import("./keybindings-core.js").ShortcutRow} row @param {boolean} mac @param {number} index */
  shortcutRow(t, row, mac, index) {
    return h_flex().id(rowKey(row, index)).cursor_pointer().w_full().h(ROW_HEIGHT).px(16).gap(8).items_center().hover((/** @type {any} */ style) => style.bg(t.hover))
      .tooltip(`${row.action}${row.words ? `\n${row.words}` : ""}\nClick to change the key (writes keys.json)`)
      .child(h_flex().flex_1().min_w(0).gap(8).items_center()
        .child(div().flex_none().max_w(360).truncate().text_color(t.foreground).child(cell(row.title)))
        .child(div().flex_1().min_w(0).truncate().text_size(TEXT.caption).text_color(t.dim).child(cell(row.action))))
      .child(div().w(KEY_COLUMN).flex_none().child(row.keys
        ? div().px(5).h(18).flex().items_center().self_start().rounded(3).border_1().border_color(t.border).bg(t.raised).text_size(TEXT.caption).text_color(t.muted).child(cell(keyLabel(row.keys, mac)))
        : div().text_color(t.dim).child("")))
      .child(div().w(WHEN_COLUMN).flex_none().truncate().text_color(t.muted).child(cell(row.when)))
      .child(div().w(SOURCE_COLUMN).flex_none().truncate().text_color(t.muted).child(cell(row.source)));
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
        .child(div().text_size(TEXT.caption).text_color(t.dim).child(`${rows.length} of ${all.length} · click a row to change its key; search by command, key (⌘P, cmd+p), when or source`)))
      .when(Boolean(this.editRow), (/** @type {any} */ el) => el.child(this.keyEditBar(t)))
      .child(h_flex().flex_none().h(ROW_HEIGHT).px(16).gap(8).items_center().border_b_1().border_color(t.border).text_size(TEXT.caption).font_semibold().text_color(t.muted)
        .child(div().flex_1().child("Command")).child(heading("Keybinding", KEY_COLUMN)).child(heading("When", WHEN_COLUMN)).child(heading("Source", SOURCE_COLUMN)))
      .child(div().id("kb-rows").flex_1().min_h(0).relative()
        .child(v_virtual_list(listId, rows.length, ROW_HEIGHT, (index) => rowKey(rows[index], index),
          (range) => rows.slice(range.start, range.end).map((row, offset) => this.shortcutRow(t, row, mac, range.start + offset)))
          .on_item_click((/** @type {string} */ key, /** @type {any} */ cx) => {
            const row = rows.find((candidate, index) => rowKey(candidate, index) === key);
            if (row) {
              this.startKeyEdit(row, cx);
            }
          }).size_full())
        .child(Scrollbar.vertical(listId).viewport_from_layout().absolute().inset_0()));
  },
};
