import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

test("web service plists enable remote token-free access with hc on PATH", async () => {
  const folder = await mkdtemp(path.join(os.tmpdir(), "herdr-web-plist-"));
  try {
    await exec("tools/web-service.sh", ["plist", folder]);
    const server = await readFile(path.join(folder, "com.barnuri.herdr-vscode-web.plist"), "utf8");
    const updater = await readFile(path.join(folder, "com.barnuri.herdr-vscode-web.update.plist"), "utf8");
    for (const argument of ["--host", "0.0.0.0", "--allow-remote", "--no-token"]) {
      assert.match(server, new RegExp(`<string>${argument}</string>`, "u"));
    }
    assert.doesNotMatch(server, /--token-file/u);
    assert.match(server, new RegExp(`${os.homedir()}/\\.local/bin:/opt/homebrew/bin`, "u"));
    assert.match(updater, new RegExp(`${os.homedir()}/\\.local/bin:/opt/homebrew/bin`, "u"));
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
