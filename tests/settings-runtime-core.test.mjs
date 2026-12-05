import { test } from "node:test";
import assert from "node:assert/strict";
import { featureEnabled, settingInterval, gateTimer } from "../shared/prepared/settings-runtime-core.js";

test("featureEnabled reads live values and preserves the default", () => {
  assert.equal(featureEnabled(() => undefined, "features", "ci"), true);
  assert.equal(featureEnabled(() => false, "features", "ci"), false);
});

test("settingInterval clamps invalid settings and leaves valid values live", () => {
  assert.equal(settingInterval(() => 1250, "polling", "ciMs", 30000), 1250);
  assert.equal(settingInterval(() => 5, "polling", "ciMs", 30000, 1000), 1000);
  assert.equal(settingInterval(() => "bad", "polling", "ciMs", 30000), 30000);
});

test("gateTimer never calls callbacks while a feature is off", () => {
  const previousNow = Date.now;
  let now = 100;
  Date.now = () => now;
  let on = false;
  let calls = 0;
  let callback = null;
  gateTimer({ every: (_ms, run) => { callback = run; } }, () => on, () => 1000, () => { calls++; });
  callback();
  assert.equal(calls, 0);
  on = true;
  callback();
  assert.equal(calls, 0);
  now = 1200;
  callback();
  assert.equal(calls, 1);
  Date.now = previousNow;
});
