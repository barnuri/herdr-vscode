import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const scripts = path.dirname(fileURLToPath(import.meta.url));

async function sandboxModule() {
  return import(pathToFileURL(path.join(scripts, "web-sandbox.mjs")).href);
}

test("parity fixtures use stable deep tree and terminal state", async () => {
  const { pendingSettings, prepareParityPendingDefault, sandboxEnvironment } = await sandboxModule();
  assert.deepEqual(pendingSettings("/fixture", {}), { pending: { root: "/fixture", auditScript: "/fixture/audit.py" } });
  assert.deepEqual(pendingSettings("/fixture", { QA_PARITY_PENDING_DEFAULT: "1" }), { pending: {} });
  assert.equal(sandboxEnvironment({ QA_PARITY: "1", QA_HC_STATE: "/state" }).QA_PARITY, "1");
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "herdr-parity-home-"));
  fs.mkdirSync(path.join(temp, "fixture/sandbox/repo"), { recursive: true });
  assert.equal(prepareParityPendingDefault(path.join(temp, "fixture"), path.join(temp, "home"), { QA_PARITY_PENDING_DEFAULT: "1" }), path.join(temp, "home/sandbox"));
  assert.ok(fs.existsSync(path.join(temp, "home/sandbox/repo")));
  fs.rmSync(temp, { recursive: true, force: true });
});

test("default pending fixture creates sandbox HOME roots", () => {
  const qaParent = fs.mkdtempSync(path.join(os.tmpdir(), "herdr-parity-fixture-"));
  const qaOut = fs.realpathSync(qaParent);
  const fixture = path.join(qaOut, "fixture");
  fs.mkdirSync(path.join(qaOut, "evidence"), { recursive: true });
  fs.writeFileSync(path.join(qaOut, "session.json"), JSON.stringify({ surface: "web" }));
  const result = spawnSync("bash", [path.join(scripts, "fixture-create.sh")], {
    cwd: scripts,
    encoding: "utf8",
    timeout: 120000,
    env: {
      ...process.env,
      QA_OUT: qaOut,
      QA_FIXTURE: fixture,
      QA_PARITY: "1",
      QA_PARITY_PENDING_DEFAULT: "1",
    },
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.ok(fs.existsSync(path.join(fixture, "one/src/deep/level-three/parity.txt")));
  assert.ok(fs.existsSync(path.join(fixture, "sandbox/qa-dirty/.git")));
  assert.ok(fs.existsSync(path.join(fixture, "sandbox/qa-clean/.git")));
  assert.ok(!fs.existsSync(path.join(fixture, "code")));
  spawnSync("bash", [path.join(scripts, "fixture-reset.sh"), "--remove"], {
    cwd: scripts,
    env: { ...process.env, QA_OUT: qaOut, QA_FIXTURE: fixture },
  });
  fs.rmSync(qaOut, { recursive: true, force: true });
});

test("fake hc parity seed has plain and recognized program terminals", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "herdr-parity-hc-"));
  const state = path.join(tmp, "state.json");
  const run = (args) => spawnSync(process.execPath, [path.join(scripts, "fake-hc.mjs"), ...args], {
    encoding: "utf8",
    env: { ...process.env, QA_HC_STATE: state, QA_HC_CWD: "/fixture/one", QA_PARITY: "1" },
  });
  const seeded = run(["--qa", "seed"]);
  assert.equal(seeded.status, 0, seeded.stdout + seeded.stderr);
  const listed = run(["ls", "--json"]);
  assert.equal(listed.status, 0, listed.stdout + listed.stderr);
  const terminals = JSON.parse(listed.stdout).terminals;
  assert.equal(terminals.length, 2);
  assert.equal(terminals[0].program.shell, true);
  assert.equal(terminals[1].program.name, "Claude Code");
  assert.equal(terminals[1].program.agent, true);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("web settings carry the fixture projects the Projects view reads", async () => {
  const { webSettings } = await sandboxModule();
  const settings = webSettings("/fixture", {});
  assert.deepEqual(settings.projects, {
    globs: [],
    excludes: [],
    projects: [{ name: "one", path: "/fixture/one" }, { name: "two", path: "/fixture/two" }],
    autoOpen: false,
  });
  assert.deepEqual(settings.pending, { root: "/fixture", auditScript: "/fixture/audit.py" });
});
