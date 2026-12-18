import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { register } from "node:module";

const STUB_URL = new URL("./fixtures/herdr-stub.mjs", import.meta.url).href;
const STUBS = { herdr: STUB_URL, "gpui-kit": new URL("./fixtures/gpui-kit-stub.mjs", import.meta.url).href };
const hooks = `
const stubs = ${JSON.stringify(STUBS)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) {
    return { url: stubs[specifier], shortCircuit: true };
  }
  return next(specifier, context);
}
`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);
const { stub } = await import(STUB_URL);
const { createHerdrHost } = await import("../shared/prepared/host-herdr.js");

beforeEach(() => {
  stub.calls.length = 0;
  stub.shared.clear();
  stub.files.clear();
  stub.terminals = [];
  stub.spaces = [];
  stub.panes = [];
  stub.hcResult = { code: 0, stdout: "", stderr: "" };
});

const callsNamed = (name) => stub.calls.filter((call) => call.name === name).map((call) => call.args);

test("herdr host: exec passes command, args and options through", async () => {
  const host = createHerdrHost();
  const result = await host.exec("sh", ["-c", "printf hi; exit 3"], { cwd: os.tmpdir() });
  assert.deepEqual(result, { code: 3, stdout: "hi", stderr: "" });
  assert.deepEqual(callsNamed("exec")[0], ["sh", ["-c", "printf hi; exit 3"], { cwd: os.tmpdir() }]);
});

test("herdr host: fs.list runs the listing script on a real folder", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "host-list-"));
  fs.mkdirSync(path.join(dir, "src"));
  fs.mkdirSync(path.join(dir, ".git"));
  fs.writeFileSync(path.join(dir, "b 10.txt"), "");
  fs.writeFileSync(path.join(dir, "b 2.txt"), "");
  fs.writeFileSync(path.join(dir, ".env"), "");
  const host = createHerdrHost();
  assert.deepEqual(await host.fs.list(dir), [
    { name: ".git", dir: true },
    { name: "src", dir: true },
    { name: ".env", dir: false },
    { name: "b 2.txt", dir: false },
    { name: "b 10.txt", dir: false },
  ]);
  await assert.rejects(host.fs.list(path.join(dir, "missing")), /missing|exited with code 2/);
  fs.rmSync(dir, { recursive: true });
});

test("herdr host: fs.read, write and watch map to readTextFile, writeTextFile and watchFolder", async () => {
  const host = createHerdrHost();
  stub.files.set("/r/a.txt", "one");
  assert.equal(await host.fs.read("/r/a.txt", { on: "box" }), "one");
  assert.deepEqual(callsNamed("readTextFile")[0], ["/r/a.txt", { on: "box" }]);
  assert.equal(await host.fs.write("/r/a.txt", "two", "one"), undefined);
  await assert.rejects(host.fs.write("/r/a.txt", "three", "one"), /stale snapshot/);
  const watch = host.fs.watch("/r");
  assert.deepEqual(await watch, ["/r/changed"]);
  watch.cancel();
  assert.deepEqual(callsNamed("cancel"), [["/r"]]);
});

test("herdr host: shared.on fires on own set and on sync after an outside change", () => {
  const host = createHerdrHost();
  stub.shared.set("k", 1);
  const seen = [];
  host.shared.on("k", (value, previous) => seen.push([value, previous]));
  host.shared.set("k", 2);
  stub.shared.set("k", 3);
  host.sync();
  host.sync();
  assert.deepEqual(seen, [[2, 1], [3, 2]]);
  assert.equal(host.shared.get("k"), 3);
});

test("herdr host: terminals map to terminals(), hc and terminal commands", async () => {
  const host = createHerdrHost();
  stub.terminals = [{ address: "t1", name: "ci", cwd: "/r", state: "live", status: "idle", program: { agent: true } }];
  assert.deepEqual(host.terminals.list(), [{ address: "t1", name: "ci", cwd: "/r", status: "idle", live: true, agent: true }]);
  host.terminals.open({ argv: ["npm", "test"], folder: "/r" });
  host.terminals.kill("t1");
  assert.deepEqual(callsNamed("run"), [["terminal.open", { argv: ["npm", "test"], folder: "/r" }], ["terminal.kill", { terminal: "t1" }]]);
  await host.terminals.send("t1", "echo hi");
  stub.hcResult = { code: 0, stdout: "$ echo hi\nhi\n", stderr: "" };
  assert.equal(await host.terminals.read("t1", { lines: 50 }), "$ echo hi\nhi\n");
  assert.deepEqual(callsNamed("hc"), [[["send", "t1", "echo hi"]], [["read", "t1", "--lines", "50"]]]);
  stub.hcResult = { code: 1, stdout: "", stderr: "no terminal t9" };
  await assert.rejects(host.terminals.send("t9", "x"), /no terminal t9/);
});

test("herdr host: clipboard and openUrl need an app context, and can() says so", async () => {
  const bare = createHerdrHost();
  assert.equal(bare.can("clipboard"), false);
  assert.equal(bare.can("openUrl"), false);
  assert.equal(bare.can("exec"), true);
  assert.equal(bare.can(/** @type {any} */ ("teleport")), false);
  await assert.rejects(bare.clipboard.read(), /needs an app context/);
  await assert.rejects(bare.openUrl("https://example.com"), /needs an app context/);

  const opened = [];
  let clipboard = "start";
  const app = { open_url: (url) => opened.push(url), read_from_clipboard: () => clipboard, write_to_clipboard: (text) => (clipboard = text) };
  const host = createHerdrHost({ app: () => app });
  assert.equal(host.can("clipboard"), true);
  assert.equal(await host.clipboard.read(), "start");
  await host.clipboard.write("next");
  assert.equal(clipboard, "next");
  await host.openUrl("https://example.com");
  assert.deepEqual(opened, ["https://example.com"]);
});

test("herdr host: notify, pickFolder and settings", async () => {
  const host = createHerdrHost();
  assert.equal(host.notify({ title: "Saved", level: "success" }), "toast-1");
  stub.pickedFolder = "/picked";
  assert.equal(await host.pickFolder(), "/picked");
  stub.files.set("/home/test/.config/herdr-vscode/settings.json", '{"scm":{"view":"tree"}}');
  await host.settings.whenReady();
  assert.equal(host.settings.get("scm", "view", "flat"), "tree");
  await host.settings.set("scm", "diffLayout", "split");
  assert.equal(host.settings.get("scm", "diffLayout", "inline"), "split");
});

test("herdr host: openFile opens the path in the file editor and asks the Explorer to reveal it", async () => {
  stub.spaces = [{ id: "space-1", active: true, tabs: [{ id: "tab-1" }] }];
  stub.panes = [{ pane: "pane-1", tab: "tab-1", mod: "herdr-vscode-files" }];
  const value = { root: "/no/repo/here", rel: "a.txt" };
  stub.shared.set("herdr-vscode.files.panes", { "pane-1": { pane: "pane-1", value, preview: true } });
  const host = createHerdrHost();
  await host.openFile("/no/repo/here/a.txt", 3);
  assert.deepEqual(stub.shared.get("herdr-vscode.reveal")?.abs, "/no/repo/here/a.txt");
  assert.equal(stub.shared.get("herdr-vscode.files.panes")["pane-1"].request.line, 3);
});
