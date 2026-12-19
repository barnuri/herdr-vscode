#!/usr/bin/env node
// Start and stop a loopback-only copy of the checkout, not the launchd service.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

let out, fixture, state, log;
const stop = (id) => path.join(out, `web-stop-${id}`);

async function waitFor(check) {
  for (let n = 0; n < 40; n += 1) {
    if (await check()) return;
    await delay(250);
  }
  throw new Error(`sandbox did not respond in 10 s; read ${log}`);
}

async function serve(id) {
  if (!/^[a-f0-9]{12}$/u.test(id ?? "") || process.env.HC !== path.join(fixture, "bin/hc") || path.dirname(process.env.HOME ?? "") !== fixture) {
    throw new Error("use web-sandbox.mjs start to start the sandbox");
  }
  const { startServer } = await import("../../../web/server/server.js");
  const server = await startServer({ port: 0, host: "127.0.0.1", settingsPath: path.join(fixture, "web-settings.json"), proxyPorts: [] });
  try {
    server.host.shared.set("herdr-vscode.home", process.env.HOME);
    fs.writeFileSync(state, JSON.stringify({ origin: server.origin, browser: `herdr-qa-${id}`, id, auth: server.token }), { flag: "wx", mode: 0o600 });
  } catch (error) {
    await server.close();
    throw error;
  }
  const ended = Date.now() + 4 * 60 * 60 * 1000;
  while (!fs.existsSync(stop(id)) && Date.now() < ended) await delay(250);
  await server.close();
  fs.renameSync(state, `${state}.${id}.closed`);
}

// Writes the sandbox config, so Projects lists the fixture and Pending Repos audits it.
// projects.json goes under the sandbox HOME. The server reads fixture/web-settings.json (settingsPath).
// QA_NO_AUDIT=1 leaves pending.auditScript unset, so Pending Repos has no audit (its empty state).
export function pendingSettings(fixtureDir, env = process.env) {
  if (env.QA_PARITY_PENDING_DEFAULT === "1") {
    return { pending: {} };
  }
  const pending = { root: fixtureDir };
  if (env.QA_NO_AUDIT !== "1") pending.auditScript = path.join(fixtureDir, "audit.py");
  return { pending };
}

// The web host reads the Projects view from settings.json section "projects" (host.settings.get("projects", ...)).
export function webSettings(fixtureDir, env = process.env) {
  const roots = ["one", "two"].map((name) => ({ name, path: path.join(fixtureDir, name) }));
  return { ...pendingSettings(fixtureDir, env), projects: { globs: [], excludes: [], projects: roots, autoOpen: false } };
}

export function prepareParityPendingDefault(fixtureDir, home, env = process.env) {
  if (env.QA_PARITY_PENDING_DEFAULT !== "1") return null;
  const target = path.join(home, "sandbox");
  fs.cpSync(path.join(fixtureDir, "sandbox"), target, { recursive: true });
  return target;
}

export function sandboxEnvironment(env = process.env) {
  return {
    QA_PARITY: env.QA_PARITY === "1" ? "1" : "0",
    QA_PARITY_PENDING_DEFAULT: env.QA_PARITY_PENDING_DEFAULT === "1" ? "1" : "0",
  };
}

function writeSandboxConfig(home) {
  const audit = path.join(fixture, "audit.py");
  prepareParityPendingDefault(fixture, home);
  if ((process.env.QA_PARITY_PENDING_DEFAULT === "1" || process.env.QA_NO_AUDIT !== "1") && !fs.existsSync(audit)) throw new Error("run fixture-create.sh first: no fixture audit script");
  const projects = path.join(home, ".config/herdr/plugins/config/barnuri.project-manager/projects.json");
  const settings = path.join(fixture, "web-settings.json");
  const roots = ["one", "two"].map((name) => ({ name, path: path.join(fixture, name) }));
  fs.mkdirSync(path.dirname(projects), { recursive: true, mode: 0o700 });
  const config = { globs: [], excludes: [], projects: roots, autoOpen: false };
  fs.writeFileSync(projects, `${JSON.stringify(config, null, 2)}\n`, { flag: "wx", mode: 0o600 });
  // Stand-in for Herdr Core: the Running and Terminal views list and drive terminals through `hc`.
  fs.mkdirSync(path.join(fixture, "bin"), { recursive: true, mode: 0o700 });
  const wrapper = path.join(fixture, "bin/hc");
  const fake = fileURLToPath(new URL("./fake-hc.mjs", import.meta.url));
  fs.writeFileSync(wrapper, `#!/bin/sh\nexec "${process.execPath}" "${fake}" "$@"\n`, { mode: 0o700 });
  fs.writeFileSync(settings, `${JSON.stringify(webSettings(fixture), null, 2)}\n`, { mode: 0o600 });
}


async function main(mode, token) {
  if (mode === "serve") return serve(token);
  if (mode === "stop") {
    if (!fs.existsSync(state)) return console.log("OK sandbox stopped");
    const { id: active } = JSON.parse(fs.readFileSync(state));
    if (!/^[a-f0-9]{12}$/u.test(active)) throw new Error("invalid sandbox token");
    fs.writeFileSync(stop(active), "stop\n", { flag: "a" });
    await waitFor(() => !fs.existsSync(state));
    return console.log("OK sandbox stopped");
  }
  if (mode !== "start") throw new Error("usage: web-sandbox.mjs start|stop");
  if (fs.lstatSync(fixture).isSymbolicLink() || !fs.existsSync(path.join(fixture, ".herdr-qa-fixture"))) throw new Error("run fixture-create.sh first");
  if (!fs.existsSync(state)) {
    const id = randomBytes(6).toString("hex");
    const home = fs.mkdtempSync(path.join(fixture, "web-home-"));
    writeSandboxConfig(home);
    const fd = fs.openSync(log, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW, 0o600);
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "serve", id], {
      cwd: home, detached: true, stdio: ["ignore", fd, fd],
      env: { HOME: home, XDG_CONFIG_HOME: home, XDG_STATE_HOME: home, QA_OUT: out, PATH: "/usr/bin:/bin", HC: path.join(fixture, "bin/hc"), QA_HC_STATE: path.join(fixture, "hc-state.json"), QA_HC_CWD: path.join(fixture, "one"), ...sandboxEnvironment() },
    });
    fs.closeSync(fd);
    child.unref();
    try {
      await waitFor(() => fs.existsSync(state));
    } catch (error) {
      fs.writeFileSync(stop(id), "stop\n", { flag: "a" });
      throw error;
    }
  }
  const { origin, auth } = JSON.parse(fs.readFileSync(state));
  if (!/^http:\/\/127\.0\.0\.1:[0-9]+$/u.test(origin) || origin.endsWith(":3333") || !/^[\w-]{32}$/u.test(auth ?? "")) throw new Error("invalid sandbox state");
  const response = await fetch(origin, { headers: { Authorization: `Bearer ${auth}` }, redirect: "error", signal: AbortSignal.timeout(3000) });
  if (!response.ok) throw new Error(`${origin} returned ${response.status}`);
  console.log(`OK sandbox ${origin} http=200`);
}

const isMain = process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  try {
    if (!process.env.QA_OUT) throw new Error("export QA_OUT first");
    out = fs.realpathSync(process.env.QA_OUT);
    const { surface } = JSON.parse(fs.readFileSync(path.join(out, "session.json")));
    if (surface !== "web") throw new Error("expected a web QA session");
    fixture = path.join(out, "fixture");
    state = path.join(out, "web.json");
    log = path.join(out, "web.log");
    await main(...process.argv.slice(2));
  } catch (error) {
    console.log(`FAIL ${error.message}`);
    process.exitCode = 1;
  }
}

