import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { scmView } from "../web/client/scm/view-core.js";

const read = (rel) => readFileSync(fileURLToPath(new URL(`../web/client/scm/${rel}`, import.meta.url)), "utf8");

const ROWS = {
  repo: "demo", branch: "main", ahead: 0, behind: 0, busy: false, error: null, message: "",
  primary: { action: "commit", label: "Commit" },
  groups: [
    {
      id: "workingTree", label: "Changes", count: 1,
      actions: [{ id: "discardAll", title: "Discard All Changes" }],
      files: [{
        path: "src/lib/clock.js", name: "clock.js", dir: "src/lib", letter: "M", color: "modified",
        actions: [
          { id: "openDiff", title: "Open Changes", args: ["src/lib/clock.js", false] },
          { id: "stage", title: "Stage Changes", args: ["src/lib/clock.js"] },
        ],
      }],
    },
  ],
  diff: null,
};

/** @param {any} node @param {(node: any) => boolean} match @param {any[]} [out] @returns {any[]} */
function findAll(node, match, out = []) {
  if (!node || typeof node === "string") return out;
  if (match(node)) out.push(node);
  for (const child of node.children ?? []) findAll(child, match, out);
  return out;
}

const fileRows = () => findAll(scmView(ROWS), (node) => /(^|\s)file(\s|$)/.test(String(node.attrs?.class ?? "")));

test("the Source Control file row has a button that names the file and its state", () => {
  const rows = fileRows();
  assert.equal(rows.length, 1);
  const [open] = findAll(rows[0], (node) => node.attrs?.class === "file-open");
  assert.equal(open.tag, "button", "Tab, Enter and Space work natively");
  assert.match(open.attrs["aria-label"], /src\/lib\/clock\.js/, "the label names the file path");
  assert.match(open.attrs["aria-label"], /modified/u, "the label says the change state in words, not colour alone");
});

test("no button is nested inside another button or a role=button", () => {
  const interactive = (node) => node.tag === "button" || node.attrs?.role === "button";
  for (const parent of findAll(scmView(ROWS), interactive)) {
    assert.deepEqual(parent.children.flatMap((child) => findAll(child, interactive)), []);
  }
});

test("the file row keeps its per-file actions reachable once the row has focus", () => {
  const css = read("scm.css");
  assert.match(css, /\.file:focus-within\s+\.inline-actions/u, "the actions show for keyboard focus, not only :hover");
  assert.match(css, /\.file:has\(\.file-open:focus-visible\)[^{]*\{[^}]*outline:\s*2px solid var\(--accent\)/u, "the focused row has a focus ring");
});

test("the group header actions are in the layout so Tab can reach them", () => {
  const css = read("scm.css");
  const header = /\.group header \.inline-actions\s*\{([^}]*)\}/u.exec(css)?.[1] ?? "";
  assert.doesNotMatch(header, /display:\s*none/u, "a display:none action is never focusable");
  assert.match(css, /\.group header:focus-within\s+\.inline-actions/u, "the header actions show on keyboard focus");
});
