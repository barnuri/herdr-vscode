import test from "node:test";
import assert from "node:assert/strict";
import { importLegacySection } from "../shared/settings-core.js";
import { normalizeConfig } from "../shared/projects-web-core.js";
import { readUpdateConfig } from "../shared/updates-core.js";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const tempHome = async (t) => {
  const home = await mkdtemp(path.join(os.tmpdir(), "herdr-vscode-settings-"));
  t.after(async () => import("node:fs/promises").then(({ rm }) => rm(home, { recursive: true, force: true })));
  return home;
};

test("legacy settings sections import once and preserve normalized values", () => {
  const home = "/home/test";
  let settings = {};
  const legacy = {
    projects: { globs: ["~/src/*/.git"], projects: [{ name: "Repo", path: "~/src/repo" }], autoOpen: false },
    updates: { autoUpdateApp: false, checkIntervalMinutes: 5, logLevel: "debug" },
  };
  const normalizers = {
    projects: (value) => normalizeConfig(value, home),
    updates: (value) => readUpdateConfig(JSON.stringify(value)).config,
  };
  for (const section of Object.keys(legacy)) {
    settings = importLegacySection(settings, section, legacy[section], normalizers[section]).settings;
  }
  assert.equal(settings.projects.projects[0].path, "/home/test/src/repo");
  assert.equal(settings.projects.autoOpen, false);
  assert.equal(settings.updates.autoUpdateApp, false);
  assert.equal(settings.updates.checkIntervalMinutes, 15);
  assert.equal("logLevel" in settings.updates, false);

  const changedLegacy = { projects: { globs: ["changed"] }, updates: { autoUpdateApp: true } };
  for (const section of Object.keys(changedLegacy)) {
    const result = importLegacySection(settings, section, changedLegacy[section], normalizers[section]);
    assert.equal(result.changed, false);
    assert.equal(result.settings, settings);
  }
});

test("legacy imports do not read the real home and leave legacy files unchanged", async (t) => {
  const home = await tempHome(t);
  const paths = {
    projects: path.join(home, ".config/herdr/plugins/config/barnuri.project-manager/projects.json"),
    updates: path.join(home, ".config/herdr/plugins/config/barnuri.auto-update/config.json"),
  };
  const texts = {
    projects: JSON.stringify({ projects: [{ name: "Repo", path: "~/repo" }] }),
    updates: JSON.stringify({ autoUpdateCore: false }),
  };
  for (const section of Object.keys(paths)) {
    await mkdir(path.dirname(paths[section]), { recursive: true });
    await writeFile(paths[section], texts[section]);
  }
  for (const section of Object.keys(paths)) {
    assert.equal(await readFile(paths[section], "utf8"), texts[section]);
  }
  const initial = { editor: { wordWrap: true } };
  let imported = initial;
  imported = importLegacySection(imported, "projects", JSON.parse(texts.projects), (value) => normalizeConfig(value, "~")).settings;
  imported = importLegacySection(imported, "updates", JSON.parse(texts.updates), (value) => readUpdateConfig(JSON.stringify(value)).config).settings;
  assert.equal(imported.projects.projects[0].path, "~/repo");
  assert.equal(imported.updates.autoUpdateCore, false);
  assert.deepEqual(imported.editor, initial.editor);

  const missing = importLegacySection(imported, "updates", null, (value) => value);
  assert.equal(missing.settings, imported);
  assert.equal(missing.changed, false);
  assert.equal(importLegacySection(imported, "projects", [], (value) => normalizeConfig(value, home)).changed, false);
});
