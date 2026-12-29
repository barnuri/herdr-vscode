import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (rel) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), "utf8");
const CLIENT_DIR = fileURLToPath(new URL("../web/client", import.meta.url));
const clientFiles = readdirSync(CLIENT_DIR, { recursive: true, encoding: "utf8" })
  .filter((name) => name.endsWith(".js"))
  .map((name) => `web/client/${name.replaceAll("\\", "/")}`);

test("no view asks the browser for a confirm, prompt or alert", () => {
  const offenders = clientFiles.filter((file) => /window\.(?:confirm|prompt|alert)\s*\(/u.test(read(file)));
  assert.deepEqual(offenders, []);
  const bare = clientFiles.filter((file) => /(?:^|[^.\w])(confirm|prompt|alert)\s*\(\s*[`"']/u.test(read(file)));
  assert.deepEqual(bare, []);
});

test("the dialog component is a modal with a way out and a focus return", () => {
  const dialog = read("web/client/views/dialog.js");
  assert.match(dialog, /export (?:async function|function|const) confirmDialog|export .*confirmDialog/u, "confirmDialog is exported");
  assert.match(dialog, /export .*promptDialog/u, "promptDialog is exported");
  assert.match(dialog, /setAttribute\("role", "dialog"\)|role", "dialog"/u, "the container is a dialog");
  assert.match(dialog, /aria-modal/u, "the dialog is modal");
  assert.match(dialog, /aria-labelledby/u, "the dialog is named by its title");
  assert.match(dialog, /"cancel"/u, "Escape closes it through the cancel event");
  assert.match(dialog, /focus\(\)/u, "focus goes back to the trigger");
  assert.match(dialog, /danger/u, "the dangerous action takes a danger variant");
});

test("the destructive and naming call sites go through the dialog", () => {
  const expectations = {
    "web/client/views/workspace.js": [/await promptDialog\(/u, /await confirmDialog\(/u],
    "web/client/views/tabs.js": [/await confirmDialog\(/u],
    "web/client/views/files.js": [/await promptDialog\(/u],
    "web/client/views/browser.js": [/await confirmDialog\(/u],
  };
  for (const [file, patterns] of Object.entries(expectations)) {
    const source = read(file);
    for (const pattern of patterns) {
      assert.match(source, pattern, `${file} uses ${pattern}`);
    }
  }
});

test("the dialog takes its look from the theme tokens", () => {
  const css = read("web/client/shell.css");
  assert.match(css, /dialog\.app-dialog\s*\{[^}]*background:\s*var\(--popover\)/u);
  assert.match(css, /dialog\.app-dialog::backdrop/u);
  assert.match(css, /\.app-dialog-danger\s*\{[^}]*background:\s*var\(--status-failure\)/u);
});
