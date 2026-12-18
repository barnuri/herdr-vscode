// The web Settings editor: the registry entry, and a reset (undefined over the socket) that removes the key.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { WebSocket as WsClient } from "ws";
import { connectWsHost } from "../web/client/host-ws.js";
import { filterSettings, groupBySection } from "../shared/settings-editor-core.js";
import { SETTINGS } from "../shared/settings-schema.js";
import { startServer } from "../web/server/server.js";

// The browser client code uses the global WebSocket; Node v20 has none, so stand in with the `ws` client.
globalThis.WebSocket = WsClient;

test("the web registry has a settings editor view", async () => {
  const source = await readFile(new URL("../web/client/views/index.js", import.meta.url), "utf8");
  assert.match(source, /\{ id: "settings", title: "Settings", icon: "settings", area: "editor", mount: hostMount\(settings\) \}/u);
});

test("the settings form lists every visible schema setting once, grouped by section", () => {
  const visible = SETTINGS.filter((spec) => !spec.hidden);
  const found = filterSettings("", {}, visible);
  assert.equal(groupBySection(found).reduce((total, group) => total + group.specs.length, 0), visible.length);
});

test("a settings change writes settings.json and a reset removes only that key", async () => {
  const work = mkdtempSync(path.join(tmpdir(), "herdr-vscode-settings-"));
  const file = path.join(work, "settings.json");
  const server = await startServer({ port: 0, settingsPath: file });
  const host = await connectWsHost(`ws://127.0.0.1:${server.port}/rpc?token=${encodeURIComponent(server.token)}`);
  try {
    await host.settings.set("scm", "view", "tree");
    await host.settings.set("scm", "diffLayout", "split");
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { scm: { view: "tree", diffLayout: "split" } });
    await host.settings.set("scm", "view", undefined);
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { scm: { diffLayout: "split" } });
    assert.equal(host.settings.get("scm", "view", "flat"), "flat");
  } finally {
    host.close();
    await server.close();
  }
});
