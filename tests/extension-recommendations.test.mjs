import { test } from "node:test";
import assert from "node:assert/strict";
import { SETTINGS, findSetting } from "../shared/settings-schema.js";

// ST-11 is Not Done: no setting may promise extension recommendations without a reader.
test("extension recommendations: no unread setting is declared", () => {
  assert.equal(findSetting("extensions.ignoredRecommendations"), null);
  assert.equal(SETTINGS.some((setting) => /recommend/i.test(setting.description)), false);
});
