import { test } from "node:test";
import assert from "node:assert/strict";
import { CAPABILITIES, createSharedHub, parseListing, sortEntries, toTerminalInfo } from "../shared/host.js";
import { createFakeHost } from "./fake-host.mjs";

test("parseListing: reads d/f records, folders first in natural order", () => {
  const stdout = "f\0b10.txt\0d\0src\0f\0b2.txt\0d\0.git\0f\0A.md\0";
  assert.deepEqual(parseListing(stdout), [
    { name: ".git", dir: true },
    { name: "src", dir: true },
    { name: "A.md", dir: false },
    { name: "b2.txt", dir: false },
    { name: "b10.txt", dir: false },
  ]);
  assert.deepEqual(parseListing(""), []);
});

test("sortEntries: keeps the input untouched", () => {
  const entries = [{ name: "b", dir: false }, { name: "a", dir: true }];
  assert.deepEqual(sortEntries(entries).map((entry) => entry.name), ["a", "b"]);
  assert.equal(entries[0].name, "b");
});

test("toTerminalInfo: maps hc ls entries and herdr terminals()", () => {
  assert.deepEqual(toTerminalInfo({ address: "t1", agent: "zsh", cwd: "/r", state: "live", turn: 0 }), { address: "t1", name: null, cwd: "/r", status: null, live: true, agent: false });
  assert.deepEqual(toTerminalInfo({ address: "t2", agent: "opencode", status: "idle", state: "live", name: "ci" }), { address: "t2", name: "ci", cwd: null, status: "idle", live: true, agent: true });
  assert.deepEqual(toTerminalInfo({ address: "t3", state: "finished", program: { agent: false } }), { address: "t3", name: null, cwd: null, status: null, live: false, agent: false });
});

test("createSharedHub: sync calls only the listeners of keys that changed", () => {
  const store = new Map([["a", 1], ["b", 1]]);
  const hub = createSharedHub((key) => store.get(key));
  const seen = [];
  hub.on("a", (value, previous) => seen.push(["a", value, previous]));
  hub.on("b", (value) => seen.push(["b", value]));
  store.set("a", 2);
  hub.sync();
  hub.sync();
  assert.deepEqual(seen, [["a", 2, 1]]);
});

test("createSharedHub: an unsubscribed listener is not called", () => {
  const store = new Map([["a", 1]]);
  const hub = createSharedHub((key) => store.get(key));
  let calls = 0;
  const off = hub.on("a", () => calls++);
  off();
  store.set("a", 2);
  hub.sync();
  assert.equal(calls, 0);
});

test("fake host: fs.write checks the expected text and wakes a watcher", async () => {
  const host = createFakeHost({ files: { "/r/a.txt": "one" } });
  const watch = host.fs.watch("/r");
  await host.fs.write("/r/a.txt", "two", "one");
  assert.deepEqual(await watch, ["/r/a.txt"]);
  assert.equal(await host.fs.read("/r/a.txt"), "two");
  await assert.rejects(host.fs.write("/r/a.txt", "three", "one"), /changed since it was read/);
  await assert.rejects(host.fs.write("/r/a.txt", "three", null), /changed since it was read/);
  await host.fs.write("/r/new.txt", "x", null);
  assert.equal(await host.fs.read("/r/missing.txt"), null);
});

test("fake host: fs.watch cancel resolves with no paths", async () => {
  const host = createFakeHost();
  const watch = host.fs.watch("/r");
  watch.cancel();
  assert.deepEqual(await watch, []);
});

test("fake host: fs.list derives folders from file paths", async () => {
  const host = createFakeHost({ files: { "/r/src/a.js": "", "/r/b.md": "", "/r/src/deep/c.js": "" } });
  assert.deepEqual(await host.fs.list("/r"), [{ name: "src", dir: true }, { name: "b.md", dir: false }]);
  assert.deepEqual(await host.fs.list("/r/src/"), [{ name: "deep", dir: true }, { name: "a.js", dir: false }]);
  await assert.rejects(host.fs.list("/nope"), /no such folder/);
});

test("fake host: shared.on fires for own and outside changes", () => {
  const host = createFakeHost({ shared: { k: "a" } });
  const seen = [];
  host.shared.on("k", (value) => seen.push(value));
  host.shared.set("k", "b");
  host.setSharedFromOutside("k", "c");
  host.shared.set("other", 1);
  assert.deepEqual(seen, ["b", "c"]);
  assert.equal(host.shared.get("k"), "c");
});

test("fake host: exec records the call and merges the scripted result", async () => {
  const host = createFakeHost({ exec: (command, args) => (args[0] === "status" ? { stdout: " M a.txt\n" } : { code: 1, stderr: "bad" }) });
  assert.deepEqual(await host.exec("git", ["status"], { cwd: "/r" }), { code: 0, stdout: " M a.txt\n", stderr: "" });
  assert.deepEqual(await host.exec("git", ["push"]), { code: 1, stdout: "", stderr: "bad" });
  assert.deepEqual(host.calls[0], { type: "exec", args: ["git", ["status"], { cwd: "/r" }] });
});

test("fake host: settings, terminals, notify, clipboard and can", async () => {
  const host = createFakeHost({
    settings: { scm: { view: "tree" } },
    terminals: [{ address: "t1", name: null, cwd: "/r", status: "idle", live: true, agent: true }],
    screens: { t1: "$ ls\n" },
    capabilities: ["exec", "fs"],
  });
  await host.settings.whenReady();
  assert.equal(host.settings.get("scm", "view", "flat"), "tree");
  assert.equal(host.settings.get("scm", "diffLayout", "inline"), "inline");
  await host.settings.set("scm", "diffLayout", "split");
  assert.equal(host.settings.get("scm", "diffLayout", "inline"), "split");

  assert.equal(await host.terminals.read("t1"), "$ ls\n");
  await assert.rejects(host.terminals.read("t9"), /no such terminal/);
  await host.terminals.send("t1", "echo hi");
  host.terminals.kill("t1");
  assert.equal(host.terminals.list()[0].live, false);

  assert.equal(host.notify({ title: "Saved" }), "n1");
  assert.equal(host.notify({ title: "Again" }), "n2");
  await host.clipboard.write("copied");
  assert.equal(await host.clipboard.read(), "copied");
  assert.equal(host.can("exec"), true);
  assert.equal(host.can("pickFolder"), false);
  assert.equal(await host.pickFolder(), null);
  assert.deepEqual(host.calls.map((call) => call.type), ["terminals.send", "terminals.kill", "notify", "notify", "pickFolder"]);
});

test("fake host: can() defaults to every capability", () => {
  const host = createFakeHost();
  assert.ok(CAPABILITIES.every((capability) => host.can(capability)));
});
