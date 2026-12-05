// Files on another machine: the write/list scripts run for real in a local shell, and the web host
// reaches "the machine" through a fake `hc` that runs the program locally and prints hc's JSON.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { parseListing } from "../shared/host.js";
import { LIST_SCRIPT, base64Chunks, toBase64, writeRemoteFile } from "../shared/remote-files-core.js";
import { createNodeHost } from "../web/server/host-node.js";

const execFileAsync = promisify(execFile);

/** @returns {import("../shared/remote-files-core.js").RunOn} */
const localRun = () => async (command, args) => {
  try {
    const { stdout, stderr } = await execFileAsync(command, args, { encoding: "utf8" });
    return { code: 0, stdout, stderr };
  } catch (error) {
    const failed = /** @type {any} */ (error);
    return { code: typeof failed.code === "number" ? failed.code : 1, stdout: failed.stdout ?? "", stderr: failed.stderr ?? String(failed) };
  }
};

test("toBase64 matches Buffer for every length remainder, and chunks join back to the bytes", () => {
  for (const length of [0, 1, 2, 3, 4, 5, 100]) {
    const bytes = Uint8Array.from({ length }, (_, index) => (index * 37 + 11) & 255);
    assert.equal(toBase64(bytes), Buffer.from(bytes).toString("base64"));
  }
  const bytes = Uint8Array.from({ length: 10 }, (_, index) => index);
  const chunks = base64Chunks(bytes, 4);
  assert.equal(chunks.length, 3);
  assert.deepEqual(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk, "base64"))), Buffer.from(bytes));
});

test("writeRemoteFile replaces a file atomically, keeps its mode, makes folders and leaves no temp file", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "herdr-remote-write-"));
  const file = path.join(dir, "a.txt");
  writeFileSync(file, "old");
  chmodSync(file, 0o640);
  const text = `${"héllo ☃ line\n".repeat(9000)}end\n`;
  await writeRemoteFile(localRun(), file, new TextEncoder().encode(text));
  assert.equal(readFileSync(file, "utf8"), text);
  assert.equal(readdirSync(dir).length, 1);
  assert.equal((statSync(file).mode & 0o777).toString(8), "640");

  const nested = path.join(dir, "new", "deeper", "b.txt");
  await writeRemoteFile(localRun(), nested, new Uint8Array());
  assert.equal(readFileSync(nested, "utf8"), "");
});

test("writeRemoteFile removes its temp file and reports the cause when a step fails", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "herdr-remote-write-"));
  const file = path.join(dir, "a.txt");
  const real = localRun();
  /** @type {string[]} */
  const commands = [];
  await assert.rejects(
    writeRemoteFile(async (command, args) => {
      commands.push(command);
      return command === "mv" ? { code: 1, stdout: "", stderr: "mv: denied" } : real(command, args);
    }, file, new TextEncoder().encode("x")),
    /write .*a\.txt: mv: denied/,
  );
  assert.deepEqual(commands, ["sh", "sh", "mv", "rm"]);
  assert.deepEqual(readdirSync(dir), []);
});

test("LIST_SCRIPT output parses to folders first, hidden files included", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "herdr-remote-list-"));
  mkdirSync(path.join(dir, "sub"));
  writeFileSync(path.join(dir, "b.txt"), "");
  writeFileSync(path.join(dir, ".env"), "");
  const result = await localRun()("sh", ["-c", LIST_SCRIPT, "x", dir]);
  assert.deepEqual(parseListing(result.stdout), [{ name: "sub", dir: true }, { name: ".env", dir: false }, { name: "b.txt", dir: false }]);
});

// A stand-in for `hc exec --json --on <machine> [--cwd c] [--timeout s] -- <argv>`: runs argv here.
function fakeHc(dir) {
  const script = path.join(dir, "hc");
  writeFileSync(script, `#!/usr/bin/env node
const { spawnSync } = require("node:child_process");
const argv = process.argv.slice(2);
if (argv[0] !== "exec" || argv[1] !== "--json" || argv[2] !== "--on" || argv[3] !== "box") {
  process.stdout.write(JSON.stringify({ error: { kind: "bad_args", message: "unexpected: " + argv.join(" ") } }));
  process.exit(3);
}
const dash = argv.indexOf("--");
const [command, ...args] = argv.slice(dash + 1);
const result = spawnSync(command, args, { encoding: "buffer" });
process.stdout.write(JSON.stringify({ code: result.status ?? 1, stdout: result.stdout.toString("base64"), stderr: result.stderr.toString("base64"), truncated: false, timed_out: false }));
`);
  chmodSync(script, 0o755);
  return script;
}

test("web host: exec, read, list and write on a machine go through hc exec --on; no machine stays local", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "herdr-remote-host-"));
  const root = path.join(dir, "root");
  mkdirSync(path.join(root, "src"), { recursive: true });
  writeFileSync(path.join(root, "a.txt"), "one\n");
  writeFileSync(path.join(root, "latin.txt"), Buffer.from([0x63, 0x61, 0x66, 0xe9]));
  const host = createNodeHost({ settingsPath: path.join(dir, "settings.json"), hc: fakeHc(dir) });
  const on = "box";

  assert.deepEqual(await host.fs.list(root, { on }), [{ name: "src", dir: true }, { name: "a.txt", dir: false }, { name: "latin.txt", dir: false }]);
  assert.equal(await host.fs.read(path.join(root, "a.txt"), { on }), "one\n");
  assert.equal(await host.fs.read(path.join(root, "latin.txt"), { on, encoding: "iso88591" }), "café");
  assert.equal(await host.fs.read(path.join(root, "missing.txt"), { on }), null);
  assert.equal((await host.exec("echo", ["hi"], { on })).stdout, "hi\n");

  await host.fs.write(path.join(root, "a.txt"), "two ☃\n", "one\n", { on });
  assert.equal(readFileSync(path.join(root, "a.txt"), "utf8"), "two ☃\n");
  await assert.rejects(host.fs.write(path.join(root, "a.txt"), "three\n", "one\n", { on }), /changed on disk since it was read/);
  assert.equal(readFileSync(path.join(root, "a.txt"), "utf8"), "two ☃\n");

  assert.equal(await host.fs.read(path.join(root, "a.txt")), "two ☃\n");
});

test("web host: hc exec errors name the cause", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "herdr-remote-host-"));
  const host = createNodeHost({ settingsPath: path.join(dir, "settings.json"), hc: fakeHc(dir) });
  await assert.rejects(host.fs.list("/", { on: "other" }), /unexpected: exec --json --on other/);
});
