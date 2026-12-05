// Dev Container target: terminal argv, file read, write and list through `docker exec`. A fake
// `docker` on PATH runs the program in the given folder, as `docker exec -w <cwd> <container> ...` would.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { CONTAINER_PREFIX, containerName, containerRun, containerShellArgv, containerTarget, dockerExecArgs, listRunningContainers, readContainerFile } from "../shared/container-target-core.js";
import { createNodeHost } from "../web/server/host-node.js";

const STUBS = { herdr: new URL("./fixtures/herdr-stub.mjs", import.meta.url).href, "gpui-kit": new URL("./fixtures/gpui-kit-stub.mjs", import.meta.url).href };
registerHooks({
  resolve: (specifier, context, nextResolve) => (Object.hasOwn(STUBS, specifier) ? { url: STUBS[specifier], shortCircuit: true } : nextResolve(specifier, context)),
});
const { createHerdrHost } = await import("../shared/host-herdr.js");

const dir = mkdtempSync(path.join(tmpdir(), "herdr-container-"));
const bin = path.join(dir, "bin");
mkdirSync(bin);
const log = path.join(dir, "docker.log");
writeFileSync(path.join(bin, "docker"), `#!/usr/bin/env node
const { appendFileSync } = require("node:fs");
const { spawnSync } = require("node:child_process");
const argv = process.argv.slice(2);
appendFileSync(${JSON.stringify(log)}, JSON.stringify(argv) + "\\n");
if (argv[0] === "ps") {
  process.stdout.write("box\\nother\\n");
  process.exit(0);
}
let rest = argv.slice(1);
let cwd;
if (rest[0] === "-w") {
  cwd = rest[1];
  rest = rest.slice(2);
}
const [container, command, ...args] = rest;
if (argv[0] !== "exec" || container !== "box") {
  process.stderr.write("Error response from daemon: No such container: " + container + "\\n");
  process.exit(1);
}
const result = spawnSync(command, args, { cwd, stdio: ["ignore", "inherit", "inherit"] });
process.exit(result.status ?? 1);
`);
chmodSync(path.join(bin, "docker"), 0o755);
process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;

const root = path.join(dir, "root");
mkdirSync(path.join(root, "src"), { recursive: true });
writeFileSync(path.join(root, "a.txt"), "one\n");
const local = async (command, args) => {
  const result = spawnSync(command, args, { encoding: "utf8" });
  return { code: result.status ?? 1, stdout: result.stdout, stderr: result.stderr };
};
const dockerCalls = () => readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line));

test("container target names: prefix, validation and the shell argv", () => {
  assert.equal(containerTarget("box"), "docker:box");
  assert.equal(CONTAINER_PREFIX, "docker:");
  assert.equal(containerName("docker:my-box_1.x"), "my-box_1.x");
  assert.equal(containerName("some-machine"), null);
  assert.equal(containerName(null), null);
  assert.throws(() => containerName("docker:--privileged"), /invalid container name/);
  assert.throws(() => containerName("docker:a b"), /invalid container name/);
  assert.deepEqual(dockerExecArgs("box", "ls", ["-a"], { cwd: "/w" }), ["exec", "-w", "/w", "box", "ls", "-a"]);
  assert.deepEqual(dockerExecArgs("box", "ls", []), ["exec", "box", "ls"]);
  const argv = containerShellArgv("box", "/work");
  assert.deepEqual(argv.slice(0, 6), ["docker", "exec", "-it", "-w", "/work", "box"]);
  assert.equal(argv[6], "sh");
  assert.match(argv[8], /exec bash -l.*exec sh/);
});

test("listRunningContainers and readContainerFile use the docker program", async () => {
  assert.deepEqual(await listRunningContainers(local), ["box", "other"]);
  assert.equal(await readContainerFile(containerRun(local, "box"), path.join(root, "a.txt")), "one\n");
  assert.equal(await readContainerFile(containerRun(local, "box"), path.join(root, "none.txt")), null);
  await assert.rejects(readContainerFile(containerRun(local, "gone"), path.join(root, "a.txt")), /No such container/);
});

for (const [name, make] of [
  ["web host", () => createNodeHost({ settingsPath: path.join(dir, "settings.json"), hc: "/nonexistent-hc" })],
  ["desktop host", () => createHerdrHost()],
]) {
  test(`${name}: exec, list, read and write in a container go through docker exec`, async () => {
    const host = make();
    writeFileSync(path.join(root, "a.txt"), "one\n");
    const on = containerTarget("box");
    const file = path.join(root, "a.txt");

    assert.deepEqual(await host.fs.list(root, { on }), [{ name: "src", dir: true }, { name: "a.txt", dir: false }]);
    assert.equal(await host.fs.read(file, { on }), "one\n");
    assert.equal(await host.fs.read(path.join(root, "missing.txt"), { on }), null);
    assert.equal((await host.exec("pwd", [], { on, cwd: root })).stdout.trim(), realpathSync(root));
    assert.ok(dockerCalls().some((call) => call.join(" ").includes(`-w ${root} box pwd`)));

    await host.fs.write(file, "two ☃\n", "one\n", { on });
    assert.equal(readFileSync(file, "utf8"), "two ☃\n");
    await assert.rejects(host.fs.write(file, "three\n", "one\n", { on }), /changed on disk since it was read/);
    assert.equal(readFileSync(file, "utf8"), "two ☃\n");
    assert.deepEqual(readdirSync(root).toSorted(), ["a.txt", "src"]);

    await assert.rejects(host.fs.read(file, { on: containerTarget("gone") }), /No such container/);
  });
}
