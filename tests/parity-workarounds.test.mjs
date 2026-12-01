import { test } from "node:test";
import assert from "node:assert/strict";
import { disabledExtensions, extensionBisectSteps, parseDockerContainers, sshForward, workspaceTrusted, wslSupport } from "../shared/parity-workarounds.js";
import { SETTINGS } from "../shared/settings-schema.js";

test("workspace trust matches only saved roots", () => {
  assert.equal(workspaceTrusted(["/work/repo"], "/work/repo/src/a.js"), true);
  assert.equal(workspaceTrusted(["/work/repo"], "/work/repo-other/a.js"), false);
});

test("extension bisect keeps stable candidates and writes disabled complements", () => {
  assert.deepEqual(disabledExtensions(["a", "b", "c"], ["a", "b"]), ["c"]);
  assert.deepEqual(extensionBisectSteps(["a", "b", "c", "a"]), [
    { candidate: ["a", "b"], disabled: ["c"] },
    { candidate: ["c"], disabled: ["a", "b"] },
  ]);
});

test("remote port forwarding accepts valid ports", () => {
  assert.deepEqual(sshForward(3000), { command: "ssh", args: ["-N", "-L", "3000:127.0.0.1:3000"] });
  assert.equal(sshForward(0), null);
  assert.equal(sshForward(70000), null);
});

test("optional workflows each have a live settings feature toggle", () => {
  const toggles = SETTINGS.filter((setting) => setting.section === "features").map((setting) => setting.key);
  for (const id of ["workspaceTrust", "settingsSync", "extensionBisect", "portForwarding"]) {
    assert.equal(toggles.includes(id), true, id);
  }
});

test("container and WSL capability parsing is platform aware", () => {
  assert.deepEqual(parseDockerContainers(" api-1\nweb-1\n"), { available: true, containers: ["api-1", "web-1"] });
  assert.equal(wslSupport("windows").supported, true);
  assert.equal(wslSupport("macos").supported, false);
});
