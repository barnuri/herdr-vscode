#!/usr/bin/env node
// Compares the extracted VS Code data (tools/vscode-extract.mjs) with herdr-vscode's palette
// entries, key bindings and settings, and writes skills/vscode-parity/data/parity.md.
// Matching is heuristic: title similarity and equal mac keys, never command ids.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.join(repoRoot, "skills", "vscode-parity", "data");
const TITLE_SIMILARITY_THRESHOLD = 0.6;
const MIN_TOKENS_FOR_CONTAINMENT = 2;
const MAX_EXTRA_TOKENS_FOR_CONTAINMENT = 1;
const MODIFIER_ORDER = ["ctrl", "shift", "alt", "cmd"];
const OUR_KEY_MODIFIERS = { cmd: "cmd", ctrl: "ctrl", control: "ctrl", alt: "alt", option: "alt", shift: "shift", platform: "cmd" };
const STOP_WORDS = new Set(["a", "an", "the", "to", "in", "of", "and", "or", "for", "on"]);

const AREAS_WE_COVER = {
  explorer: "herdr-vscode-workspace, herdr-vscode-files",
  scm: "herdr-vscode-changes",
  git: "herdr-vscode-changes, herdr-vscode-graph",
  search: "herdr-vscode-search",
  terminal: "herdr-vscode-panel",
  panel: "herdr-vscode-panel",
  problems: "herdr-vscode-panel",
  "editor-groups": "herdr-vscode-tabs",
  "quick-input": "herdr-vscode-titlebar",
  "workbench-quickAccess": "herdr-vscode-titlebar",
  activitybar: "herdr-vscode-activity",
  statusbar: "herdr-vscode-status",
  titlebar: "herdr-vscode-titlebar",
  timeline: "herdr-vscode-graph",
  "workbench-layout": "herdr-vscode-activity, herdr-vscode-panel",
  editor: "herdr-vscode-files",
};
const CHORD_MODIFIER = /\b(cmd|ctrl|alt)\+/;

const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

function normalizeKey(text) {
  return text.split(" ").map((chord) => {
    const parts = chord.toLowerCase().split(/[+-](?=.)/);
    const key = parts.pop();
    const modifiers = new Set(parts.map((part) => OUR_KEY_MODIFIERS[part] ?? part));
    return [...MODIFIER_ORDER.filter((modifier) => modifiers.has(modifier)), key].join("+");
  }).join(" ");
}

const titleTokens = (title) => title.toLowerCase().replace(/^[^:]+:\s*/, "").replaceAll(/\.\.\.|…/g, "").split(/[^a-z0-9]+/).filter((token) => token && !STOP_WORDS.has(token));

function titleSimilarity(left, right) {
  const leftTokens = new Set(titleTokens(left));
  const rightTokens = new Set(titleTokens(right));
  if (!leftTokens.size || !rightTokens.size) {
    return 0;
  }
  const shared = [...leftTokens].filter((token) => rightTokens.has(token)).length;
  const smaller = Math.min(leftTokens.size, rightTokens.size);
  const extraTokens = Math.max(leftTokens.size, rightTokens.size) - smaller;
  if (shared === smaller && smaller >= MIN_TOKENS_FOR_CONTAINMENT && extraTokens <= MAX_EXTRA_TOKENS_FOR_CONTAINMENT) {
    return 1;
  }
  return shared / (leftTokens.size + rightTokens.size - shared);
}

function listModDirs() {
  const modsDir = path.join(repoRoot, "mods");
  return fs.readdirSync(modsDir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => path.join(modsDir, entry.name));
}

function readPalette() {
  return listModDirs().flatMap((modDir) => {
    const manifestPath = path.join(modDir, "mod.json");
    if (!fs.existsSync(manifestPath)) {
      return [];
    }
    const manifest = readJson(manifestPath);
    return (manifest.palette ?? []).map((entry) => ({ title: entry.title, command: entry.command, mod: path.basename(modDir) }));
  });
}

function readCardKeys() {
  const bindings = [];
  for (const entry of fs.readdirSync(repoRoot, { withFileTypes: true })) {
    const keysPath = path.join(repoRoot, entry.name, "keys.json");
    if (!entry.isDirectory() || !fs.existsSync(keysPath)) {
      continue;
    }
    for (const sectionBindings of Object.values(readJson(keysPath))) {
      for (const [key, action] of Object.entries(sectionBindings)) {
        bindings.push({ key: normalizeKey(key), action: typeof action === "string" ? action : action.command, source: `${entry.name}/keys.json` });
      }
    }
  }
  return bindings;
}

const KEYSTROKE_LITERAL = /keystroke\s*===\s*"([^"]+)"/g;
const KEY_WITH_MODIFIERS = /event\.key\s*===\s*"(\w)"/;

function readHandlerKeys() {
  const sourceFiles = [
    ...fs.readdirSync(path.join(repoRoot, "shared")).map((name) => path.join(repoRoot, "shared", name)),
    ...listModDirs().flatMap((modDir) => {
      const sharedNames = new Set(fs.readdirSync(path.join(repoRoot, "shared")));
      return fs.readdirSync(modDir).filter((name) => !sharedNames.has(name)).map((name) => path.join(modDir, name));
    }),
  ].filter((file) => file.endsWith(".js"));
  const bindings = [];
  for (const file of sourceFiles) {
    const source = path.relative(repoRoot, file);
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
      for (const match of line.matchAll(KEYSTROKE_LITERAL)) {
        bindings.push({ key: normalizeKey(match[1]), action: "key handler", source });
      }
      const keyMatch = line.match(KEY_WITH_MODIFIERS);
      if (keyMatch && /modifiers\??\.(platform|control)/.test(line)) {
        const modifiers = ["platform", "control", "alt", "shift"].filter((name) => new RegExp(`(?<!!)modifiers\\??\\.${name}`).test(line));
        bindings.push({ key: normalizeKey([...modifiers, keyMatch[1]].join("-")), action: "key handler", source });
      }
    }
  }
  return bindings;
}

function readOurSettings() {
  const guide = fs.readFileSync(path.join(repoRoot, "CLAUDE.md"), "utf8");
  const keys = new Set();
  for (const row of guide.split("\n").filter((line) => line.startsWith("| `"))) {
    const firstCell = row.split("|")[1];
    for (const match of firstCell.matchAll(/`([\w.]+)`/g)) {
      keys.add(match[1]);
    }
  }
  return [...keys];
}

function bestPaletteMatch(command, palette) {
  let best;
  for (const entry of palette) {
    const score = titleSimilarity(command.title, entry.title);
    if (score >= TITLE_SIMILARITY_THRESHOLD && (!best || score > best.score)) {
      best = { score, entry };
    }
  }
  return best?.entry;
}

const escapeCell = (text) => String(text ?? "").replaceAll("|", "\\|");

// `node tools/vscode-parity.mjs <id or title>` prints the matching rows. `--write` rewrites parity.md.
export function parseArgs(argv) {
  return { write: argv.includes("--write"), query: argv.find((arg) => !arg.startsWith("--")) };
}

// A row matches when the query equals its VS Code command id or one of its mac keys, or is a title substring.
export function lookupRows(rows, query) {
  const needle = query.trim().toLowerCase();
  return rows.filter(({ command, keys }) =>
    command.id.toLowerCase() === needle || keys.some((key) => key.toLowerCase() === needle) || command.title.toLowerCase().includes(needle));
}

function main(argv) {
  const { write, query } = parseArgs(argv);
  const meta = readJson(path.join(dataDir, "meta.json"));
  const commands = readJson(path.join(dataDir, "commands.json")).filter((command) => command.title);
  const vscodeKeybindings = readJson(path.join(dataDir, "keybindings.json"));
  const vscodeSettings = readJson(path.join(dataDir, "settings.json"));
  const palette = readPalette();
  const ourKeys = [...readCardKeys(), ...readHandlerKeys()];
  const ourKeysByKey = new Map(ourKeys.map((binding) => [binding.key, binding]));
  const ourSettings = readOurSettings();

  const keysByCommand = new Map();
  const commandAreas = new Map(commands.map((command) => [command.id, command.area]));
  const keyMatchPlausible = (keybinding) => CHORD_MODIFIER.test(keybinding.key) && (!keybinding.when || AREAS_WE_COVER[commandAreas.get(keybinding.command)]);
  for (const keybinding of vscodeKeybindings.filter(keyMatchPlausible)) {
    if (!keysByCommand.has(keybinding.command)) {
      keysByCommand.set(keybinding.command, []);
    }
    keysByCommand.get(keybinding.command).push(keybinding.key);
  }

  const areas = new Map();
  const rows = [];
  for (const command of commands) {
    const keys = [...new Set(vscodeKeybindings.filter((keybinding) => keybinding.command === command.id).map((keybinding) => keybinding.key))];
    const matchableKeys = keysByCommand.get(command.id) ?? [];
    const paletteMatch = bestPaletteMatch(command, palette);
    const matchedKey = matchableKeys.find((key) => ourKeysByKey.has(key));
    const keyMatch = matchedKey && ourKeysByKey.get(matchedKey);
    const match = paletteMatch ? `title ≈ "${paletteMatch.title}" (${paletteMatch.mod})` : keyMatch ? `key ${matchedKey} → ${keyMatch.action} (${keyMatch.source})` : undefined;
    rows.push({ command, keys, match });
    if (!areas.has(command.area)) {
      areas.set(command.area, { matched: [], missing: [] });
    }
    areas.get(command.area)[match ? "matched" : "missing"].push({ command, keys, match });
  }

  if (query !== undefined) {
    const found = lookupRows(rows, query);
    console.log(["| Status | Command | Area | Title | Mac keys | Match |", "| --- | --- | --- | --- | --- | --- |",
      ...found.map(({ command, keys, match }) => `| ${match ? "likely" : "missing"} | \`${command.id}\` | ${command.area} | ${escapeCell(command.title)} | ${escapeCell(keys.join(", "))} | ${escapeCell(match)} |`)].join("\n"));
    console.error(`${found.length} row(s) for "${query}"`);
    return;
  }

  const settingKeys = new Set(vscodeSettings.map((setting) => setting.key));
  const sharedSettings = ourSettings.filter((key) => settingKeys.has(key));
  const ourOnlySettings = ourSettings.filter((key) => !settingKeys.has(key));

  const sortedAreas = [...areas.entries()].toSorted(([leftArea, left], [rightArea, right]) =>
    Number(Boolean(AREAS_WE_COVER[rightArea])) - Number(Boolean(AREAS_WE_COVER[leftArea])) || right.missing.length - left.missing.length);

  const lines = [
    "# VS Code parity (generated)",
    "",
    `Generated by \`node tools/vscode-parity.mjs\` from VS Code ${meta.commit.slice(0, 12)} (${meta.commitDate.slice(0, 10)}).`,
    "",
    "**Matching is heuristic.** A VS Code command counts as matched when its title is similar to one of our",
    "palette titles, or when one of its mac keys is bound in a card `keys.json` or a key handler. A key match",
    "can be a different feature on the same key, and a missing command can exist in our UI without a palette",
    "entry or key. Read the cited source before you trust a row.",
    "",
    `Ours: ${palette.length} palette entries, ${ourKeys.length} key bindings, ${ourSettings.length} settings.`,
    `VS Code: ${commands.length} titled commands, ${vscodeKeybindings.length} keybindings, ${vscodeSettings.length} settings.`,
    "",
    "## Areas",
    "",
    "Areas with a herdr-vscode mod come first, then the rest by missing count.",
    "",
    "| Area | herdr-vscode mod | VS Code commands | Likely matched | Missing |",
    "| --- | --- | --- | --- | --- |",
    ...sortedAreas.map(([area, { matched, missing }]) => `| ${area} | ${AREAS_WE_COVER[area] ?? ""} | ${matched.length + missing.length} | ${matched.length} | ${missing.length} |`),
    "",
    "## Settings",
    "",
    `Same key as VS Code (${sharedSettings.length}): ${sharedSettings.map((key) => `\`${key}\``).join(", ") || "none"}.`,
    "",
    `Only in herdr-vscode (${ourOnlySettings.length}): ${ourOnlySettings.map((key) => `\`${key}\``).join(", ") || "none"}.`,
  ];

  for (const [area, { matched, missing }] of sortedAreas.filter(([coveredArea]) => AREAS_WE_COVER[coveredArea])) {
    lines.push("", `## ${area}`, "", "| Status | Command | Title | Mac keys | Match |", "| --- | --- | --- | --- | --- |");
    for (const { command, keys, match } of [...matched, ...missing]) {
      lines.push(`| ${match ? "likely" : "missing"} | \`${command.id}\` | ${escapeCell(command.title)} | ${escapeCell(keys.join(", "))} | ${escapeCell(match)} |`);
    }
  }

  lines.push("", "## Other areas: missing commands", "");
  for (const [area, { missing }] of sortedAreas.filter(([otherArea]) => !AREAS_WE_COVER[otherArea])) {
    lines.push(`- **${area}** (${missing.length}): ${missing.map(({ command }) => `\`${command.id}\``).join(", ")}`);
  }

  if (!write) {
    const totals = [...areas.values()].reduce((sum, { matched, missing }) => ({ matched: sum.matched + matched.length, missing: sum.missing + missing.length }), { matched: 0, missing: 0 });
    console.log(`${totals.matched} likely matched, ${totals.missing} missing across ${areas.size} areas. Pass --write to rewrite ${path.join(dataDir, "parity.md")}, or pass an id or title to look up rows.`);
    return;
  }

  fs.writeFileSync(path.join(dataDir, "parity.md"), `${lines.join("\n")}\n`);
  const totals = [...areas.values()].reduce((sum, { matched, missing }) => ({ matched: sum.matched + matched.length, missing: sum.missing + missing.length }), { matched: 0, missing: 0 });
  console.log(`wrote ${path.join(dataDir, "parity.md")}: ${totals.matched} likely matched, ${totals.missing} missing across ${areas.size} areas`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
