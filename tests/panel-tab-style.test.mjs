import { test } from "node:test";
import assert from "node:assert/strict";
import { TAB_COLORS, TAB_ICONS, setTabStyle, tabStyleOf } from "../shared/panel-core.js";

test("the colour presets are VS Code's 8 terminal colours mapped to the theme's ANSI keys", () => {
  assert.deepEqual(TAB_COLORS.map((color) => color.id), ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"]);
  assert.deepEqual(TAB_COLORS.map((color) => color.key), ["ansi0", "ansi1", "ansi2", "ansi3", "ansi4", "ansi5", "ansi6", "ansi7"]);
});

test("the icon presets are 8 unique names", () => {
  assert.equal(TAB_ICONS.length, 8);
  assert.equal(new Set(TAB_ICONS).size, 8);
});

test("a stored colour and icon render as the theme key and icon name", () => {
  const styles = setTabStyle(setTabStyle({}, "t1", "color", "red"), "t1", "icon", "bot");
  assert.deepEqual(tabStyleOf(styles, "t1"), { color: "ansi1", icon: "bot" });
});

test("an unset terminal renders with no colour and no icon", () => {
  assert.deepEqual(tabStyleOf({}, "t9"), { color: null, icon: null });
  assert.deepEqual(tabStyleOf(null, "t9"), { color: null, icon: null });
});

test("an unknown stored colour or icon renders as unset", () => {
  assert.deepEqual(tabStyleOf({ t1: { color: "purple", icon: "nope" } }, "t1"), { color: null, icon: null });
});

test("choosing none clears one kind and keeps the other", () => {
  const both = setTabStyle(setTabStyle({}, "t1", "color", "blue"), "t1", "icon", "play");
  const iconOnly = setTabStyle(both, "t1", "color", undefined);
  assert.deepEqual(iconOnly, { t1: { icon: "play" } });
});

test("clearing the last choice drops the terminal's entry", () => {
  const styles = setTabStyle({ t1: { color: "green" } }, "t1", "color", undefined);
  assert.deepEqual(styles, {});
});

test("setting a choice does not change other terminals or the input", () => {
  const before = { t2: { color: "cyan" } };
  const after = setTabStyle(before, "t1", "icon", "cloud");
  assert.deepEqual(after, { t2: { color: "cyan" }, t1: { icon: "cloud" } });
  assert.deepEqual(before, { t2: { color: "cyan" } });
});
