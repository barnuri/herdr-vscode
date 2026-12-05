import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const section = "layout:herdr-vscode";
const cardKeys = JSON.parse(readFileSync(path.join(repo, "herdr-vscode", "keys.json"), "utf8"));

function fakeAppHome(t, userKeys) {
  const home = mkdtempSync(path.join(os.tmpdir(), "keysync-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(path.join(home, "mods"));
  mkdirSync(path.join(home, "layouts"));
  writeFileSync(path.join(home, "layouts", "herdr-vscode.json"), "{}\n");
  writeFileSync(path.join(home, "keys.json"), `${JSON.stringify(userKeys, null, 2)}\n`);
  return home;
}

// The installed section from an older card: every card key except cmd-f and cmd-,, and one key the user changed.
function olderInstall() {
  const bindings = { ...cardKeys[section] };
  delete bindings["cmd-f"];
  delete bindings["cmd-,"];
  bindings["cmd-s"] = "user:save";
  return { global: {}, [section]: bindings };
}

function readInstalled(home) {
  return JSON.parse(readFileSync(path.join(home, "keys.json"), "utf8"))[section];
}

test("sync adds card keys missing from an installed layout and keeps the user's own", (t) => {
  const home = fakeAppHome(t, olderInstall());
  execFileSync("sh", [path.join(repo, "sync.sh"), "herdr-vscode-missing-mod"], {
    env: { ...process.env, HERDR_APP_HOME: home, HERDR_SYNC_SKIP_BUILD: "1" },
    encoding: "utf8",
  });
  const installed = readInstalled(home);
  assert.equal(installed["cmd-f"], cardKeys[section]["cmd-f"]);
  assert.equal(installed["cmd-,"], cardKeys[section]["cmd-,"]);
  assert.equal(installed["cmd-s"], "user:save");
});

test("add-keys prints each key it added and keeps a changed user key", (t) => {
  const home = fakeAppHome(t, olderInstall());
  const out = execFileSync(process.execPath, [path.join(repo, "tools", "add-keys.mjs"), "herdr-vscode"], {
    env: { ...process.env, HERDR_APP_HOME: home },
    encoding: "utf8",
  });
  assert.match(out, /layout:herdr-vscode cmd-,/);
  assert.match(out, /layout:herdr-vscode cmd-f/);
  assert.match(out, /kept your own:[\s\S]*layout:herdr-vscode cmd-s \(yours: user:save\)/);
  assert.equal(readInstalled(home)["cmd-s"], "user:save");
});
