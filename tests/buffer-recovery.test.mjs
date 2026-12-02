import { test } from "node:test";
import assert from "node:assert/strict";
import { usesRecovery } from "../shared/buffer-recovery-core.js";

test("usesRecovery skips untitled buffers", () => {
  assert.equal(usesRecovery({ untitled: true }), false);
  assert.equal(usesRecovery({}), true);
  assert.equal(usesRecovery(null), false);
});
