import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (rel) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), "utf8");
const CSS_FILES = ["web/client/shell.css", "web/client/views/views.css", "web/client/scm/scm.css"];

function themes() {
  /** @type {Record<string, Record<string, string>>} */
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
const contrast = (a, b) => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
};

function rules(css) {
  return [...css.replace(/\/\*[\s\S]*?\*\//gu, "").matchAll(/([^{}]+)\{([^{}]*)\}/gu)]
    .map((match) => ({ head: match[1].trim(), body: match[2] }));
}
const allRules = CSS_FILES.flatMap((file) => rules(read(file)).map((rule) => ({ file, ...rule })));
const withSelector = (selector) => allRules.filter((rule) => rule.head.split(",").map((part) => part.trim()).includes(selector));

test("--text-meta clears 4.5:1 on every surface of every theme", () => {
  for (const [name, vars] of Object.entries(themes())) {
    assert.match(vars["--text-meta"] ?? "", /^#[0-9a-f]{6}$/u, `${name} sets --text-meta`);
    for (const surface of ["--bg", "--side", "--status", "--activity"]) {
      const ratio = contrast(vars["--text-meta"], vars[surface]);
      assert.ok(ratio >= 4.5, `${name}: --text-meta on ${surface} is ${ratio.toFixed(2)}:1`);
    }
  }
});

test("meta text roles use --text-meta instead of the theme's --muted", () => {
  const selectors = [
    ".sidebar-body", ".statusbar", ".editor-body", ".editor-breadcrumbs", ".view-empty", ".view-copy", ".empty-copy",
    ".view-row-detail", ".detail-meta", ".run-meta", ".search-line", ".quick-open-row span", ".terminal-tab-button",
    ".web-panel-tab", ".titlebar-workspace", ".view-row-heading", ".file-save-status", ".graph-author", ".toast-body",
  ];
  const offenders = [];
  for (const selector of selectors) {
    const matches = withSelector(selector);
    assert.ok(matches.length, `${selector} has a rule`);
    const coloured = matches.filter((rule) => /color:/u.test(rule.body));
    assert.ok(coloured.some((rule) => /color:\s*var\(--text-meta\)/u.test(rule.body)), `${selector} uses --text-meta`);
    for (const rule of coloured) {
      if (!/color:\s*var\(--text-meta\)/u.test(rule.body)) offenders.push(`${rule.file} ${selector}: ${/color:\s*[^;]+/u.exec(rule.body)?.[0] ?? "no colour"}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test("icons and scrollbars keep the dimmer --muted token", () => {
  const icon = withSelector(".view-row-icon");
  assert.ok(icon.length, ".view-row-icon has a rule");
  assert.ok(icon.every((rule) => /color:\s*var\(--muted\)/u.test(rule.body)), "an icon is still --muted, not body text");
  assert.match(read("web/client/shell.css"), /scrollbar-color:\s*var\(--muted\) transparent/u);
});
