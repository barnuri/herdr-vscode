import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { ENCODINGS, decodeBytes, encodeText, encodingCommand, iconvName, knownEncoding, normalizeEncoding } from "../shared/encoding-core.js";
import { createFilesVm } from "../shared/web-views-core.js";
import { createNodeHost } from "../web/server/host-node.js";
import { createFakeHost } from "./fake-host.mjs";

// "café ñandú – naïve" in Latin-1 has no en dash, so the sample sticks to the Latin-1 range.
const SAMPLE = "café ñandú über\nnaïve ¿qué? £5 ©\n";

const iconv = (from, to, bytes) => execFileSync("iconv", ["-f", from, "-t", to], { input: bytes });

test("encoding names and aliases normalize to one id; unknown names fall back to UTF-8", () => {
  assert.equal(normalizeEncoding("latin1"), "iso88591");
  assert.equal(normalizeEncoding("ISO-8859-1"), "iso88591");
  assert.equal(normalizeEncoding("cp1252"), "windows1252");
  assert.equal(normalizeEncoding("utf8"), "utf8");
  assert.equal(normalizeEncoding("klingon"), "utf8");
  assert.equal(knownEncoding("klingon"), null);
  assert.equal(iconvName("latin1"), "ISO-8859-1");
});

test("Latin-1 bytes decode to text and encode back; the UTF-8 save matches iconv byte for byte", () => {
  const latin1 = iconv("UTF-8", "ISO-8859-1", Buffer.from(SAMPLE));
  assert.equal(decodeBytes(latin1, "iso88591"), SAMPLE);
  assert.deepEqual(Buffer.from(encodeText(SAMPLE, "iso88591")), latin1);
  assert.deepEqual(Buffer.from(encodeText(decodeBytes(latin1, "iso88591"), "utf8")), iconv("ISO-8859-1", "UTF-8", latin1));
});

test("every encoding round trips the text it can hold and matches iconv", () => {
  for (const { id, iconv: name } of ENCODINGS) {
    const text = id === "ascii" ? "plain text\n" : SAMPLE;
    const bytes = encodeText(text, id);
    assert.equal(decodeBytes(bytes, id), text, id);
    if (id !== "utf8bom") {
      assert.deepEqual(Buffer.from(bytes), iconv("UTF-8", name, Buffer.from(text)), id);
    }
  }
  assert.deepEqual([...encodeText("a", "utf8bom")], [0xef, 0xbb, 0xbf, 0x61]);
  assert.equal(decodeBytes(Uint8Array.from([0xef, 0xbb, 0xbf, 0x61]), "utf8bom"), "a");
});

test("Windows-1252 maps 0x80..0x9F to its own characters, Latin-1 does not", () => {
  const bytes = Uint8Array.from([0x80, 0x93, 0x94, 0x99]);
  assert.equal(decodeBytes(bytes, "windows1252"), "€“”™");
  assert.deepEqual(Buffer.from(encodeText("€“”™", "windows1252")), Buffer.from(bytes));
  assert.deepEqual(Buffer.from(encodeText("€“”™", "windows1252")), iconv("UTF-8", "WINDOWS-1252", Buffer.from("€“”™")));
});

test("a character the encoding cannot hold throws instead of turning into ?", () => {
  assert.throws(() => encodeText("snow ☃", "iso88591"), /U\+2603 cannot be saved as Latin-1/);
  assert.throws(() => encodeText("é", "ascii"), /U\+00E9/);
});

test("encoding commands parse to an action and an encoding id", () => {
  assert.deepEqual(encodingCommand("reopenEncodingIso88591"), { action: "reopen", encoding: "iso88591" });
  assert.deepEqual(encodingCommand("saveEncodingUtf8bom"), { action: "save", encoding: "utf8bom" });
  assert.equal(encodingCommand("saveEncodingKlingon"), null);
  assert.equal(encodingCommand("save"), null);
});

test("web host: open a Latin-1 file, save it as UTF-8, bytes equal iconv; a changed file refuses the write", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "herdr-encoding-"));
  const file = path.join(dir, "latin1.txt");
  const latin1 = iconv("UTF-8", "ISO-8859-1", Buffer.from(SAMPLE));
  writeFileSync(file, latin1);
  const host = createNodeHost({ settingsPath: path.join(dir, "settings.json") });

  const text = await host.fs.read(file, { encoding: "iso88591" });
  assert.equal(text, SAMPLE);
  await host.fs.write(file, text, text, { encoding: "utf8", expectedEncoding: "iso88591" });
  assert.deepEqual(readFileSync(file), iconv("ISO-8859-1", "UTF-8", latin1));

  // The file changed after it was read: the write is refused and the new bytes stay.
  writeFileSync(file, "changed outside\n");
  await assert.rejects(host.fs.write(file, "mine\n", text, { encoding: "utf8" }), /changed on disk since it was read/);
  assert.equal(readFileSync(file, "utf8"), "changed outside\n");

  // A text the encoding cannot hold is refused before the file is touched.
  await assert.rejects(host.fs.write(file, "snow ☃", "changed outside\n", { encoding: "iso88591", expectedEncoding: "utf8" }), /cannot be saved as Latin-1/);
  assert.equal(readFileSync(file, "utf8"), "changed outside\n");
});

test("files vm reopens with an encoding, refuses to reopen over edits, and saves with an encoding", async () => {
  const root = { name: "repo", path: "/repo", on: null };
  const host = createFakeHost({ shared: { "herdr-vscode.workspace": { roots: [root] } }, files: { "/repo/a.txt": "one" } });
  const reads = [];
  const read = host.fs.read;
  host.fs.read = async (file, options) => (reads.push(options?.encoding), read(file, options));
  const writes = [];
  const write = host.fs.write;
  host.fs.write = async (file, text, expected, options) => (writes.push(options), write(file, text, expected));

  const vm = createFilesVm(host);
  await vm.open({ root, rel: "a.txt" });
  assert.equal(vm.state.encoding, "utf8");
  await vm.reopen("latin1");
  assert.equal(vm.state.encoding, "iso88591");
  assert.equal(reads.at(-1), "iso88591");

  vm.edit("two");
  assert.equal(await vm.reopen("utf8"), false);
  assert.match(vm.state.error, /Save or discard/);
  assert.equal(vm.state.encoding, "iso88591");

  assert.equal(await vm.save({ encoding: "utf8" }), true);
  assert.deepEqual(writes.at(-1), { encoding: "utf8", expectedEncoding: "iso88591" });
  assert.equal(vm.state.encoding, "utf8");
  assert.equal(await vm.save({ encoding: "utf8" }), false, "an unchanged file saved in its own encoding is a no-op");
});
