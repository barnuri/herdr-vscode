import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), "app-workspace.sh");

// Runs `app-workspace.sh verify` against a fake shared.json holding the given herdr-vscode.workspace value.
function verify(workspace) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "herdr-qa-ws-"));
  const out = path.join(tmp, "run");
  fs.mkdirSync(out);
  fs.writeFileSync(path.join(out, "session.json"), JSON.stringify({ surface: "app" }));
  const shared = path.join(tmp, "shared.json");
  const real = fs.realpathSync(out);
  const want = path.join(real, "fixture", "qa.code-workspace");
  const value = typeof workspace === "function" ? workspace(want) : workspace;
  fs.writeFileSync(shared, JSON.stringify({ other: 1, ...(value === undefined ? {} : { "herdr-vscode.workspace": value }) }));
  const result = spawnSync("bash", [script, "verify"], { encoding: "utf8", env: { ...process.env, QA_OUT: out, QA_SHARED_JSON: shared, QA_FIXTURE: "" } });
  return { status: result.status, out: result.stdout.trim(), want };
}

test("verify passes when the workspace is null, absent, or has no file", () => {
  for (const value of [null, undefined, { file: null, roots: [] }]) {
    const result = verify(value);
    assert.equal(result.status, 0, result.out);
    assert.match(result.out, /^OK /u);
  }
});

test("verify passes when the file is this run's qa.code-workspace", () => {
  const result = verify((want) => ({ file: want }));
  assert.equal(result.status, 0, result.out);
  assert.match(result.out, /^OK workspace is this run's/u);
});

test("verify fails with the stale path when another run's workspace is open", () => {
  const stale = "/tmp/old-run/fixture/qa.code-workspace";
  const result = verify({ file: stale });
  assert.equal(result.status, 1);
  assert.ok(result.out.startsWith(`FAIL stale workspace open: ${stale} `), result.out);
});
