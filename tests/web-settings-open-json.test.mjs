// "Open settings.json" in the web Settings editor: the server shares the real path, host.openFile opens only that
// one file outside the repo root, and the settings.json file reads and writes through the file API.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { register } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { WebSocket as WsClient } from "ws";
import { connectWsHost } from "../web/client/host-ws.js";
import { startServer } from "../web/server/server.js";

// The browser client code uses the global WebSocket; Node v20 has none, so stand in with the `ws` client.
globalThis.WebSocket = WsClient;

// settings.js imports "/shared/..." URLs: a loader maps them to the repo.
const sharedDir = pathToFileURL(new URL("../shared/", import.meta.url).pathname).href;
const hooks = `
export async function resolve(specifier, context, next) {
  if (specifier.startsWith("/shared/")) return { url: ${JSON.stringify(sharedDir)} + specifier.slice(8), shortCircuit: true };
  return next(specifier, context);
}
`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);
const { SETTINGS_PATH_KEY, canOpenHostPath } = await import("../web/client/views/settings.js");

const ROOT = "/work/repo";
const SETTINGS = "/home/me/.config/herdr-vscode/settings.json";
const allowed = (file) => canOpenHostPath(file, { root: ROOT, settingsPath: SETTINGS });

test("host.openFile opens the settings.json path and paths inside the repo root", () => {
  assert.equal(allowed(SETTINGS), true);
  assert.equal(allowed(`${ROOT}/README.md`), true);
  assert.equal(allowed(`${ROOT}/web/client/shell.js`), true);
});

test("host.openFile still refuses every other absolute path", () => {
  for (const file of [
    "/etc/passwd",
    "/home/me/.ssh/id_rsa",
    "/home/me/.config/herdr-vscode/web.token",
    "/home/me/.config/herdr-vscode/settings.json.bak",
    "/home/me/.config/herdr-vscode",
    "/work/repo-other/file.txt",
    ROOT,
    `${ROOT}/../secret.txt`,
    "/home/me/.config/herdr-vscode/../herdr-vscode/web.token",
    "/home/me/.config/herdr-vscode/./settings.json",
    "settings.json",
    "~/.config/herdr-vscode/settings.json",
    "",
    null,
    undefined,
  ]) {
    assert.equal(allowed(file), false, `${file} must be refused`);
  }
});

test("without a known root or settings path nothing opens", () => {
  assert.equal(canOpenHostPath("/etc/passwd", {}), false);
  assert.equal(canOpenHostPath(SETTINGS, {}), false);
  assert.equal(canOpenHostPath(SETTINGS, { root: "", settingsPath: "" }), false);
});

test("the server shares its settings.json path and the file API reads and writes it", async () => {
  const work = mkdtempSync(path.join(tmpdir(), "herdr-vscode-open-json-"));
  const file = path.join(work, "settings.json");
  writeFileSync(file, '{ "scm": { "view": "tree" } }\n');
  const server = await startServer({ port: 0, settingsPath: file });
  const host = await connectWsHost(`ws://127.0.0.1:${server.port}/rpc?token=${encodeURIComponent(server.token)}`);
  try {
    assert.equal(host.shared.get(SETTINGS_PATH_KEY), file);
    assert.equal(canOpenHostPath(host.shared.get(SETTINGS_PATH_KEY), { root: host.app.cwd, settingsPath: host.shared.get(SETTINGS_PATH_KEY) }), true);
    const text = await host.fs.read(file);
    assert.equal(text, '{ "scm": { "view": "tree" } }\n');
    await host.fs.write(file, '{ "scm": { "view": "flat" } }\n', text);
    assert.equal(readFileSync(file, "utf8"), '{ "scm": { "view": "flat" } }\n');
    // The settings watcher sees the edit, so the Settings editor gets a settings push.
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("no settings push after the file write")), 3000);
      const stop = host.settings.on(() => {
        if (host.settings.get("scm", "view", "") === "flat") {
          clearTimeout(timer);
          stop();
          resolve(undefined);
        }
      });
    });
  } finally {
    host.close();
    await server.close();
  }
});

test("the shell wires the hook, and the Settings editor gets the shell context", async () => {
  const shell = await readFile(new URL("../web/client/shell.js", import.meta.url), "utf8");
  assert.match(shell, /openFile: \(path, line\) => openHostFile\(path, line\)/u);
  assert.match(shell, /canOpenHostPath\(path, \{ root: host\.app\?\.cwd, settingsPath: host\.shared\.get\(SETTINGS_PATH_KEY\) \}\)/u);
  const index = await readFile(new URL("../web/client/views/index.js", import.meta.url), "utf8");
  assert.match(index, /const hostMount = \(view\) => \(element, ctx\) => view\.mount\(element, ctx\.host, ctx\);/u);
  const settings = await readFile(new URL("../web/client/views/settings.js", import.meta.url), "utf8");
  assert.match(settings, /Open settings\.json/u);
  assert.match(settings, /context\.openFile\(\{ path: file, title: "settings\.json"/u);
});
