// WCAG 2.2 target size (minimum): every pointer target is at least 24x24 CSS px. The 44px touch
// sizes stay in the stylesheet's media blocks; this test guards the desktop sizes.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const sheets = ["web/client/shell.css", "web/client/views/views.css", "web/client/scm/scm.css"];

// selector to the sheets it is declared in; a dragged divider sets top and bottom, not a height.
const TARGETS = {
  "web/client/shell.css": [".breadcrumb-item", ".panel-actions button", ".terminal-tab-button", ".terminal-list li"],
  "web/client/views/views.css": [
    ".workspace-root",
    ".tree-row",
    ".search-toggle",
    ".search-action",
    ".search-row",
    ".tab-close",
    ".view-row",
    ".view-row-main",
    ".settings-view .setting-control[type=\"checkbox\"]",
    ".view-row input[type=\"checkbox\"]",
  ],
  "web/client/scm/scm.css": [".action", ".file", ".group header", ".tree-dir", { selector: ".split-divider", height: false }],
};

function rules(css) {
  const out = new Map();
  for (const match of css.replace(/\/\*[\s\S]*?\*\//gu, "").matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
    for (const selector of match[1].split(",").map((part) => part.trim().replace(/\s+/gu, " "))) {
      out.set(selector, [...(out.get(selector) ?? []), match[2]]);
    }
  }
  return out;
}

function sizes(bodies, property) {
  const values = [];
  for (const body of bodies ?? []) {
    for (const match of body.matchAll(new RegExp(`(?:^|;)\\s*${property}:\\s*(\\d+)px`, "gu"))) {
      values.push(Number(match[1]));
    }
  }
  return values;
}

test("every pointer target is at least 24x24 in the base stylesheet", () => {
  for (const [file, selectors] of Object.entries(TARGETS)) {
    assert.ok(sheets.includes(file));
    const parsed = rules(fs.readFileSync(path.join(repoRoot, file), "utf8"));
    for (const entry of selectors) {
      const { selector, height = true } = typeof entry === "string" ? { selector: entry } : entry;
      const bodies = parsed.get(selector);
      assert.ok(bodies, `${file} declares ${selector}`);
      const heights = [...sizes(bodies, "height"), ...sizes(bodies, "min-height")];
      const widths = [...sizes(bodies, "width"), ...sizes(bodies, "min-width")];
      if (height) {
        assert.ok(heights.length > 0, `${file} ${selector} sets a height`);
        for (const value of heights) {
          assert.ok(value >= 24, `${file} ${selector} height ${value}px is under 24px`);
        }
      }
      for (const value of widths) {
        assert.ok(value >= 24, `${file} ${selector} width ${value}px is under 24px`);
      }
    }
  }
});
