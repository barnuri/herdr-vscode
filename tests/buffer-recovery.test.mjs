import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { randomUUID } from "node:crypto";
import { bufferRecoveryKey, recoveryFile, recoveryIdentity, usesRecovery } from "../shared/buffer-recovery-core.js";

const directory = "/app/data/herdr-vscode-recovery";
const { files, host, notices } = globalThis.recoveryTest = {
  files: new Map(),
  host: { beforeWrite: async () => {} },
  notices: [],
};
const stubs = {
  herdr: `export const appHome = () => '/app';
    export async function readTextFile(path) { return recoveryTest.files.get(path) ?? null; }
    export async function writeTextFile(path, text, expected) {
      await recoveryTest.host.beforeWrite(path, text);
      if (Buffer.byteLength(text) > 1024 * 1024 || (recoveryTest.files.get(path) ?? null) !== expected) throw Error('Write rejected');
      recoveryTest.files.set(path, text);
    }`,
  "fs/promises": `export async function unlink(path) { recoveryTest.files.delete(path); }`,
  "./log.js": `export function toast(mod, spec) { recoveryTest.notices.push(spec); }`,
};
const hooks = `
const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) {
    return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  }
  return next(specifier, context);
}
`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);
const { latestRecovery, loadRecovery, writeRecovery } = await import("../shared/local-buffer-recovery.js");

const record = (saved, text) => ({ saved, text, at: Date.now() });
const manifest = (path) => `${directory}/v2-${recoveryIdentity(path)}`;
const legacy = (path) => `${directory}/${recoveryFile(path)}.json`;

beforeEach(() => {
  files.clear();
  notices.length = 0;
  host.beforeWrite = async () => {};
});

test("Untitled recovery uses a stable ID instead of its displayed path", async () => {
  assert.equal(usesRecovery({ untitled: true }), false);
  assert.equal(usesRecovery({ on: "remote", root: "/repo", rel: "file" }), false);
  assert.equal(usesRecovery({}), true);
  assert.equal(usesRecovery(null), false);
  const file = { untitled: true, bufferId: "draft-a", root: "/repo", rel: "Untitled-1" };
  const key = bufferRecoveryKey(file);
  assert.equal(usesRecovery(file), true);
  assert.equal(await writeRecovery(key, "pane", record("", "draft")), true);
  const restored = await loadRecovery(bufferRecoveryKey({ ...file, rel: "Renamed" }), "");
  assert.equal(restored.text, "draft");
  assert.equal(await loadRecovery(bufferRecoveryKey({ ...file, bufferId: "draft-b" }), ""), null);
  assert.equal(await writeRecovery(key, "pane", null, restored), true);
  assert.equal(await loadRecovery(key, ""), null);
});

test("legacy collisions cannot load or discard someone else's draft", async () => {
  const path = "/repo/a b";
  const other = "/repo/a_20b";
  assert.equal(legacy(path), legacy(other));
  assert.notEqual(manifest(path), manifest(other));
  assert.notEqual(manifest(`/one/${"x".repeat(200)}`), manifest(`/two/${"x".repeat(200)}`));
  files.set(legacy(path), JSON.stringify({ path, ...record("base", "draft") }));
  assert.equal(await loadRecovery(other, "base"), null);
  assert.equal(await writeRecovery(other, "pane", null, { revision: undefined }), true);
  assert.equal((await loadRecovery(path, "base")).text, "draft");
});

test("large recovery compares the stored draft against changed disk and keeps it until discard", async () => {
  const path = "/repo/large";
  const saved = "a".repeat(700_000);
  const text = `${"b".repeat(262_143)}${"😀".repeat(170_000)}`;
  assert.equal(await writeRecovery(path, "pane", record(saved, text)), true);
  assert.ok(JSON.parse(files.get(manifest(path))).chunks > 1);
  const conflict = await loadRecovery(path, "changed on disk");
  assert.equal(conflict.diskChanged, true);
  assert.equal(conflict.saved, saved);
  assert.equal(conflict.text, text);
  assert.deepEqual(await loadRecovery(path, null), conflict);
  assert.deepEqual(await loadRecovery(path, saved), { ...conflict, diskChanged: false });
  assert.equal(await loadRecovery(path, text), null);
  assert.equal(await writeRecovery(path, "pane", null, conflict), true);
  assert.equal(await loadRecovery(path, "changed on disk"), null);
  assert.equal(files.size, 1);
});

test("a foreign manifest is never read or overwritten", async () => {
  const path = "/repo/foreign";
  const raw = JSON.stringify({ version: 2, path: "/repo/another", generation: randomUUID(), chunks: 1 });
  files.set(manifest(path), raw);
  assert.equal(await loadRecovery(path, "base"), null);
  assert.equal(await writeRecovery(path, "pane", record("base", "draft")), false);
  assert.equal(files.get(manifest(path)), raw);
});

test("a delayed clear cannot remove a newer draft from a split view", async () => {
  const path = "/repo/split";
  await writeRecovery(path, "first", record("base", "first draft"));
  const first = latestRecovery(path);
  const entered = (() => { let resolve; const promise = new Promise((res) => { resolve = res; }); return { promise, resolve }; })();
  const gate = (() => { let resolve; const promise = new Promise((res) => { resolve = res; }); return { promise, resolve }; })();
  host.beforeWrite = async (_target, text) => {
    if (JSON.parse(text).chunks === 0) {
      entered.resolve();
      await gate.promise;
    }
  };
  const clear = writeRecovery(path, "first", null, first);
  await entered.promise;
  const draft = writeRecovery(path, "second", record("first draft", "newer typing"));
  const loaded = loadRecovery(path, "first draft");
  gate.resolve();
  assert.equal(await clear, true);
  assert.equal(await draft, true);
  assert.equal(await writeRecovery(path, "first", null, first), false);
  assert.equal((await loaded).text, "newer typing");
  assert.equal((await loaded).diskChanged, false);
});

test("a failed write leaves the published draft readable and reports once", async () => {
  const path = "/repo/failure";
  await writeRecovery(path, "pane", record("base", "first draft"));
  host.beforeWrite = async (target) => {
    if (target === manifest(path)) {
      throw new Error("Cannot publish manifest");
    }
  };
  assert.equal(await writeRecovery(path, "pane", record("base", "second")), false);
  assert.equal(await writeRecovery(path, "pane", record("base", "third")), false);
  assert.equal(notices.length, 1);
  assert.equal((await loadRecovery(path, "base")).text, "first draft");
  assert.equal(files.size, 2);
});
