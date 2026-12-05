// Key bindings for mod views as GPUI actions, not hand-written `on_key_down` handlers.
// A view declares `key_context(CONTEXT)` and `on_action(name, ...)`. `cx.bind_keys` maps a chord to the action
// only where that context is in the focus path, so the chord does nothing while focus is in another view.
// Pure logic: the host context is passed in, nothing here imports `herdr` or `gpui-kit`.

/** Key context of a popup list menu (a context menu, a picker). */
export const MENU_CONTEXT = "HerdrVscodeMenu";

/** @typedef {{ keystroke: string, action: string, context?: string }} KeyBinding */

/** Action name for a menu command. @param {"next" | "prev" | "choose" | "dismiss"} command @returns {string} */
export function menuAction(command) {
  return `herdr-vscode.menu.${command}`;
}

/** @type {readonly [string, "next" | "prev" | "choose" | "dismiss"][]} */
const MENU_KEYS = [["down", "next"], ["up", "prev"], ["enter", "choose"], ["escape", "dismiss"]];

/** @returns {KeyBinding[]} bindings of the popup list menu, all scoped to MENU_CONTEXT */
export function menuBindings() {
  return MENU_KEYS.map(([keystroke, command]) => ({ keystroke, action: menuAction(command), context: MENU_CONTEXT }));
}

/**
 * The selected row after a move, clamped to the list.
 * @param {number} selected
 * @param {number} count rows in the list
 * @param {number} delta
 * @returns {number}
 */
export function moveSelection(selected, count, delta) {
  return Math.min(Math.max(count - 1, 0), Math.max(0, selected + delta));
}

/** Ids already bound by this script runtime. A keymap is the app's, so one install is enough. @type {Set<string>} */
const installedIds = new Set();

/**
 * Install `bindings` once per id. Binding twice would register every chord twice.
 * Call it from `init`: `bind_keys` is illegal from `render`.
 * @param {{ bind_keys?: (bindings: KeyBinding[]) => number }} cx host context
 * @param {string} id
 * @param {KeyBinding[]} bindings
 * @param {Set<string>} [installed]
 * @returns {boolean} true when this call installed them
 */
export function installBindings(cx, id, bindings, installed = installedIds) {
  if (installed.has(id) || typeof cx.bind_keys !== "function") {
    return false;
  }
  cx.bind_keys(bindings);
  installed.add(id);
  return true;
}
