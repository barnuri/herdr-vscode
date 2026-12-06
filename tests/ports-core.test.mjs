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

test("ports poll options cap the backoff at 5 s and never below the base", async () => {
  const { portsPollOptions } = await import("../shared/ports-core.js");
  const { PollPacer } = await import("../shared/poll-core.js");
  assert.deepEqual(portsPollOptions(3000), { baseMs: 3000, maxMs: 5000 });
  assert.deepEqual(portsPollOptions(60000), { baseMs: 60000, maxMs: 60000 });
  const pacer = new PollPacer(portsPollOptions(3000));
  for (let i = 0; i < 20; i++) {
    pacer.note({ changed: false, tookMs: 100 });
  }
  assert.equal(pacer.nextMs(), 5000);
});
