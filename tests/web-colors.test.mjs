import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (rel) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), "utf8");
const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//gu, "");
const CSS_FILES = ["web/client/shell.css", "web/client/views/views.css", "web/client/scm/scm.css"];

/** @returns {Record<string, Record<string, string>>} theme name to the variables its block sets */
function themes() {
  const out = {};
  for (const block of read("web/client/theme.css").matchAll(/\[data-theme="([^"]+)"\] \{([^}]*)\}/gu)) {
    /** @type {Record<string, string>} */
    const vars = {};
    for (const line of block[2].split(";")) {
      const match = /^\s*(--[\w-]+):\s*(#[0-9a-fA-F]{6})\s*$/u.exec(line);
      if (match) vars[match[1]] = match[2];
    }
    out[block[1]] = vars;
  }
  return out;
}

const luminance = (hex) => {
  const channel = (index) => {
    const value = parseInt(hex.slice(index, index + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
};

/** @param {string} a @param {string} b WCAG 2 contrast ratio */
const contrast = (a, b) => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
};

/** Blends `color` over `surface` at `alpha`, the way color-mix() in srgb does. */
const blend = (color, surface, alpha) => "#" + [1, 3, 5]
  .map((index) => Math.round(parseInt(color.slice(index, index + 2), 16) * alpha + parseInt(surface.slice(index, index + 2), 16) * (1 - alpha)).toString(16).padStart(2, "0"))
  .join("");

function rules(css) {
  return [...stripComments(css).matchAll(/([^{}]+)\{([^{}]*)\}/gu)].map((match) => ({ head: match[1].trim(), body: match[2] }));
}

test("the text on an active row meets 4.5:1 in every theme", () => {
  for (const [name, vars] of Object.entries(themes())) {
    const ratio = contrast(vars["--fg"], vars["--selected"]);
    assert.ok(ratio >= 4.5, `${name}: --fg on --selected is ${ratio.toFixed(2)}:1`);
  }
});

test("status, git and link colours meet 4.5:1 on both surfaces in every theme", () => {
  const keys = ["--status-success", "--status-failure", "--status-running", "--git-added", "--git-modified", "--git-deleted", "--text-link"];
  for (const [name, vars] of Object.entries(themes())) {
    for (const key of keys) {
      assert.match(vars[key] ?? "", /^#[0-9a-f]{6}$/u, `${name} sets ${key}`);
      for (const surface of [vars["--bg"], vars["--side"]]) {
        const ratio = contrast(vars[key], surface);
        assert.ok(ratio >= 4.5, `${name}: ${key} on ${surface} is ${ratio.toFixed(2)}:1`);
      }
    }
  }
});

test("the current find match and the diff hunk keep 4.5:1 in every theme", () => {
  const views = rules(read("web/client/views/views.css"));
  const rule = (selector) => views.find((entry) => entry.head.split(",").map((part) => part.trim()).includes(selector))?.body ?? "";
  assert.match(rule(".find-current"), /background:\s*var\(--selection\)/u, "the current match uses the selection token");
  assert.match(rule(".find-match"), /background:\s*color-mix\(in srgb, var\(--accent\) 20%, transparent\)/u, "a match is an accent tint");
  for (const [name, vars] of Object.entries(themes())) {
    const ratio = contrast(vars["--fg"], vars["--selection"]);
    assert.ok(ratio >= 4.5, `${name}: the current match text is ${ratio.toFixed(2)}:1`);
    const tint = blend(vars["--accent"], vars["--bg"], 0.2);
    const match = contrast(vars["--fg"], tint);
    assert.ok(match >= 4.5, `${name}: a find match text is ${match.toFixed(2)}:1`);
  }
  const scm = rules(read("web/client/scm/scm.css"));
  const hunk = scm.find((entry) => entry.head.includes(".diff tr.hunk td"))?.body ?? "";
  assert.match(hunk, /background:\s*color-mix\(in srgb, var\(--accent\) 10%, transparent\)/u, "a hunk header is an accent tint");
  assert.match(hunk, /color:\s*var\(--fg\)/u, "hunk header text is the body colour");
});

test("component rules name no raw colour: the theme file owns every value", () => {
  const offenders = [];
  for (const file of CSS_FILES) {
    for (const rule of rules(read(file))) {
      if (rule.head.startsWith(":root")) continue;
      const raw = rule.body.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(/gu);
      if (raw) offenders.push(`${file} ${rule.head}: ${raw.join(", ")}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test("the active graph row and the CI rows take their colours from the theme tokens", () => {
  const css = rules(read("web/client/views/views.css"));
  const rule = (selector) => css.find((entry) => entry.head.split(",").map((part) => part.trim()).includes(selector))?.body ?? "";
  assert.match(rule(".graph-row.active"), /background:\s*var\(--selected\)/u);
  assert.match(rule(".ci-run:hover"), /background:\s*var\(--selected\)/u);
  assert.match(rule(".ci-run.success .run-glyph"), /color:\s*var\(--status-success\)/u);
  assert.match(rule(".ci-run.failure .run-glyph"), /color:\s*var\(--status-failure\)/u);
  assert.match(rule(".ci-run.running .run-glyph"), /color:\s*var\(--status-running\)/u);
  assert.match(rule(".markdown-preview a"), /color:\s*var\(--text-link\)/u);
  assert.match(rule(".view-chip.active"), /color:\s*var\(--accent-fg\)/u);
});
