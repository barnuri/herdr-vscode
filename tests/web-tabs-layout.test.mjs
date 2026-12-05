import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../web/client/views/views.css", import.meta.url), "utf8");
const phone = css.slice(css.indexOf("@media (max-width: 720px)"));

test("phone tab strip keeps each tab's width and scrolls instead of shrinking tabs", () => {
  assert.match(phone, /\.tabs \{ overflow-x: auto; overflow-y: hidden; \}/);
  const rule = phone.match(/\.tabs \.tab \{([^}]*)\}/);
  assert.ok(rule, "phone layout needs a .tabs .tab rule");
  assert.match(rule[1], /flex: 0 0 auto/);
  assert.match(rule[1], /min-width: calc\(16px \+ 6px \+ 8ch \+ 12px \+ 44px\)/);
});
