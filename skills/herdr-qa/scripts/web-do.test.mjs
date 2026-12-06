import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const scripts = path.dirname(fileURLToPath(import.meta.url));
const session = "herdr-qa-0123456789ab";

// A run folder with a web session, a sandbox state file, and a fake playwright-cli that logs each call.
function webRun() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "herdr-qa-web-do-"));
  const out = path.join(tmp, "run");
  const bin = path.join(tmp, "bin");
  const log = path.join(tmp, "calls.log");
  fs.mkdirSync(path.join(out, "evidence"), { recursive: true });
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(out, "session.json"), JSON.stringify({ surface: "web" }));
  fs.writeFileSync(path.join(out, "web.json"), JSON.stringify({ origin: "http://127.0.0.1:4321", browser: session, auth: "a".repeat(32) }));
  const fake = path.join(bin, "playwright-cli");
  fs.writeFileSync(fake, `#!/bin/sh
echo "$*" >> "$FAKE_LOG"
case "$*" in
  *" screenshot "*) for a in "$@"; do case "$a" in --filename=*) head -c 4000 /dev/zero > "\${a#--filename=}" ;; esac; done ;;
  *" eval "*) printf '### Result\\n%s\\n' "$FAKE_RESULT" ;;
  *) echo "### Ran" ;;
esac
`, { mode: 0o700 });
  const run = (script, args, result = "") => spawnSync("bash", [path.join(scripts, script), ...args], {
    cwd: scripts, encoding: "utf8", timeout: 20000,
    env: { ...process.env, QA_OUT: out, PATH: `${bin}:${process.env.PATH}`, FAKE_LOG: log, FAKE_RESULT: result },
  });
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n") : []);
  return { out, run, calls };
}

test("web-do.sh viewport resizes the run's browser session", () => {
  const { run, calls } = webRun();
  const result = run("web-do.sh", ["viewport", "390", "844"]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /^OK viewport 390 x 844$/mu);
  assert.deepEqual(calls(), [`-s=${session} resize 390 844`]);
});

test("web-do.sh viewport refuses a missing size, a non-number and a size outside 200 to 4000 px", () => {
  const { run, calls } = webRun();
  for (const args of [["viewport", "390"], ["viewport", "39a", "844"], ["viewport", "-1", "844"], ["viewport", "100", "844"], ["viewport", "390", "5000"]]) {
    const result = run("web-do.sh", args);
    assert.equal(result.status, 1, args.join(" "));
    assert.match(result.stdout, /^FAIL /mu);
  }
  assert.deepEqual(calls(), []);
});

test("web-do.sh hasclass prints yes or no for the first match, and fails when nothing matches", () => {
  const selector = '#activitybar button:nth-child(1)';
  let w = webRun();
  let result = w.run("web-do.sh", ["hasclass", selector, "active"], "1");
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /^OK hasclass .* active = yes$/mu);

  w = webRun();
  result = w.run("web-do.sh", ["hasclass", selector, "active"], "0");
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /^OK hasclass .* active = no$/mu);

  w = webRun();
  result = w.run("web-do.sh", ["hasclass", "#no-such-element", "active"], "-1");
  assert.equal(result.status, 1);
  assert.match(result.stdout, /^FAIL no element matches #no-such-element/mu);
});

test("web-do.sh hasclass refuses a class name that is not one CSS class", () => {
  const { run } = webRun();
  const result = run("web-do.sh", ["hasclass", "#activitybar button", "active pressed"], "1");
  assert.equal(result.status, 1);
  assert.match(result.stdout, /^FAIL class must be one CSS class name/mu);
});

test("web-shot.sh only takes a screenshot, so the viewport set by viewport stays", () => {
  const { run, calls, out } = webRun();
  const result = run("web-shot.sh", ["mobile-check"]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.ok(fs.statSync(path.join(out, "evidence", "mobile-check.png")).size > 3000);
  assert.equal(calls().length, 1);
  assert.match(calls()[0], new RegExp(`^-s=${session} screenshot --filename=`, "u"));
});

test("pendingSettings leaves the audit script out only when QA_NO_AUDIT is 1", async () => {
  const { pendingSettings } = await import(pathToFileURL(path.join(scripts, "web-sandbox.mjs")).href);
  assert.deepEqual(pendingSettings("/fixture", { QA_NO_AUDIT: "1" }), { pending: { root: "/fixture" } });
  assert.deepEqual(pendingSettings("/fixture", {}), { pending: { auditScript: "/fixture/audit.py", root: "/fixture" } });
  assert.equal(pendingSettings("/fixture", { QA_NO_AUDIT: "0" }).pending.auditScript, "/fixture/audit.py");
});

test("web-do.sh value saves the exact textarea value, newlines and trailing text included", () => {
  const { out, run } = webRun();
  const value = "line one\nZZ";
  const result = run("web-do.sh", ["value", "#editor-body textarea.file-editor", "ed"], JSON.stringify(JSON.stringify(value)));
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /^OK .*ed\.txt: line one\|ZZ$/mu);
  assert.equal(fs.readFileSync(path.join(out, "evidence", "ed.txt"), "utf8"), value);
});

test("web-do.sh value fails when no input or textarea matches", () => {
  const { run } = webRun();
  const result = run("web-do.sh", ["value", "#nothing", "ed"], JSON.stringify("null"));
  assert.equal(result.status, 1);
  assert.match(result.stdout, /^FAIL no input or textarea matches #nothing/mu);
});
