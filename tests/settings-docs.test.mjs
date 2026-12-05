import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SETTINGS, SECTION_TITLES, settingId, findSetting } from "../shared/settings-schema.js";
import { docsStatus, settingsTable, withTable, START, END } from "../tools/settings-docs.mjs";

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

test("settings-docs: CLAUDE.md and README.md match shared/settings-schema.js", () => {
  for (const { file, text, next } of docsStatus(repoRoot)) {
    assert.notEqual(next, null, `${file} has no settings-docs markers`);
    assert.equal(text, next, `${file} is out of date: run node tools/settings-docs.mjs`);
  }
});

test("settings-docs: docRow merges consecutive rows and keeps the first entry's text", () => {
  const table = settingsTable();
  assert.match(table, /\| `find.caseSensitive`, `find.word`, `find.regex` \| `false` \| File find bar \(⌘F\): match case, whole word, regular expression \|/);
  assert.match(table, /\| `tabs.wrap` \| `false` \|/);
  assert.match(table, /\| `tabs.preview` \| `true` \|/);
  assert.match(table, /\| `tabs.previewFromQuickOpen` \| `false` \|/);
  assert.match(table, /\| `scm.view` \| `"flat"` \|/);
});

test("settings-docs: withTable replaces only the marked block and needs both markers", () => {
  const text = `a\n${START}\nold\n${END}\nb`;
  assert.equal(withTable(text, "new"), `a\n${START}\nnew\n${END}\nb`);
  assert.equal(withTable("no markers", "new"), null);
});

test("settings-schema: ids are unique, sections are titled, enums hold the default", () => {
  const ids = SETTINGS.map(settingId);
  assert.equal(new Set(ids).size, ids.length);
  for (const spec of SETTINGS) {
    assert.ok(SECTION_TITLES[spec.section], `${settingId(spec)}: no section title`);
    assert.ok(spec.description, `${settingId(spec)}: no description`);
    if (spec.type === "enum") {
      assert.ok(spec.enum?.includes(/** @type {string} */ (spec.default)), `${settingId(spec)}: default not in enum`);
    }
  }
  assert.equal(findSetting("terminal.tabs.location")?.default, "left");
  assert.equal(findSetting("nope.nope"), null);
  assert.deepEqual(findSetting("editor.lineNumbers")?.enum, ["on", "off", "relative", "interval"]);
  assert.equal(findSetting("editor.lineNumbers")?.default, "on");
});

// Every getSetting / setSetting key the mods use must be in the schema, so the editor shows it.
test("settings-schema: lists every key the mods read or write", () => {
  const files = execFileSync("git", ["ls-files", "mods", "shared"], { cwd: repoRoot, encoding: "utf8" }).split("\n").filter((file) => file.endsWith(".js"));
  const used = new Set();
  for (const file of files) {
    const text = fs.readFileSync(path.join(repoRoot, file), "utf8");
    for (const match of text.matchAll(/(?:getSetting|setSetting)\("([a-zA-Z]+)", "([a-zA-Z.]+)"/g)) {
      used.add(`${match[1]}.${match[2]}`);
    }
  }
  const missing = [...used].filter((id) => !findSetting(id));
  assert.deepEqual(missing, []);
  assert.ok(used.size > 20);
});

test("settings-schema: feature toggles and background limits are searchable", () => {
  for (const key of ["ci", "running", "pendingRepos", "ports", "lsp", "ai", "fileLinks", "notifications"]) {
    assert.equal(findSetting(`features.${key}`)?.type, "boolean", `features.${key}`);
  }
  for (const key of ["ciMs", "runningMs", "pendingMs", "portsMs", "linksMs"]) {
    assert.equal(findSetting(`polling.${key}`)?.type, "number", `polling.${key}`);
  }
});
