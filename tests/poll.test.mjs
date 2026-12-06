import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { PollPacer, stalest } from "../shared/poll-core.js";

test("PollPacer starts at the base and grows while nothing changes", () => {
  const pacer = new PollPacer({ baseMs: 4000, maxMs: 30000 });
  assert.equal(pacer.nextMs(), 4000);
  pacer.note({ changed: false, tookMs: 50 });
  assert.equal(pacer.nextMs(), 6400);
  pacer.note({ changed: false, tookMs: 50 });
  assert.equal(pacer.nextMs(), 10240);
});

test("PollPacer stops growing at the maximum", () => {
  const pacer = new PollPacer({ baseMs: 4000, maxMs: 30000 });
  for (let i = 0; i < 20; i++) {
    pacer.note({ changed: false, tookMs: 50 });
  }
  assert.equal(pacer.nextMs(), 30000);
});

test("PollPacer snaps back to the base when the result changes, and on reset", () => {
  const pacer = new PollPacer({ baseMs: 4000, maxMs: 30000 });
  pacer.note({ changed: false, tookMs: 50 });
  pacer.note({ changed: true, tookMs: 50 });
  assert.equal(pacer.nextMs(), 4000);
  pacer.note({ changed: false, tookMs: 50 });
  pacer.reset();
  assert.equal(pacer.nextMs(), 4000);
});

test("PollPacer waits at least loadFactor times a slow run", () => {
  const pacer = new PollPacer({ baseMs: 4000, maxMs: 60000, loadFactor: 10 });
  pacer.note({ changed: true, tookMs: 2500 });
  assert.equal(pacer.nextMs(), 25000);
  pacer.note({ changed: true, tookMs: 9000 });
  assert.equal(pacer.nextMs(), 60000);
});

test("PollPacer keeps the maximum at or above the base", () => {
  const pacer = new PollPacer({ baseMs: 5000, maxMs: 1000 });
  assert.equal(pacer.nextMs(), 5000);
});

test("stalest picks never-fetched keys first, then the oldest, up to the limit", () => {
  const fetchedAt = new Map([["a", 9000], ["b", 1000], ["c", 5000]]);
  assert.deepEqual(stalest(["a", "b", "c", "d"], fetchedAt, 10000, 2, 0), ["d", "b"]);
});

test("stalest skips keys younger than the minimum age", () => {
  const fetchedAt = new Map([["a", 9500], ["b", 1000]]);
  assert.deepEqual(stalest(["a", "b"], fetchedAt, 10000, 3, 2000), ["b"]);
  assert.deepEqual(stalest(["a"], fetchedAt, 10000, 3, 2000), []);
});

// These polls run a process (lsof, git, python) on each tick, so each must back off through
// PollPacer instead of a fixed cx.timer.every interval.
const PACED_POLLS = [
  { mod: "herdr-vscode-panel", base: "HerdrVscodePanel.PORTS_POLL_MS", construct: "new PollPacer(portsPollOptions(" },
  { mod: "herdr-vscode-scripts", base: "HerdrVscodeScripts.DETECT_MS" },
  { mod: "herdr-vscode-pending", base: "HerdrVscodePending.REFRESH_MS" },
];

for (const { mod, base, construct = `new PollPacer({ baseMs: ${base},` } of PACED_POLLS) {
  test(`${mod} paces ${base} with PollPacer, not a fixed timer`, () => {
    const source = fs.readFileSync(new URL(`../mods/${mod}/main.js`, import.meta.url), "utf8");
    assert.match(source, /import \{ PollPacer \} from "\.\/poll-core\.js";/);
    assert.ok(source.includes(construct), `${mod}: no PollPacer with base ${base}`);
    assert.ok(!source.includes(`timer.every(${base},`), `${mod}: ${base} still drives a fixed timer.every`);
    assert.match(source, /cx\.timer\.after\(this\.\w+Pacer\.nextMs\(\)/);
  });
}
