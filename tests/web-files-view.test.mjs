import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createFilesVm } from "../shared/web-views-core.js";

// files.js imports browser-only absolute paths, so the rules are checked against the source text.
const read = (rel) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), "utf8");

// A fake host: `settings` holds files.* values, `disk` holds the file text that fs.write stores.
function fakeHost(settings, disk) {
  return {
    settings: { get: (section, key, fallback) => (section === "files" && key in settings ? settings[key] : fallback) },
    fs: {
      read: async () => disk.text,
      write: async (path, text) => {
        disk.text = text;
      },
    },
  };
}

// Opens a file holding `initial`, types `typed` and saves it. Returns the text written to disk.
async function saveWith(settings, initial, typed) {
  const disk = { text: initial };
  const vm = createFilesVm(fakeHost(settings, disk));
  await vm.open({ path: "/root/a.txt", rel: "a.txt" });
  vm.edit(typed);
  assert.equal(await vm.save(), true);
  return disk.text;
}

test("save trims trailing whitespace and adds the final newline when the settings are on", async () => {
  const text = await saveWith({ trimTrailingWhitespace: true, insertFinalNewline: true }, "x\n", "a  \nb");
  assert.equal(text, "a\nb\n");
});

test("save with default settings writes the text unchanged", async () => {
  assert.equal(await saveWith({}, "x\n", "a  \nb"), "a  \nb");
});

test("files.eol CRLF on a file without line breaks gives CRLF on the next line added", async () => {
  const disk = { text: "" };
  const vm = createFilesVm(fakeHost({ eol: "CRLF" }, disk));
  await vm.open({ path: "/root/new.txt", rel: "new.txt" });
  vm.edit("one");
  await vm.save();
  assert.equal(disk.text, "one");
  vm.edit("one\ntwo");
  await vm.save();
  assert.equal(disk.text, "one\r\ntwo");
});

test("file preview takes the full editor body width (BUG-005, G98)", () => {
  const css = read("web/client/views/views.css");
  const rule = css.match(/^\.file-preview \{([^}]*)\}/m)?.[1] ?? "";
  assert.match(rule, /flex:\s*1 1 0/);
  assert.match(rule, /width:\s*100%/);
});

test("search hit on line 1 places the caret at its column (G6)", () => {
  const js = read("web/client/views/files.js");
  assert.match(js, /if \(\(state\.line > 1 \|\| state\.column > 1\) && !state\.loading\)/);
});
