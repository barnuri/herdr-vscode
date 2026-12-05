// Pure logic for the Keyboard Shortcuts editor: one row per key binding (keys.json, from
// keys()) plus one row per command without a key (Herdr's commands() and every mod.json palette),
// a word search over the rows, and the keys.json text edit that rebinds or removes a key.
import { commandLabel, keyLabel } from "./quickopen-core.js";

/** @typedef {{ name: string, description?: string, about?: string, args?: Array<{ name: string, required?: boolean }> }} CommandSpec */
/** @typedef {{ section: string, keys: string, action: unknown }} Binding */
/** @typedef {{ title?: string, command?: string, args?: Record<string, unknown> | null, words?: string }} PaletteEntry */
/** @typedef {{ mod: string, entries: PaletteEntry[] }} ModPalette */
/** @typedef {{ title: string, action: string, keys: string | null, when: string | null, section: string | null, source: string, words: string }} ShortcutRow */

export const HERDR_SOURCE = "Herdr";

// A palette entry's action as keys.json would write it: "cmd", "cmd:value" for one plain argument,
// else the object form supported for app commands.
/** @param {PaletteEntry} entry */
export function paletteAction(entry) {
  const command = String(entry.command ?? "");
  const values = Object.values(entry.args ?? {});
  if (!values.length) {
    return command;
  }
  if (values.length === 1 && (typeof values[0] === "string" || typeof values[0] === "number")) {
    return `${command}:${values[0]}`;
  }
  return JSON.stringify({ command, args: entry.args });
}

// Who provides the action: Herdr for its commands, the mod for "<mod>.<command>", else the action kind.
/** @param {string} action @param {Set<string>} herdrNames */
export function actionSource(action, herdrNames) {
  const name = actionCommand(action);
  if (herdrNames.has(name)) {
    return HERDR_SOURCE;
  }
  if (name === "terminal" || name === "send") {
    return name;
  }
  return name.includes(".") ? name.split(".")[0] : HERDR_SOURCE;
}

/** @param {unknown} action */
const actionText = (action) => (typeof action === "string" ? action : JSON.stringify(action));

/** @param {unknown} action */
function actionCommand(action) {
  if (typeof action === "string") {
    if (action.startsWith("{")) {
      try {
        const parsed = JSON.parse(action);
        return typeof parsed?.command === "string" ? parsed.command : "";
      } catch {
        // Fall through to the normal string command parsing.
      }
    }
    return action.split(/[(: ]/u)[0];
  }
  return typeof action?.command === "string" ? action.command : "";
}

/** @param {string} section */
function whenText(section) {
  if (section === "global") {
    return "always";
  }
  if (section === "terminal") {
    return "terminal focused";
  }
  if (section.startsWith("layout:")) {
    return `layout ${section.slice("layout:".length)}`;
  }
  if (section.startsWith("mod:")) {
    return `mod ${section.slice("mod:".length)} focused`;
  }
  return section;
}

/**
 * @param {{ commands?: CommandSpec[], bindings?: Binding[], palettes?: ModPalette[] }} input
 * @returns {ShortcutRow[]}
 */
export function shortcutRows({ commands = [], bindings = [], palettes = [] }) {
  const herdrNames = new Set(commands.map((command) => command.name));
  /** @type {Map<string, { title: string, words: string }>} */
  const titles = new Map();
  for (const { entries } of palettes) {
    for (const entry of entries ?? []) {
      if (entry?.command && entry.title && !titles.has(paletteAction(entry))) {
        titles.set(paletteAction(entry), { title: entry.title, words: entry.words ?? "" });
      }
    }
  }
  const described = new Map(commands.map((command) => [command.name, command.description ?? command.about ?? ""]));
  /** @param {string} action @param {string | null} keys @param {string | null} when @param {string | null} section */
  const row = (action, keys, when, section) => {
    const named = titles.get(action);
    return {
      title: named?.title ?? commandLabel(typeof action === "string" ? action : actionCommand(action)),
      action,
      keys,
      when,
      section,
      source: actionSource(action, herdrNames),
      words: named?.words ?? described.get(actionCommand(action)) ?? described.get(action) ?? "",
    };
  };
  const rows = bindings.map((binding) => row(actionText(binding.action), binding.keys, whenText(binding.section), binding.section));
  const bound = new Set(rows.map((entry) => entry.action));
  const unbound = [...titles.keys(), ...commands.map((command) => command.name)].filter((action) => !bound.has(action));
  rows.push(...[...new Set(unbound)].map((action) => row(action, null, null, null)));
  return rows.sort((left, right) => left.title.localeCompare(right.title) || (left.keys ?? "").localeCompare(right.keys ?? ""));
}

/** @param {ShortcutRow} entry @param {boolean} mac */
const rowHaystack = (entry, mac) => [
  entry.title, entry.action, entry.when ?? "", entry.source, entry.words,
  entry.keys ?? "", entry.keys ? entry.keys.replace(/-(?=.)/g, "+") : "", entry.keys ? keyLabel(entry.keys, mac) : "",
].join(" ").toLowerCase();

// Every word must appear in the title, command, when, source, key ("cmd-p", "cmd+p" or "⌘P").
/** @param {ShortcutRow[]} rows @param {string} query @param {boolean} [mac] */
export function filterShortcuts(rows, query, mac = true) {
  const terms = String(query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  return terms.length ? rows.filter((entry) => terms.every((term) => rowHaystack(entry, mac).includes(term))) : rows;
}

// Parses each installed mod.json text into its palette; broken or palette-less files give none.
/** @param {Array<{ mod: string, text: string | null }>} files @returns {{ palettes: ModPalette[], bindings: Binding[] }} */
export function parseManifests(files) {
  /** @type {ModPalette[]} */
  const palettes = [];
  /** @type {Binding[]} */
  const bindings = [];
  for (const { mod, text } of files) {
    try {
      const manifest = JSON.parse(text ?? "");
      if (Array.isArray(manifest.palette)) {
        palettes.push({ mod, entries: manifest.palette });
      }
      for (const [section, values] of Object.entries(manifest.keys ?? {})) {
        for (const [key, action] of Object.entries(/** @type {Record<string, unknown>} */ (values))) {
          if (typeof action === "string" || (action && typeof action === "object" && typeof action.command === "string")) {
            bindings.push({ section: String(section), keys: key, action });
          }
        }
      }
    } catch {
      // A broken installed mod is still handled by Herdr's own validation and cannot hide valid mods.
    }
  }
  return { palettes, bindings };
}

// An object action reaches the editor as JSON text (ShortcutRow.action): write it back as an object.
/** @param {unknown} action */
function objectAction(action) {
  if (typeof action === "string" && action.startsWith("{")) {
    try {
      return JSON.parse(action);
    } catch {
      return action;
    }
  }
  return action;
}

const MODIFIER_ORDER = ["cmd", "ctrl", "alt", "shift"];
const MODIFIER_ALIASES = new Map([["cmd", "cmd"], ["command", "cmd"], ["super", "cmd"], ["meta", "cmd"], ["ctrl", "ctrl"], ["control", "ctrl"], ["alt", "alt"], ["opt", "alt"], ["option", "alt"], ["shift", "shift"]]);

// A typed key as keys.json spells it: "Cmd+Shift+P" gives "cmd-shift-p", "cmd++" gives "cmd-+".
// Modifiers come first in the order cmd, ctrl, alt, shift. Returns null when no key remains.
/** @param {unknown} input */
export function normalizeKeys(input) {
  let rest = String(input ?? "").trim().toLowerCase();
  const modifiers = new Set();
  for (;;) {
    const match = /^([a-z]+)[-+](?=.)/u.exec(rest);
    const modifier = match ? MODIFIER_ALIASES.get(match[1]) : undefined;
    if (!match || !modifier) {
      break;
    }
    modifiers.add(modifier);
    rest = rest.slice(match[0].length);
  }
  if (!rest || /\s/u.test(rest) || MODIFIER_ALIASES.has(rest)) {
    return null;
  }
  return [...MODIFIER_ORDER.filter((modifier) => modifiers.has(modifier)), rest].join("-");
}

/** @typedef {{ ok: true, text: string } | { ok: false, error: string }} KeysEdit */

// Edits the text of keys.json: rebinds `oldKeys` to `newKeys` in `section` (keeping its action and
// its place), adds `newKeys` -> `action` when `oldKeys` is absent from the file, or removes `oldKeys`
// when `newKeys` is null. Every other section and entry stays as it is.
/** @param {string | null} text @param {{ section: string, oldKeys?: string | null, newKeys: string | null, action?: unknown }} edit @returns {KeysEdit} */
export function editKeysJson(text, { section, oldKeys = null, newKeys, action }) {
  /** @type {Record<string, Record<string, unknown>>} */
  let data = {};
  if (text !== null && text.trim()) {
    try {
      data = JSON.parse(text);
    } catch (error) {
      return { ok: false, error: `keys.json is not valid JSON: ${/** @type {Error} */ (error).message}` };
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return { ok: false, error: "keys.json is not an object of sections" };
    }
  }
  const current = data[section];
  if (current !== undefined && (!current || typeof current !== "object" || Array.isArray(current))) {
    return { ok: false, error: `keys.json section "${section}" is not an object` };
  }
  const entries = Object.entries(current ?? {});
  const oldName = oldKeys === null ? null : entries.find(([name]) => name === oldKeys || normalizeKeys(name) === normalizeKeys(oldKeys))?.[0] ?? null;
  if (newKeys === null) {
    if (oldName === null) {
      return { ok: false, error: `${oldKeys} is not bound in keys.json section "${section}"` };
    }
    data[section] = Object.fromEntries(entries.filter(([name]) => name !== oldName));
    return { ok: true, text: `${JSON.stringify(data, null, 2)}\n` };
  }
  const wanted = normalizeKeys(newKeys);
  if (!wanted) {
    return { ok: false, error: `"${newKeys}" is not a key` };
  }
  const bound = entries.find(([name]) => name !== oldName && normalizeKeys(name) === wanted);
  if (bound) {
    return { ok: false, error: `${wanted} is already bound to ${actionText(bound[1])} in "${section}"` };
  }
  const value = oldName === null ? objectAction(action) : current?.[oldName];
  if (value === undefined || value === "") {
    return { ok: false, error: "no command to bind" };
  }
  const next = oldName === null ? [...entries, [wanted, value]] : entries.map(([name, entry]) => (name === oldName ? [wanted, entry] : [name, entry]));
  data[section] = Object.fromEntries(next);
  return { ok: true, text: `${JSON.stringify(data, null, 2)}\n` };
}
