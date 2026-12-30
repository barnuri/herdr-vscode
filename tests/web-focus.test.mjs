import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (rel) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), "utf8");
const CSS_FILES = ["web/client/shell.css", "web/client/views/views.css", "web/client/scm/scm.css"];

function rules(css) {
  return [...css.replace(/\/\*[\s\S]*?\*\//gu, "").matchAll(/([^{}]+)\{([^{}]*)\}/gu)]
    .map((match) => ({ head: match[1].trim(), body: match[2] }));
}

/** A focus rule may drop the browser outline only when the same rule draws something else. */
const drawsItsOwnIndicator = (body) => /box-shadow\s*:\s*(?!none)/u.test(body) || /background\s*:\s*(?!transparent\b|none\b)/u.test(body);

test("no :focus-visible rule removes the outline without a visible replacement", () => {
  const offenders = [];
  for (const file of CSS_FILES) {
    for (const rule of rules(read(file))) {
      if (!rule.head.includes(":focus-visible")) continue;
      if (!/outline\s*:\s*none/u.test(rule.body)) continue;
      if (!drawsItsOwnIndicator(rule.body)) offenders.push(`${file} ${rule.head}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test("the focused editor tab shows a ring on the tab, not on its inner button", () => {
  const css = rules(read("web/client/views/views.css"));
  const selector = (value) => css.filter((rule) => rule.head.split(",").map((part) => part.trim()).includes(value));
  const button = selector(".tab-select:focus-visible");
  assert.ok(button.every((rule) => !/outline\s*:\s*none/u.test(rule.body)), ".tab-select:focus-visible does not remove the outline");
  const tab = css.find((rule) => rule.head.includes(":has(.tab-select:focus-visible)"));
  assert.ok(tab, "a rule carries the focus ring for the tab that holds the focused button");
  assert.match(tab.head, /^\.tab:/u);
  assert.match(tab.body, /outline:\s*2px solid var\(--accent\)/u);
});

test("the split divider keeps a focus ring", () => {
  const css = rules(read("web/client/scm/scm.css"));
  const divider = css.find((rule) => rule.head.split(",").map((part) => part.trim()).includes(".split-divider:focus-visible"));
  assert.ok(divider, ".split-divider:focus-visible exists");
  assert.match(divider.body, /outline:\s*2px solid var\(--accent\)/u);
});
