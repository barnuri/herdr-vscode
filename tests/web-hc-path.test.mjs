import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { resolveHc } from "../web/server/hc-path.mjs";

test("resolveHc prefers HC, then the first executable hc on PATH", () => {
  const home = "/home/test";
  assert.equal(resolveHc({ env: { HC: "/custom/hc", PATH: "/bin" }, home, exists: (file) => file === "/custom/hc" || file === "/bin/hc" }), "/custom/hc");
  assert.equal(resolveHc({ env: { PATH: "/missing/bin:/tools/bin" }, home, exists: (file) => file === "/tools/bin/hc" }), "/tools/bin/hc");
});

test("resolveHc finds the user shim and Herdr installation fallbacks", () => {
  const home = "/home/test";
  const shim = path.join(home, ".local/bin/hc");
  const app = path.join(home, ".local/share/herdr-core/active/Herdr Core.app/Contents/MacOS/herdr-core");
  assert.equal(resolveHc({ env: { PATH: "/usr/bin" }, home, exists: (file) => file === shim }), shim);
  assert.equal(resolveHc({ env: { PATH: "/usr/bin" }, home, exists: (file) => file === app }), app);
});

test("resolveHc returns hc when no executable candidate exists", () => {
  assert.equal(resolveHc({ env: {}, home: "/home/test", exists: () => false }), "hc");
});
