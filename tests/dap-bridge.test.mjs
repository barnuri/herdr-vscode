import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DapClient, breakpointPoints, debugToolbar, stackRows, toggleLineBreakpoint, variableRows } from "../shared/debug-core.js";

const BRIDGE = new URL("../mods/herdr-vscode-files/dap-bridge.mjs", import.meta.url).pathname;
const SCRIPT = [
  "function add(a, b) {",
  "  const sum = a + b;",
  "  return sum;",
  "}",
  "const obj = { name: 'x', list: [1, 2] };",
  "const total = add(2, 3);",
  "console.log('total', total);",
  "",
].join("\n");

test("breakpoints toggle by command and map to DAP points", () => {
  const one = toggleLineBreakpoint([], "/a.js", 4);
  assert.equal(one.length, 1);
  assert.deepEqual(toggleLineBreakpoint(one, "/a.js", 4), []);
  const list = [
    ...one,
    { path: "/a.js", line: 9, column: 1, kind: "conditional", condition: "x > 1", enabled: true },
    { path: "/a.js", line: 10, column: 1, kind: "logpoint", condition: "x is {x}", enabled: true },
    { path: "/a.js", line: 11, column: 1, kind: "line", enabled: false },
    { path: "/b.js", line: 1, column: 1, kind: "line", enabled: true },
  ];
  assert.deepEqual(breakpointPoints(list, "/a.js"), [{ line: 4 }, { line: 9, condition: "x > 1" }, { line: 10, logMessage: "x is {x}" }]);
});

const enabled = (/** @type {string} */ phase) => debugToolbar(phase).filter((button) => button.enabled).map((button) => button.id);

test("the toolbar enables only what the phase allows", () => {
  assert.deepEqual(enabled("inactive"), ["debug.start"]);
  assert.deepEqual(enabled("running"), ["debug.stop", "debug.pause", "debug.restart"]);
  assert.deepEqual(enabled("stopped"), ["debug.stop", "debug.continue", "debug.stepOver", "debug.stepInto", "debug.stepOut", "debug.restart"]);
  assert.deepEqual(enabled("terminated"), ["debug.start"]);
  assert.equal(stackRows([{ id: 1, name: "f", line: 3, source: { name: "a.js", path: "/a.js" } }])[0].label, "f  a.js:3");
  assert.equal(variableRows([{ name: "o", value: "Object", variablesReference: 5 }])[0].expandable, true);
});

test("DapClient debugs a Node script through the bridge: break, step, stack, variables, console", { timeout: 30000 }, async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "dap-")));
  const program = join(dir, "app.js");
  writeFileSync(program, SCRIPT);
  const bridge = spawn(process.execPath, [BRIDGE], { stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => bridge.kill());
  const port = await new Promise((resolve) => {
    bridge.stdout.on("data", (chunk) => {
      const match = /DAP_BRIDGE_PORT=(\d+)/.exec(String(chunk));
      if (match) {
        resolve(Number(match[1]));
      }
    });
  });
  const socket = net.connect(port, "127.0.0.1");
  t.after(() => socket.destroy());
  await new Promise((resolve) => socket.once("connect", resolve));
  const client = new DapClient((text) => socket.write(text));
  socket.on("data", (chunk) => client.feed(chunk));

  const breakpoints = toggleLineBreakpoint([], program, 2);
  await client.start({ program, cwd: dir }, breakpoints);
  const stopped = await client.waitForPhase("stopped");
  assert.equal(stopped.phase, "stopped");
  assert.equal(client.stopReason, "breakpoint");

  const stack = await client.stack();
  assert.equal(stack[0].line, 2);
  assert.equal(stack[0].path, program);
  assert.match(stack[0].label, /^add {2}app\.js:2$/);
  assert.ok(stack.length >= 2, "the caller is on the stack");

  const scopes = await client.scopes(stack[0].id);
  const local = scopes.find((scope) => scope.name === "Local");
  assert.deepEqual(local.variables.filter((item) => item.name === "a" || item.name === "b").map((item) => `${item.name}=${item.value}`), ["a=2", "b=3"]);
  assert.equal(await client.evaluate("a + b", stack[0].id), "5");
  await assert.rejects(client.evaluate("nope.nope", stack[0].id), /not defined/);

  await client.resume("next");
  assert.equal((await client.stack())[0].line, 3);
  assert.equal(client.stopReason, "step");
  const after = (await client.scopes(1)).find((scope) => scope.name === "Local");
  assert.equal(after.variables.find((item) => item.name === "sum").value, "5");

  await client.resume("stepOut");
  assert.ok([6, 7].includes((await client.stack())[0].line), "back in the caller");
  const module = (await client.scopes(1)).flatMap((scope) => scope.variables);
  const obj = module.find((item) => item.name === "obj");
  assert.equal(obj?.expandable, true);
  assert.deepEqual((await client.variables(obj.reference)).map((item) => item.name), ["name", "list"]);
  assert.equal(await client.evaluate("obj.list.length", 1), "2");

  const ended = client.waitForPhase("terminated");
  await client.request("continue", { threadId: client.threadId });
  await ended;
  assert.ok(client.console.some((line) => line.kind === "out" && line.text.includes("total 5")), JSON.stringify(client.console));
  assert.equal(client.console.find((line) => line.kind === "result")?.text, "5");
});
