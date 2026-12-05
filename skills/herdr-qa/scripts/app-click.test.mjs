import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const scripts = path.dirname(fileURLToPath(import.meta.url));
const lib = path.join(scripts, "lib.sh");

// Runs shot_point_check from lib.sh in a bash subprocess. Returns the FAIL/OK line and exit status.
function check(args) {
  const quoted = args.map((arg) => `'${arg}'`).join(" ");
  const result = spawnSync("bash", ["-c", `. '${lib}'; shot_point_check ${quoted}; echo OK done`], { encoding: "utf8" });
  return { status: result.status, out: (result.stdout + result.stderr).trim() };
}

test("shot_point_check passes in-range image pixels, edges included", () => {
  assert.deepEqual(check(["1400", "900", "0", "0", "1400", "900", "700", "450"]), { status: 0, out: "OK done" });
  assert.deepEqual(check(["1400", "900", "10", "20", "30", "40"]), { status: 0, out: "OK done" });
});

test("shot_point_check rejects a negative point before any click", () => {
  const result = check(["1400", "900", "-4088", "441"]);
  assert.equal(result.status, 1);
  assert.equal(result.out, "FAIL -4088 441 is outside the last screenshot (1400x900): pass image pixels, not screen coordinates");
});

test("shot_point_check rejects a point beyond the image width or height", () => {
  assert.match(check(["1400", "900", "1401", "10"]).out, /^FAIL 1401 10 is outside the last screenshot \(1400x900\)/u);
  assert.match(check(["1400", "900", "10", "901"]).out, /^FAIL 10 901 is outside/u);
  assert.match(check(["1400", "900", "5", "10", "-4269", "250"]).out, /^FAIL -4269 250 is outside/u);
});

test("shot_point_check rejects a non-integer point", () => {
  assert.match(check(["1400", "900", "10.5", "20"]).out, /^FAIL 10\.5 20 is not a whole-pixel point/u);
  assert.match(check(["1400", "900", "", "20"]).out, /^FAIL .* is not a whole-pixel point/u);
});

test("app-click.sh refuses an out-of-range point before it focuses Herdr or sends input", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "herdr-qa-click-"));
  const out = path.join(tmp, "session");
  const fixture = path.join(out, "fixture");
  const cache = path.join(out, "native");
  const bin = path.join(tmp, "bin");
  const reached = path.join(tmp, "reached");
  fs.mkdirSync(fixture, { recursive: true });
  fs.mkdirSync(cache, { recursive: true });
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(out, "session.json"), JSON.stringify({ surface: "app" }));
  fs.writeFileSync(path.join(fixture, ".herdr-qa-fixture"), "marker\n");
  fs.writeFileSync(path.join(cache, "space-id"), "qa-space\n");
  fs.writeFileSync(path.join(cache, "last-shot-size"), "1400 900\n");
  // A stub input tool. It records any call, so a passing check would leave a file behind.
  const stub = path.join(cache, "herdr-qa-input");
  fs.writeFileSync(stub, `#!/bin/sh\necho called > "${reached}"\n`, { mode: 0o755 });
  // A stub herdr-app that reports the QA space as active. The check runs before any focus call.
  fs.writeFileSync(path.join(bin, "herdr-app"), `#!/bin/sh\necho '{"space":"qa-space"}'\n`, { mode: 0o755 });
  const env = { ...process.env, QA_OUT: out, QA_CACHE: cache, PATH: `${bin}:${process.env.PATH}` };
  const run = (args) => spawnSync("bash", [path.join(scripts, "app-click.sh"), ...args], { encoding: "utf8", env, timeout: 30000 });

  for (const args of [["click", "-4088", "441"], ["double", "10", "901"], ["drag", "10", "10", "1401", "10"], ["scroll", "-1", "5", "3"]]) {
    const result = run(args);
    assert.equal(result.status, 1, `${args.join(" ")}: ${result.stdout}${result.stderr}`);
    assert.match(result.stdout, /^FAIL .* is outside the last screenshot \(1400x900\): pass image pixels, not screen coordinates/u);
    assert.ok(!fs.existsSync(reached), `${args.join(" ")} reached the input tool`);
  }
});
