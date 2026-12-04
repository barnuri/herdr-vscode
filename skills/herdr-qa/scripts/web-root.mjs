#!/usr/bin/env node
// web-root.mjs: point the web version's Explorer, Search and Quick Open at the QA fixture.
//   node web-root.mjs one        roots = [$QA_FIXTURE/one]
//   node web-root.mjs both       roots = [$QA_FIXTURE/one, $QA_FIXTURE/two]
//   node web-root.mjs clear      back to the server default
// It sets the in-memory shared key "herdr-vscode.workspace" on the web server over /rpc.
// Reload the page after it (web-do.sh reload). Prints one line, exit 1 on failure.
import fs from "node:fs";
import path from "node:path";

function fail(message) {
  console.log(`FAIL ${message}`);
  process.exit(1);
}
const out = process.env.QA_OUT;
if (!out) fail("export QA_OUT first");
let origin, auth;
try {
  if (JSON.parse(fs.readFileSync(path.join(out, "session.json"))).surface !== "web") fail("expected a web QA session");
  ({ origin, auth } = JSON.parse(fs.readFileSync(path.join(out, "web.json"))));
} catch {
  fail("run web-sandbox.mjs start first");
}
if (!/^http:\/\/127\.0\.0\.1:[0-9]+$/u.test(origin) || origin.endsWith(":3333") || !/^[\w-]{32}$/u.test(auth ?? "")) fail("invalid sandbox state");
const url = origin.replace(/^http/u, "ws") + "/rpc";
const fixture = path.join(out, "fixture");
const mode = process.argv[2] || "";
const roots = mode === "one" ? ["one"] : mode === "both" ? ["one", "two"] : null;
if (!roots && mode !== "clear") {
  console.log("FAIL usage: web-root.mjs one|both|clear");
  process.exit(1);
}
if (roots && !fs.existsSync(path.join(fixture, ".herdr-qa-fixture"))) fail("run fixture-create.sh first");
const value = roots ? { roots: roots.map((name) => ({ name, path: path.join(fixture, name), on: null })) } : null;
const active = roots ? { root: path.join(fixture, "one"), on: null } : null;

const socket = new WebSocket(`${url}?token=${encodeURIComponent(auth)}`);
const timer = setTimeout(() => {
  console.log(`FAIL no answer from ${url} in 5 s (check the sandbox)`);
  process.exit(1);
}, 5000);
socket.addEventListener("error", () => {
  console.log(`FAIL cannot connect to ${url} (check the sandbox)`);
  process.exit(1);
});
socket.addEventListener("open", () => {
  socket.send(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "shared.set", params: ["herdr-vscode.workspace", value] }));
  socket.send(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "shared.set", params: ["herdr-vscode.active", active] }));
});
const received = new Set();
socket.addEventListener("message", (event) => {
  const message = JSON.parse(String(event.data));
  if (![1, 2].includes(message.id)) return;
  if (message.error) {
    console.log(`FAIL shared.set: ${message.error.message}`);
    process.exit(1);
  }
  received.add(message.id);
  if (received.size !== 2) return;
  clearTimeout(timer);
  socket.close();
  console.log(`OK web root ${mode}${roots ? " " + value.roots.map((r) => r.path).join(" ") : ""}`);
  process.exit(0);
});
