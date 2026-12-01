#!/usr/bin/env node
// LSP spike check: starts mods/herdr-vscode-files/lsp-bridge.mjs on a temp TS project, connects over TCP
// like the mod does, and prints latency (initialize, first diagnostics, definition) and the bridge CPU.
// Usage: node tools/lsp-spike.mjs
import net from "node:net";
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { encodeMessage, FrameDecoder, initializeRequest, didOpen, request, positionParams, notification } from "../shared/lsp-core.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = mkdtempSync(join(tmpdir(), "lsp-spike-"));
writeFileSync(join(root, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true, noEmit: true } }));
const text = "export function greet(name: string) { return name; }\nconst n: number = greet('x');\n";
writeFileSync(join(root, "a.ts"), text);
const portFile = join(root, "port.json");
const t0 = Date.now();
const bridge = spawn(process.execPath, [join(here, "../mods/herdr-vscode-files/lsp-bridge.mjs"), portFile, "typescript-language-server", "--stdio", "--", "npx", "-y", "-p", "typescript", "-p", "typescript-language-server", "typescript-language-server", "--stdio"], { cwd: root, stdio: ["ignore", "pipe", "inherit"] });
while (!existsSync(portFile)) {
  await new Promise((resolve) => setTimeout(resolve, 20));
}
const { port, pid } = JSON.parse(readFileSync(portFile, "utf8"));
const socket = net.connect(port, "127.0.0.1");
const decoder = new FrameDecoder();
/** @type {Map<number, (msg: any) => void>} */
const waiting = new Map();
let onDiagnostics = (/** @type {any} */ _msg) => {};
socket.on("data", (chunk) => {
  for (const msg of decoder.push(new Uint8Array(chunk))) {
    if (msg.id !== undefined && waiting.has(msg.id)) {
      waiting.get(msg.id)?.(msg);
    } else if (msg.method === "textDocument/publishDiagnostics") {
      onDiagnostics(msg);
    }
  }
});
let id = 1;
const call = (/** @type {string} */ method, /** @type {any} */ params) => new Promise((resolve) => {
  const msg = method === "initialize" ? initializeRequest(id, root) : request(id, method, params);
  waiting.set(id++, resolve);
  socket.write(encodeMessage(msg));
});
const path = join(root, "a.ts");
const init = /** @type {any} */ (await call("initialize", null));
if (init.error) {
  console.error(init.error.message);
  process.exit(1);
}
const tInit = Date.now();
const diagnostics = new Promise((resolve) => {
  onDiagnostics = (msg) => msg.params.diagnostics.length && resolve(msg);
});
socket.write(encodeMessage(notification("initialized", {})));
const tOpen = Date.now();
socket.write(encodeMessage(didOpen(path, "typescript", 1, text)));
const diag = /** @type {any} */ (await diagnostics);
const tDiag = Date.now();
const definition = /** @type {any} */ (await call("textDocument/definition", positionParams(path, { line: 1, character: 20 })));
const tDef = Date.now();
const cpu = execFileSync("ps", ["-o", "%cpu=,rss=", "-p", String(pid)]).toString().trim();
console.log(JSON.stringify({
  startAndInitializeMs: tInit - t0,
  firstDiagnosticsMs: tDiag - tOpen,
  diagnostic: diag.params.diagnostics[0]?.message,
  definitionMs: tDef - tDiag,
  definitionLine: definition.result?.[0]?.range?.start?.line,
  bridgeCpuAndRssKb: cpu,
}, null, 2));
socket.destroy();
bridge.kill();
process.exit(0);
