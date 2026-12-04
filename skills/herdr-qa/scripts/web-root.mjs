#!/usr/bin/env node
// web-root.mjs: point the web version's Explorer, Search and Quick Open at the QA fixture.
//   node web-root.mjs one        roots = [$QA_FIXTURE/one]
//   node web-root.mjs both       roots = [$QA_FIXTURE/one, $QA_FIXTURE/two]
//   node web-root.mjs clear      back to the server default
// It sets the in-memory shared key "herdr-vscode.workspace" on the web server over /rpc.
// Reload the page after it (web-do.sh reload). Prints one line, exit 1 on failure.
import os from "node:os";
import path from "node:path";

const url = (process.env.QA_WEB_URL || "http://127.0.0.1:3333").replace(/^http/u, "ws") + "/rpc";
const fixture = (process.env.QA_FIXTURE || path.join(process.env.TMPDIR || os.tmpdir(), "herdr-qa-fixture")).replace(/\/$/u, "");
const mode = process.argv[2] || "";
const roots = { one: ["one"], both: ["one", "two"] }[mode];
if (!roots && mode !== "clear") {
  console.log("FAIL usage: web-root.mjs one|both|clear");
  process.exit(1);
}
const value = roots ? { roots: roots.map((name) => ({ name, path: path.join(fixture, name), on: null })) } : null;

const socket = new WebSocket(url);
const timer = setTimeout(() => {
  console.log(`FAIL no answer from ${url} in 5 s (run web-up.sh)`);
  process.exit(1);
}, 5000);
socket.addEventListener("error", () => {
  console.log(`FAIL cannot connect to ${url} (run web-up.sh)`);
  process.exit(1);
});
socket.addEventListener("open", () => {
  socket.send(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "shared.set", params: ["herdr-vscode.workspace", value] }));
});
socket.addEventListener("message", (event) => {
  const message = JSON.parse(String(event.data));
  if (message.id !== 1) return;
  clearTimeout(timer);
  socket.close();
  if (message.error) {
    console.log(`FAIL shared.set: ${message.error.message}`);
    process.exit(1);
  }
  console.log(`OK web root ${mode}${roots ? " " + value.roots.map((r) => r.path).join(" ") : ""}`);
  process.exit(0);
});
