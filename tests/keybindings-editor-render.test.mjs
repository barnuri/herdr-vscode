// renderKeybindingsEditor builds its view with gpui-kit's child(), which throws for anything but an
// element, a string or an entity (BUG-003: `.child(null)` while no row is being edited). The editor
// imports gpui-kit, gpui-base and herdr, which Node cannot load, so a fake that keeps child()'s rule
// stands in for them. Every child() argument of both render states is checked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

const FAKE_SOURCE = `
const ELEMENT = Symbol.for("fake-element");
export const state = globalThis.__keybindingsFake;
const make = () => {
  const target = {
    [ELEMENT]: true,
    child(value) {
      if (typeof value === "string" || (value && typeof value === "object" && value[ELEMENT])) {
        state.children.push(value);
        return proxy;
      }
      throw new Error("child(value) expects an element, a string, or an entity from cx.new(Class, props)");
    },
    when(condition, apply) {
      return condition ? apply(proxy) : proxy;
    },
  };
  const proxy = new Proxy(target, { get: (object, key) => (key in object ? object[key] : () => proxy) });
  return proxy;
};
export const div = make, v_flex = make, h_flex = make, svg = make;
export const Input = { new: make };
export const InputState = { new: () => ({ on() {}, focus() {}, value: () => state.query, set_value() {} }) };
export const Scrollbar = { vertical: make };
export const v_virtual_list = (_id, count, _height, _key, draw) => {
  const element = make();
  for (const row of draw({ start: 0, end: count })) {
    element.child(row);
  }
  return element;
};
export const theme = () => new Proxy({}, { get: () => "#000000" });
export const window = () => ({ platform: "macos" });
export const commands = () => state.commands;
export const keys = () => state.keys;
export const checking = () => true;
export const appHome = () => "/home";
export const exec = async () => null;
export const readTextFile = async () => "";
export const writeTextFile = async () => {};
export const Icon = make, IconButton = make, Button = make;
export const TEXT = new Proxy({}, { get: () => 12 });
export const showInViewer = () => {};
export const logError = () => {};
export const toast = () => {};
export const partialKeybindings = () => ({});
export const partialFeatureWiring = () => ({ apply: null });
`;

const state = { children: [], query: "", commands: [], keys: [] };
globalThis.__keybindingsFake = state;
const FAKE_URL = `data:text/javascript;base64,${Buffer.from(FAKE_SOURCE).toString("base64")}`;
const FAKED = ["gpui-kit", "gpui-base", "herdr", "./ui.js", "./tabs.js", "./log.js", "./blocked-features.js", "./partial-feature-core.js"];
const hooks = `
const faked = ${JSON.stringify(FAKED)};
const fakeUrl = ${JSON.stringify(FAKE_URL)};
export async function resolve(specifier, context, next) {
  if (faked.includes(specifier) && context.parentURL?.endsWith("/keybindings-editor.js")) {
    return { url: fakeUrl, shortCircuit: true };
  }
  return next(specifier, context);
}
`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);
const { keybindingsEditorMethods } = await import("../mods/herdr-vscode-activity/keybindings-editor.js");

const editor = (overrides = {}) => ({
  ...keybindingsEditorMethods,
  query: { value: () => state.query },
  keyInput: {},
  editRow: null,
  palettes: [],
  manifestBindings: [],
  ...overrides,
});

test("renderKeybindingsEditor: no child() receives null or undefined while no row is edited", () => {
  state.commands = [{ name: "app.palette", description: "Opens the command palette", args: [] }, { name: "tab.next" }];
  state.keys = [{ section: "global", keys: "cmd-shift-p", action: "app.palette" }, { section: "terminal", keys: "cmd-t", action: "tab.next" }];
  state.children.length = 0;
  assert.doesNotThrow(() => editor().renderKeybindingsEditor());
  assert.ok(state.children.length > 0);
});

test("renderKeybindingsEditor: renders the edit bar while a row is edited", () => {
  const row = { title: "Palette", action: "app.palette", keys: "cmd-shift-p", when: "always", section: "global", source: "Herdr", words: "" };
  state.children.length = 0;
  assert.doesNotThrow(() => editor({ editRow: row }).renderKeybindingsEditor());
});

test("renderKeybindingsEditor: no commands and no keys still renders", () => {
  state.commands = [];
  state.keys = [];
  assert.doesNotThrow(() => editor().renderKeybindingsEditor());
});
