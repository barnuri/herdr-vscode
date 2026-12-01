import { test } from "node:test";
import assert from "node:assert/strict";
import { portVisible } from "../shared/ports-core.js";

const port = { port: 4173, pid: 12, cmd: "vite", hosts: ["127.0.0.1"] };

test("port filters accept all, exact ports, ranges and process fragments", () => {
  assert.equal(portVisible([], port), true);
  assert.equal(portVisible(["3000"], port), false);
  assert.equal(portVisible(["4173"], port), true);
  assert.equal(portVisible(["4000-4200"], port), true);
  assert.equal(portVisible(["VIT"], port), true);
  assert.equal(portVisible(["node"], port), false);
  assert.equal(portVisible(["", null], port), true);
});
