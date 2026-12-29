// The web workbench asks with its own dialog (themed, focus trapped, Escape closes) and never with
// window.confirm / window.prompt / window.alert.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const clientDir = path.join(repoRoot, "web", "client");

function javascriptFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return javascriptFiles(full);
    return entry.name.endsWith(".js") ? [full] : [];
  });
}

test("no web client file opens a native browser dialog", () => {
  const offenders = javascriptFiles(clientDir)
    .filter((file) => /\bwindow\.(?:confirm|prompt|alert)\s*\(/u.test(fs.readFileSync(file, "utf8")))
    .map((file) => path.relative(repoRoot, file));
  assert.deepEqual(offenders, []);
});

test("the shared dialog is modal, focused, themed and escapable", () => {
  const source = fs.readFileSync(path.join(clientDir, "views", "dialog.js"), "utf8");
  assert.match(source, /aria-modal/u);
  assert.match(source, /role.*alertdialog|alertdialog/u);
  assert.match(source, /aria-labelledby/u);
  assert.match(source, /Escape/u);
  assert.match(source, /focusable\(panel\)/u);
  assert.match(source, /restore\.focus/u);
  assert.match(source, /dialog-danger/u);
});

test("the dialog module exports the confirm and prompt helpers", async () => {
  const dialog = await import("../web/client/views/dialog.js");
  assert.equal(typeof dialog.confirmAction, "function");
  assert.equal(typeof dialog.promptAction, "function");
});

test("every former native-dialog call site imports the shared dialog", () => {
  for (const file of ["workspace.js", "tabs.js", "files.js", "browser.js"]) {
    const source = fs.readFileSync(path.join(clientDir, "views", file), "utf8");
    assert.match(source, /from "\.\/dialog\.js"/u, file);
  }
});
