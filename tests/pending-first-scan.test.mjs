import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const source = fs.readFileSync(new URL("../mods/herdr-vscode-pending/main.js", import.meta.url), "utf8");
const initBody = source.slice(source.indexOf("  init(given, cx) {"), source.indexOf("  /** @param {any} cx @returns {void} */\n  scheduleScan"));

test("Pending init starts the first scan from a timer, not from init", () => {
  const afterTimer = initBody.indexOf("cx.timer.after(HerdrVscodePending.FIRST_SCAN_MS");
  const firstScan = initBody.indexOf("this.scan(cx");
  assert.ok(afterTimer > 0, "the first scan has a timer");
  assert.ok(firstScan > afterTimer, "no scan call runs before that timer is set");
});
