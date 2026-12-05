import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const registry = async () => {
  const source = await readFile(new URL("../web/client/views/index.js", import.meta.url), "utf8");
  return [...source.matchAll(/icon: "([^"]+)"/gu)].map((match) => match[1]);
};

test("every web registry icon has an SVG definition", async () => {
  const source = await readFile(new URL("../web/client/icons.js", import.meta.url), "utf8");
  const iconNames = [...source.matchAll(/^  "?([a-z][a-z-]*)"?: "/gmu)].map((match) => match[1]);
  const ids = await registry();
  assert.ok(ids.length > 0);
  for (const id of ids) {
    assert.ok(iconNames.includes(id), `missing icon ${id}`);
  }
});

test("every SVG icon uses a 16 by 16 codicon-style viewBox", async () => {
  const source = await readFile(new URL("../web/client/icons.js", import.meta.url), "utf8");
  assert.match(source, /viewBox", "0 0 16 16"/u);
  assert.match(source, /stroke", "currentColor"/u);
  assert.match(source, /image\.loading = "lazy"/u);
});

test("file icon helper is wired to the shared iconFor resolver", async () => {
  const source = await readFile(new URL("../web/client/icons.js", import.meta.url), "utf8");
  assert.match(source, /import \{ iconFor(, resolveIconTheme)? \} from "\/shared\/icons-core\.js"/u);
  assert.match(source, /iconFor\(table, path/u);
  for (const view of ["workspace", "files", "search", "quick-open", "tabs"]) {
    const viewSource = await readFile(new URL(`../web/client/views/${view}.js`, import.meta.url), "utf8");
    assert.match(viewSource, /fileIcon\(/u, `${view} does not render a file icon`);
  }
});

const activityIcons = async () => {
  const source = await readFile(new URL("../web/client/views/activity.js", import.meta.url), "utf8");
  const block = source.match(/export const ACTIVITY_ICONS = Object\.freeze\(\{([\s\S]*?)\}\);/u);
  assert.ok(block, "ACTIVITY_ICONS map missing");
  return Object.fromEntries([...block[1].matchAll(/^\s*(\w+): "([^"]+)"/gmu)].map((match) => [match[1], match[2]]));
};

test("ui-icons.js is the output of tools/build-web-icons.mjs", async () => {
  const { renderUiIcons } = await import("../tools/build-web-icons.mjs");
  const committed = await readFile(new URL("../web/client/ui-icons.js", import.meta.url), "utf8");
  assert.equal(committed, renderUiIcons());
  const { UI_ICONS } = await import("../web/client/ui-icons.js");
  assert.equal(Object.keys(UI_ICONS).length, 69);
  for (const markup of Object.values(UI_ICONS)) {
    assert.match(markup, /^<svg /u);
    assert.doesNotMatch(markup, /(fill|stroke)="(?!none|currentColor)/u);
  }
});

test("every activity button id maps to an existing UI_ICONS key", async () => {
  const { UI_ICONS } = await import("../web/client/ui-icons.js");
  const { WEB_ACTIVITY_BAR } = await import("../shared/web-shell-core.js");
  const map = await activityIcons();
  for (const id of [...WEB_ACTIVITY_BAR, "settings"]) {
    assert.ok(map[id], `no activity icon for ${id}`);
    assert.ok(Object.hasOwn(UI_ICONS, map[id]), `${id} maps to missing svg ${map[id]}`);
  }
});

test("registry and alias icon names resolve to an SVG file", async () => {
  const source = await readFile(new URL("../web/client/icons.js", import.meta.url), "utf8");
  const { UI_ICONS } = await import("../web/client/ui-icons.js");
  const aliases = source.match(/const ICON_ALIASES = Object\.freeze\(\{([\s\S]*?)\}\);/u);
  assert.ok(aliases, "ICON_ALIASES missing");
  for (const [, , target] of aliases[1].matchAll(/^\s*("?[\w-]+"?): "?([\w-]+)"?,?$/gmu)) {
    assert.ok(Object.hasOwn(UI_ICONS, target), `alias target ${target} has no svg`);
  }
  assert.match(source, /Object\.hasOwn\(UI_ICONS, name\)/u);
  for (const name of ["explorer", "git-history", "running", "projects", "npm-scripts", "pending", "updates", "settings"]) {
    assert.ok(aliases[1].includes(`${name}: "`) || aliases[1].includes(`"${name}": "`), `alias ${name} missing`);
  }
});
