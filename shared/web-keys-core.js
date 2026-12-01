import { controlKey } from "./web-terminal-core.js";

export const TERMINAL_KEYS = Object.freeze([
  { id: "esc", label: "Esc", keys: ["esc"] },
  { id: "tab", label: "Tab", keys: ["tab"] },
  { id: "interrupt", label: "^C", keys: ["ctrl+c"] },
  { id: "ctrl", label: "Ctrl", toggle: "ctrl" },
  { id: "up", label: "↑", keys: ["up"], repeat: true },
  { id: "down", label: "↓", keys: ["down"], repeat: true },
  { id: "left", label: "←", keys: ["left"], repeat: true },
  { id: "right", label: "→", keys: ["right"], repeat: true },
  { id: "home", label: "Home", keys: ["home"] },
  { id: "end", label: "End", keys: ["end"] },
  { id: "pageup", label: "PgUp", keys: ["pageup"] },
  { id: "pagedown", label: "PgDn", keys: ["pagedown"] },
  { id: "pipe", label: "|", text: "|" },
  { id: "tilde", label: "~", text: "~" },
  { id: "slash", label: "/", text: "/" },
]);

export const emptyKeyState = () => ({ ctrl: false });

/** @param {{ ctrl?: boolean }} state @param {string} id */
export function press(state, id) {
  const key = TERMINAL_KEYS.find((candidate) => candidate.id === id);
  if (!key) {
    return { state: { ...emptyKeyState(), ...state }, send: [] };
  }
  const next = { ...emptyKeyState(), ...state };
  if (key.toggle === "ctrl") {
    next.ctrl = !next.ctrl;
    return { state: next, send: [] };
  }
  if (key.text) {
    return { state: next, send: [{ type: "send", text: key.text }] };
  }
  const keys = (key.keys ?? []).map((value) => next.ctrl && !value.startsWith("ctrl+") ? `ctrl+${value}` : value);
  if (next.ctrl) {
    next.ctrl = false;
  }
  return { state: next, send: keys.length ? [{ type: "keys", keys }] : [] };
}

/** @param {string} char */
export function keyForChar(char) {
  return controlKey(char);
}
