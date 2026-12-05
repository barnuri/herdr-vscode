import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SETTINGS, findSetting } from "../shared/settings-schema.js";

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(repoRoot, file), "utf8");

test("files mod.json lists the LSP palette commands", () => {
  const { palette } = JSON.parse(read("mods/herdr-vscode-files/mod.json"));
  const commands = palette.map((entry) => entry.command);
  for (const command of ["goToTypeDefinition", "callHierarchyIncoming", "callHierarchyOutgoing", "quickFix"]) {
    assert.equal(commands.includes(`herdr-vscode-files.${command}`), true, `${command} missing from palette`);
  }
});

test("files.codeActionsOnSave is an object setting defaulting to an empty map", () => {
  const setting = findSetting("files.codeActionsOnSave");
  assert.ok(setting, "files.codeActionsOnSave missing from settings schema");
  assert.equal(setting.type, "object");
  assert.deepEqual(setting.default, {});
  assert.ok(SETTINGS.includes(setting));
});

test("formatForSave runs the save code actions before formatting, with cx from preview save", () => {
  const edit = read("mods/herdr-vscode-files/edit.js");
  const body = edit.slice(edit.indexOf("async formatForSave("), edit.indexOf("async formatForSave(") + 900);
  assert.match(body, /saveActionKinds\(getSetting\("files", "codeActionsOnSave", \{\}\)\)/);
  assert.match(body, /this\.lspSourceActionsForSave\(cx, file, text, saveActionKinds\(getSetting\("files", "codeActionsOnSave", \{\}\)\)\)/);
  assert.ok(body.indexOf("lspSourceActionsForSave") < body.indexOf("formatText("), "code actions must run before the formatter");
  assert.match(edit, /import \{ saveActionKinds \} from "\.\/lsp-feature-core\.js";/);
  const preview = read("mods/herdr-vscode-files/preview.js");
  assert.match(preview, /this\.formatForSave\(file, typed, quiet \|\| withoutFormatting, cx\)/);
});
