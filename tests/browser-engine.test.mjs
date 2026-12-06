// Browser engine and profile tests. Everything runs against fakes and temporary homes: no real
// Chromium starts, and neither browser-data nor the user's profile is touched.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync, lstatSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, test } from "node:test";
import { BrowserError, createBrowserEngine } from "../web/server/browser-engine.js";
import {
  BrowserProfileError,
  acquireProfileLock,
  assertSafeLaunchOptions,
  browserChildEnv,
  prepareProfileDir,
  profilePath,
  resolveExecutable,
  withRestrictiveUmask,
} from "../web/server/browser-profile.js";

const flush = () => new Promise((resolve) => setImmediate(resolve));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const temps = [];

function tempHome() {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), "herdr-browser-test-")));
  temps.push(home);
  return home;
}

function fakeExecutable(home) {
  const file = path.join(home, "fake-chrome");
  writeFileSync(file, "#!/bin/sh\n", { mode: 0o755 });
  return file;
}

// ---- fakes ----------------------------------------------------------------------------------

class FakeCdp extends EventEmitter {
  constructor(page) {
    super();
    this.page = page;
    this.sent = [];
    this.detached = false;
  }
  async send(method, params) {
    this.sent.push({ method, params });
    if (method === "Page.getNavigationHistory") {
      return { currentIndex: this.page.index, entries: this.page.entries.map((entry) => ({ ...entry })) };
    }
    if (method === "Page.navigateToHistoryEntry") {
      const at = this.page.entries.findIndex((entry) => entry.id === params.entryId);
      this.page.index = at;
      this.page.emit("framenavigated", this.page.frame);
      this.page.emit("load");
    }
    return {};
  }
  async detach() {
    this.detached = true;
  }
  count(method) {
    return this.sent.filter((entry) => entry.method === method).length;
  }
}

let pageIds = 0;
class FakePage extends EventEmitter {
  constructor() {
    super();
    pageIds += 1;
    this.entries = [{ id: pageIds * 100, url: "about:blank" }];
    this.index = 0;
    this.nextEntry = pageIds * 100 + 1;
    this.frame = { url: () => this.entries[this.index].url };
    this.closed = false;
    this.viewport = null;
    this.keys = [];
    this.inserted = [];
    this.evaluations = [];
    this.pageTitle = "";
    this.keyboard = {
      down: async (name) => {
        if (name === "Bogus") {
          throw new Error("Unknown key: Bogus");
        }
        this.keys.push(["down", name]);
      },
      up: async (name) => {
        this.keys.push(["up", name]);
      },
      insertText: async (value) => {
        this.inserted.push(value);
      },
    };
  }
  mainFrame() {
    return this.frame;
  }
  url() {
    return this.entries[this.index].url;
  }
  isClosed() {
    return this.closed;
  }
  async title() {
    return this.pageTitle;
  }
  async setViewportSize(size) {
    this.viewport = size;
  }
  async bringToFront() {}
  async goto(url) {
    this.entries = this.entries.slice(0, this.index + 1);
    this.entries.push({ id: this.nextEntry++, url });
    this.index += 1;
    this.pageTitle = `title of ${url}`;
    this.emit("framenavigated", this.frame);
    this.emit("load");
  }
  async reload() {
    this.emit("framenavigated", this.frame);
  }
  async evaluate(fn, arg) {
    this.evaluations.push({ fn, arg });
    if (arg.mode === "clear") {
      return { count: 0, active: 0 };
    }
    return { count: 3, active: (((arg.index % 3) + 3) % 3) + 1 };
  }
  async close() {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.emit("close");
  }
}

class FakeContext extends EventEmitter {
  constructor() {
    super();
    this.initial = [new FakePage()];
    this.created = [...this.initial];
    this.cdps = [];
    this.closeCalls = 0;
    this.dead = false;
  }
  pages() {
    return this.created.filter((page) => !page.closed);
  }
  async newPage() {
    if (this.dead) {
      throw new Error("Target closed");
    }
    const page = new FakePage();
    this.created.push(page);
    this.emit("page", page);
    return page;
  }
  async newCDPSession(page) {
    const cdp = new FakeCdp(page);
    page.cdp = cdp;
    this.cdps.push(cdp);
    return cdp;
  }
  async close() {
    this.closeCalls += 1;
    for (const page of this.created) {
      await page.close();
    }
    this.dead = true;
    this.emit("close");
  }
  crash() {
    this.dead = true;
    this.emit("close");
  }
}

function setup({ failLaunches = 0, launchDelay = 0, ...engineOptions } = {}) {
  const home = tempHome();
  const executable = fakeExecutable(home);
  const launches = [];
  let remainingFailures = failLaunches;
  const chromium = {
    async launchPersistentContext(dir, options) {
      launches.push({ dir, options });
      if (launchDelay) {
        await sleep(launchDelay);
      }
      if (remainingFailures > 0) {
        remainingFailures -= 1;
        throw new Error("browserType.launchPersistentContext: Failed to launch");
      }
      const context = new FakeContext();
      launches.at(-1).context = context;
      return context;
    },
  };
  let counter = 0;
  const engine = createBrowserEngine({
    home,
    env: { HERDR_BROWSER_EXECUTABLE: executable, PATH: "/usr/bin", SECRET_TOKEN: "do-not-leak" },
    loadPlaywright: async () => ({ chromium, revision: "1228" }),
    newId: () => `tab${++counter}`,
    strayGraceMs: 10,
    closeTimeoutMs: 200,
    // A double by default: a real proxy listens on a socket and keeps node --test alive when a test does not close its engine.
    createEgressProxy: fakeEgress().create,
    ...engineOptions,
  });
  return { engine, home, launches, chromium };
}

/** An egress proxy double that records its policy options and closes. */
function fakeEgress({ failListen = false, port = 41234 } = {}) {
  const made = [];
  return {
    made,
    create(policyOptions) {
      const proxy = { policyOptions, closed: 0, listens: 0, async listen() {
        proxy.listens += 1;
        if (failListen) {
          throw new Error("EADDRINUSE");
        }
        return { address: "127.0.0.1", port };
      }, async close() {
        proxy.closed += 1;
      } };
      made.push(proxy);
      return proxy;
    },
  };
}

function session(engine, ownerId = "owner-1") {
  const events = [];
  const handle = engine.openSession(ownerId, (event) => events.push(event));
  return { handle, events };
}

const ofType = (events, type) => events.filter((event) => event.type === type);

afterEach(() => {
  temps.length = 0;
});

// ---- profile --------------------------------------------------------------------------------

test("profile: creates a private 0700 directory chain and accepts it again", () => {
  const home = tempHome();
  const dir = prepareProfileDir({ home });
  assert.equal(dir, profilePath(home));
  assert.equal(lstatSync(dir).mode & 0o777, 0o700);
  assert.equal(prepareProfileDir({ home }), dir);
});

test("profile: refuses a wrong mode and never repairs it", () => {
  const home = tempHome();
  const dir = prepareProfileDir({ home });
  chmodSync(dir, 0o755);
  assert.throws(() => prepareProfileDir({ home }), (error) => error instanceof BrowserProfileError && error.code === "wrong-mode");
  assert.equal(lstatSync(dir).mode & 0o777, 0o755);
});

test("profile: refuses a symlinked profile directory", () => {
  const home = tempHome();
  const real = path.join(home, "elsewhere");
  mkdirSync(real, { mode: 0o700 });
  mkdirSync(path.join(home, ".config", "herdr-vscode"), { recursive: true, mode: 0o700 });
  symlinkSync(real, profilePath(home));
  assert.throws(() => prepareProfileDir({ home }), (error) => error.code === "symlink");
});

test("profile: refuses a symlink anywhere in the config parent chain", () => {
  const home = tempHome();
  const real = path.join(home, "elsewhere");
  mkdirSync(real, { mode: 0o700 });
  symlinkSync(real, path.join(home, ".config"));
  assert.throws(() => prepareProfileDir({ home }), (error) => error.code === "symlink");
  assert.equal(existsSync(path.join(real, "herdr-vscode")), false);
});

test("profile: refuses a group-writable parent and a file in place of the directory", () => {
  const home = tempHome();
  mkdirSync(path.join(home, ".config"), { mode: 0o777 });
  chmodSync(path.join(home, ".config"), 0o777);
  assert.throws(() => prepareProfileDir({ home }), (error) => error.code === "wrong-mode");
  const other = tempHome();
  mkdirSync(path.join(other, ".config", "herdr-vscode"), { recursive: true, mode: 0o700 });
  writeFileSync(profilePath(other), "x");
  assert.throws(() => prepareProfileDir({ home: other }), (error) => error.code === "not-directory");
});

test("profile: refuses a directory owned by someone else", () => {
  const home = tempHome();
  prepareProfileDir({ home });
  const otherUid = (process.getuid?.() ?? 0) + 1;
  assert.throws(() => prepareProfileDir({ home, uid: otherUid }), (error) => error.code === "wrong-owner");
});

test("profile: a live lock owner makes the profile busy and nothing is killed", () => {
  const dir = prepareProfileDir({ home: tempHome() });
  const first = acquireProfileLock(dir, { pid: 4242 });
  assert.throws(() => acquireProfileLock(dir, { pid: 4243, alive: () => true }), (error) => error.code === "profile-busy");
  first.release();
  const again = acquireProfileLock(dir, { pid: 4244 });
  again.release();
});

test("profile: a stale lock from a dead pid is replaced", () => {
  const dir = prepareProfileDir({ home: tempHome() });
  const lockFile = path.join(dir, "herdr-engine.lock");
  writeFileSync(lockFile, JSON.stringify({ pid: 999999 }), { mode: 0o600 });
  const lock = acquireProfileLock(dir, { pid: 5000, alive: () => false });
  lock.release();
  assert.equal(existsSync(lockFile), false);
});

test("profile: a symlink in the lock slot is replaced, never followed", () => {
  const home = tempHome();
  const dir = prepareProfileDir({ home });
  const target = path.join(home, "victim");
  writeFileSync(target, "keep");
  const lockFile = path.join(dir, "herdr-engine.lock");
  symlinkSync(target, lockFile);
  const lock = acquireProfileLock(dir, { alive: () => false });
  assert.equal(readFileSync(target, "utf8"), "keep");
  assert.equal(lstatSync(lockFile).isSymbolicLink(), false);
  lock.release();
});

test("executable: an explicit value wins, and an invalid explicit value is an error", () => {
  const home = tempHome();
  const good = fakeExecutable(home);
  assert.deepEqual(resolveExecutable({ home, env: { HERDR_BROWSER_EXECUTABLE: good }, revision: "1228" }), { path: good, source: "env" });
  for (const value of ["relative/chrome", path.join(home, "missing"), home]) {
    assert.throws(() => resolveExecutable({ home, env: { HERDR_BROWSER_EXECUTABLE: value }, revision: "1228", isExecutable: (file) => file === good }), (error) => error.code === "bad-executable");
  }
});

test("executable: then Playwright Chromium, then system paths, otherwise a clear error", () => {
  const home = "/home/service";
  const playwright = "/home/service/Library/Caches/ms-playwright/chromium-1228/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing";
  const system = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  const base = { home, env: {}, platform: "darwin", arch: "arm64", revision: "1228" };
  assert.deepEqual(resolveExecutable({ ...base, isExecutable: (file) => file === playwright || file === system }), { path: playwright, source: "playwright" });
  assert.deepEqual(resolveExecutable({ ...base, isExecutable: (file) => file === system }), { path: system, source: "system" });
  assert.throws(() => resolveExecutable({ ...base, isExecutable: () => false }), (error) => error.code === "no-browser");
});

test("executable: resolution uses the service home, not a shell, and never downloads", () => {
  const probed = [];
  assert.throws(() => resolveExecutable({ home: "/svc", env: { HOME: "/other" }, platform: "darwin", arch: "arm64", revision: "9", isExecutable: (file) => (probed.push(file), false) }));
  assert.ok(probed.some((file) => file.startsWith("/svc/Library/Caches/ms-playwright/chromium-9/")));
  assert.ok(!probed.some((file) => file.startsWith("/other")));
});

test("launch options: the egress proxy is required, loopback only, with loopback not bypassed", () => {
  const ok = { chromiumSandbox: true, args: ["--disable-smooth-scrolling"], proxy: { server: "http://127.0.0.1:41234", bypass: "<-loopback>" } };
  assertSafeLaunchOptions(ok, { requireProxy: true });
  assert.throws(() => assertSafeLaunchOptions({ chromiumSandbox: true }, { requireProxy: true }), (error) => error.code === "unsafe-launch");
  for (const proxy of [
    { server: "http://127.0.0.1:41234" },
    { server: "http://127.0.0.1:41234", bypass: "localhost" },
    { server: "http://127.0.0.1:41234", bypass: "<loopback>" },
    { server: "http://proxy.example:3128", bypass: "<-loopback>" },
    { server: "socks5://127.0.0.1:1080", bypass: "<-loopback>" },
  ]) {
    assert.throws(() => assertSafeLaunchOptions({ ...ok, proxy }, { requireProxy: true }), (error) => error.code === "unsafe-launch", JSON.stringify(proxy));
  }
  for (const arg of ["--proxy-server=http://x:1", "--proxy-bypass-list=<-loopback>", "--proxy-pac-url=http://x/pac", "--no-proxy-server", "--proxy-auto-detect", "--host-resolver-rules=MAP * x"]) {
    assert.throws(() => assertSafeLaunchOptions({ ...ok, args: [arg] }, { requireProxy: true }), (error) => error.code === "unsafe-launch", arg);
  }
});

test("launch options: sandbox and TLS checks must stay on", () => {
  const ok = { chromiumSandbox: true, args: ["--disable-smooth-scrolling"] };
  assertSafeLaunchOptions(ok);
  for (const bad of [
    { ...ok, chromiumSandbox: false },
    { ...ok, args: ["--no-sandbox"] },
    { ...ok, args: ["--ignore-certificate-errors"] },
    { ...ok, args: ["--auth-server-whitelist=*"] },
    { ...ok, args: ["--remote-debugging-port=9222"] },
    { ...ok, ignoreHTTPSErrors: true },
    { ...ok, acceptDownloads: true },
  ]) {
    assert.throws(() => assertSafeLaunchOptions(bad), (error) => error.code === "unsafe-launch");
  }
});

test("child environment is an allowlist: no service secrets reach the browser", () => {
  const env = browserChildEnv({ PATH: "/usr/bin", HOME: "/h", SECRET_TOKEN: "x", HERDR_WEB_TOKEN: "y" });
  assert.deepEqual(env, { PATH: "/usr/bin", HOME: "/h" });
});

test("umask is restrictive during the callback and restored after", async () => {
  const masks = [];
  const result = await withRestrictiveUmask(async () => "done", (mask) => (masks.push(mask), 0o022));
  assert.equal(result, "done");
  assert.deepEqual(masks, [0o077, 0o022]);
  await assert.rejects(withRestrictiveUmask(async () => { throw new Error("x"); }, (mask) => (masks.push(mask), 0o022)));
  assert.equal(masks.at(-1), 0o022);
});

// ---- launch ---------------------------------------------------------------------------------

test("launch: single-flight. Parallel opens start one browser", async () => {
  const { engine, launches } = setup({ launchDelay: 20 });
  const { handle } = session(engine);
  const opened = await Promise.all([handle.open(), handle.open(), handle.open()]);
  assert.equal(launches.length, 1);
  assert.equal(new Set(opened.map((tab) => tab.tabId)).size, 3);
  assert.equal(engine.stats().launches, 1);
  await engine.shutdown();
});

test("launch: lazy. Nothing starts until the first tab", async () => {
  const { engine, launches } = setup();
  assert.equal(launches.length, 0);
  assert.equal(engine.stats().running, false);
  session(engine);
  assert.equal(launches.length, 0);
  await engine.shutdown();
});

test("launch: sandbox on, no weakening flags, private env, profile and umask", async () => {
  const { engine, launches, home } = setup();
  const { handle } = session(engine);
  await handle.open();
  const { dir, options } = launches[0];
  assert.equal(dir, profilePath(home));
  assert.equal(options.chromiumSandbox, true);
  assert.equal(options.acceptDownloads, false);
  assert.equal(options.ignoreHTTPSErrors, undefined);
  assert.ok(options.args.includes("--disable-smooth-scrolling"));
  assert.equal(options.env.SECRET_TOKEN, undefined);
  assert.equal(options.handleSIGINT, false);
  await engine.shutdown();
});

test("launch: a failed launch is not cached and the next call retries", async () => {
  const { engine, launches } = setup({ failLaunches: 1 });
  const { handle } = session(engine);
  await assert.rejects(handle.open(), (error) => error instanceof BrowserError && error.code === "unavailable");
  assert.equal(engine.stats().running, false);
  const tab = await handle.open();
  assert.equal(launches.length, 2);
  assert.equal(tab.tabId, "tab1");
  await engine.shutdown();
});

test("launch: a refused profile surfaces as unavailable without starting Chromium", async () => {
  const { engine, launches, home } = setup();
  const dir = prepareProfileDir({ home });
  chmodSync(dir, 0o755);
  const { handle } = session(engine);
  await assert.rejects(handle.open(), (error) => error.code === "unavailable" && /refused/.test(error.message));
  assert.equal(launches.length, 0);
});

test("launch: a profile held by another live process fails visibly and releases nothing of theirs", async () => {
  const { engine, launches, home } = setup({ profile: { acquireProfileLock: (dir) => acquireProfileLock(dir, { alive: () => true }) } });
  const dir = prepareProfileDir({ home });
  writeFileSync(path.join(dir, "herdr-engine.lock"), JSON.stringify({ pid: 31337 }), { mode: 0o600 });
  const { handle } = session(engine);
  await assert.rejects(handle.open(), (error) => error.code === "unavailable" && /in use by another process/.test(error.message));
  assert.equal(launches.length, 0);
  assert.ok(existsSync(path.join(dir, "herdr-engine.lock")));
});

test("launch: Chromium's own profile-in-use error is reported as busy", async () => {
  const { engine, chromium } = setup();
  chromium.launchPersistentContext = async () => {
    throw new Error("Failed to create a ProcessSingleton for your profile directory");
  };
  const { handle } = session(engine);
  await assert.rejects(handle.open(), (error) => /in use by another process/.test(error.message));
});

test("launch: an invalid explicit executable is an error, not a silent fallback", async () => {
  const { engine, launches } = setup({ env: { HERDR_BROWSER_EXECUTABLE: "relative/chrome" } });
  const { handle } = session(engine);
  await assert.rejects(handle.open(), (error) => error.code === "unavailable" && /no usable Chromium/.test(error.message));
  assert.equal(launches.length, 0);
});

// ---- crash and retry ------------------------------------------------------------------------

test("crash: live tabs drop, the owner is told, and the next open relaunches", async () => {
  const { engine, launches } = setup();
  const { handle, events } = session(engine);
  const first = await handle.open();
  await handle.open();
  launches[0].context.crash();
  await flush();
  assert.deepEqual(ofType(events, "tab.closed").map((event) => event.reason), ["browser-closed", "browser-closed"]);
  assert.ok(ofType(events, "status").some((event) => event.code === "unavailable"));
  assert.equal(engine.stats().running, false);
  await assert.rejects(handle.state(first.tabId), (error) => error.code === "not-found");
  const next = await handle.open();
  assert.equal(launches.length, 2);
  assert.notEqual(next.tabId, first.tabId);
  await engine.shutdown();
});

test("crash: the profile lock is released so the relaunch can take it", async () => {
  const { engine, launches, home } = setup();
  const { handle } = session(engine);
  await handle.open();
  const lockFile = path.join(profilePath(home), "herdr-engine.lock");
  assert.ok(existsSync(lockFile));
  launches[0].context.crash();
  await flush();
  assert.equal(existsSync(lockFile), false);
  await handle.open();
  assert.ok(existsSync(lockFile));
  await engine.shutdown();
});

test("crash: a page that crashes alone closes only that tab", async () => {
  const { engine, launches } = setup();
  const { handle, events } = session(engine);
  const a = await handle.open();
  const b = await handle.open();
  launches[0].context.created[0].emit("crash");
  await flush();
  assert.deepEqual(ofType(events, "tab.closed").map((event) => [event.tabId, event.reason]), [[a.tabId, "crashed"]]);
  assert.equal((await handle.state(b.tabId)).tabId, b.tabId);
  await engine.shutdown();
});

test("crash: newPage on a dead context drops it so the next call relaunches", async () => {
  const { engine, launches } = setup();
  const { handle } = session(engine);
  await handle.open();
  launches[0].context.dead = true;
  await assert.rejects(handle.open(), (error) => error.code === "unavailable");
  const tab = await handle.open();
  assert.equal(launches.length, 2);
  assert.ok(tab.tabId);
  await engine.shutdown();
});

// ---- tabs, ownership, history ---------------------------------------------------------------

test("tabs: ids are opaque, server-made, and owned by one session", async () => {
  const { engine } = setup();
  const one = session(engine, "owner-1");
  const two = session(engine, "owner-2");
  const tab = await one.handle.open();
  await assert.rejects(two.handle.state(tab.tabId), (error) => error.code === "not-found");
  await assert.rejects(two.handle.close(tab.tabId), (error) => error.code === "not-found");
  await assert.rejects(two.handle.goto(tab.tabId, "https://example.com/"), (error) => error.code === "not-found");
  await assert.rejects(one.handle.state("../etc"), (error) => error.code === "not-found");
  await assert.rejects(one.handle.state(42), (error) => error.code === "not-found");
  await engine.shutdown();
});

test("tabs: a duplicate or invalid session id is refused", async () => {
  const { engine } = setup();
  session(engine, "owner-1");
  assert.throws(() => engine.openSession("owner-1", () => {}), (error) => error.code === "bad-request");
  assert.throws(() => engine.openSession("bad id!", () => {}), (error) => error.code === "bad-request");
  assert.throws(() => engine.openSession("owner-3", null), (error) => error.code === "bad-request");
  await engine.shutdown();
});

test("tabs: the per-owner and global limits hold, including parallel opens", async () => {
  const { engine } = setup({ maxTabsPerOwner: 2, maxTabs: 3 });
  const one = session(engine, "owner-1");
  const results = await Promise.allSettled([one.handle.open(), one.handle.open(), one.handle.open()]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 2);
  assert.ok(results.some((result) => result.status === "rejected" && result.reason.code === "limit"));
  const two = session(engine, "owner-2");
  await two.handle.open();
  await assert.rejects(two.handle.open(), (error) => error.code === "limit");
  await engine.shutdown();
});

test("tabs: open takes a validated start URL and a validated viewport", async () => {
  const { engine, launches } = setup();
  const { handle } = session(engine);
  const tab = await handle.open({ url: "https://example.com/start", width: 800, height: 600 });
  assert.equal(tab.url, "https://example.com/start");
  assert.equal(launches[0].context.created[0].viewport.width, 800);
  for (const args of [{ width: 0, height: 10 }, { width: 1921, height: 10 }, { width: 10, height: 1081 }, { width: 1.5, height: 10 }, { width: "9", height: 10 }]) {
    await assert.rejects(handle.open(args), (error) => error.code === "bad-request");
  }
  await engine.shutdown();
});

test("history: the blank start entry is not a back target", async () => {
  const { engine } = setup();
  const { handle } = session(engine);
  const tab = await handle.open();
  const first = await handle.goto(tab.tabId, "https://example.com/a");
  assert.equal(first.canGoBack, false);
  assert.equal(first.canGoForward, false);
  const back = await handle.back(tab.tabId);
  assert.equal(back.url, "https://example.com/a");
  await engine.shutdown();
});

test("history: back and forward walk this tab's own entries only", async () => {
  const { engine } = setup();
  const { handle } = session(engine);
  const a = await handle.open({ url: "https://example.com/a" });
  const b = await handle.open({ url: "https://example.org/b" });
  await handle.goto(a.tabId, "https://example.com/a2");
  const afterBack = await handle.back(a.tabId);
  assert.equal(afterBack.url, "https://example.com/a");
  assert.equal(afterBack.canGoBack, false);
  assert.equal(afterBack.canGoForward, true);
  assert.equal((await handle.state(b.tabId)).url, "https://example.org/b");
  const afterForward = await handle.forward(a.tabId);
  assert.equal(afterForward.url, "https://example.com/a2");
  assert.equal(afterForward.canGoForward, false);
  assert.equal(afterForward.canGoBack, true);
  await engine.shutdown();
});

test("history: error pages are not history targets", async () => {
  const { engine, launches } = setup();
  const { handle } = session(engine);
  const tab = await handle.open({ url: "https://example.com/a" });
  const page = launches[0].context.created[0];
  page.entries.push({ id: 9001, url: "chrome-error://chromewebdata/" });
  page.index = 1;
  const state = await handle.state(tab.tabId);
  assert.equal(state.canGoForward, false);
  const back = await handle.back(tab.tabId);
  assert.equal(back.url, "https://example.com/a");
  await engine.shutdown();
});

test("navigation: only http(s) targets without credentials", async () => {
  const { engine } = setup();
  const { handle } = session(engine);
  const tab = await handle.open();
  for (const url of ["file:///etc/passwd", "javascript:alert(1)", "data:text/html,x", "chrome://settings", "about:blank", "ftp://example.com/", "blob:https://example.com/x", "view-source:https://example.com/"]) {
    await assert.rejects(handle.goto(tab.tabId, url), (error) => error.code === "blocked-url" || error.code === "bad-request", url);
  }
  await assert.rejects(handle.goto(tab.tabId, "https://user:pass@example.com/"), (error) => error.code === "blocked-url");
  await assert.rejects(handle.goto(tab.tabId, "https://exa mple.com/"), (error) => error.code === "bad-request");
  await assert.rejects(handle.goto(tab.tabId, 5), (error) => error.code === "bad-request");
  await assert.rejects(handle.open({ url: "file:///etc/passwd" }), (error) => error.code === "blocked-url");
  await engine.shutdown();
});

test("navigation: a redirect to a non-web page is sent back to the blank page", async () => {
  const { engine, launches } = setup();
  const { handle, events } = session(engine);
  const tab = await handle.open({ url: "https://example.com/a" });
  const page = launches[0].context.created[0];
  const gotoCalls = [];
  const realGoto = page.goto.bind(page);
  page.goto = async (url) => (gotoCalls.push(url), realGoto(url));
  page.entries.push({ id: 7001, url: "file:///etc/passwd" });
  page.index = page.entries.length - 1;
  page.emit("framenavigated", page.frame);
  await flush();
  assert.deepEqual(gotoCalls, ["about:blank"]);
  assert.ok(ofType(events, "status").some((event) => event.code === "blocked-url"));
  assert.notEqual((await handle.state(tab.tabId)).url, "file:///etc/passwd");
  await engine.shutdown();
});

test("state: title and loading flow to the owner as tab.state events, deduplicated", async () => {
  const { engine } = setup();
  const { handle, events } = session(engine);
  const tab = await handle.open();
  await handle.goto(tab.tabId, "https://example.com/a");
  await flush();
  const states = ofType(events, "tab.state").map((event) => event.state);
  assert.ok(states.some((state) => state.loading === true));
  const last = states.at(-1);
  assert.equal(last.title, "title of https://example.com/a");
  assert.equal(last.loading, false);
  for (let index = 1; index < states.length; index += 1) {
    assert.notDeepEqual(states[index], states[index - 1]);
  }
  await engine.shutdown();
});

test("state: a title is stripped of control characters and capped", async () => {
  const { engine, launches } = setup();
  const { handle } = session(engine);
  const tab = await handle.open();
  launches[0].context.created[0].pageTitle = `a\u0007b\n${"x".repeat(1000)}`;
  const state = await handle.goto(tab.tabId, "https://example.com/");
  assert.ok(!/\p{Cc}/u.test(state.title));
  assert.ok(state.title.length <= 300);
  await engine.shutdown();
});

test("popup: a page opened by a tab becomes a new tab of the same owner", async () => {
  const { engine, launches } = setup();
  const { handle, events } = session(engine);
  const opener = await handle.open({ url: "https://example.com/a" });
  const popup = new FakePage();
  popup.entries.push({ id: 5001, url: "https://example.com/popup" });
  popup.index = 1;
  launches[0].context.created.push(popup);
  launches[0].context.created[0].emit("popup", popup);
  await flush();
  await flush();
  const opened = ofType(events, "tab.opened");
  assert.equal(opened.length, 1);
  assert.equal(opened[0].openerTabId, opener.tabId);
  assert.equal(opened[0].state.url, "https://example.com/popup");
  assert.equal(handle.tabIds().length, 2);
  await engine.shutdown();
});

test("popup: beyond the tab limit it is closed and the owner is told", async () => {
  const { engine, launches } = setup({ maxTabsPerOwner: 1 });
  const { handle, events } = session(engine);
  await handle.open();
  const popup = new FakePage();
  launches[0].context.created.push(popup);
  launches[0].context.created[0].emit("popup", popup);
  await flush();
  await flush();
  assert.equal(popup.closed, true);
  assert.ok(ofType(events, "status").some((event) => event.code === "limit"));
  assert.equal(handle.tabIds().length, 1);
  await engine.shutdown();
});

test("popup: a page nobody claims is closed after the grace period", async () => {
  const { engine, launches } = setup();
  const { handle } = session(engine);
  await handle.open();
  const stray = await launches[0].context.newPage();
  await sleep(40);
  assert.equal(stray.closed, true);
  await engine.shutdown();
});

test("tabs: closing a tab closes its page and CDP session", async () => {
  const { engine, launches } = setup();
  const { handle, events } = session(engine);
  const tab = await handle.open();
  await handle.close(tab.tabId);
  const page = launches[0].context.created[0];
  assert.equal(page.closed, true);
  assert.equal(page.cdp.detached, true);
  assert.deepEqual(ofType(events, "tab.closed").map((event) => event.reason), ["closed"]);
  await assert.rejects(handle.state(tab.tabId), (error) => error.code === "not-found");
});

test("tabs: a page dialog is dismissed, a download is cancelled", async () => {
  const { engine, launches } = setup();
  const { handle } = session(engine);
  await handle.open();
  const page = launches[0].context.created[0];
  let dismissed = 0;
  let cancelled = 0;
  page.emit("dialog", { dismiss: async () => void (dismissed += 1) });
  page.emit("download", { cancel: async () => void (cancelled += 1) });
  await flush();
  assert.deepEqual([dismissed, cancelled], [1, 1]);
  await engine.shutdown();
});

// ---- input ----------------------------------------------------------------------------------

async function openOne(options) {
  const env = setup(options);
  const sess = session(env.engine);
  const tab = await sess.handle.open({ width: 800, height: 600 });
  const page = env.launches[0].context.created[0];
  return { ...env, ...sess, tab, page, id: tab.tabId };
}

test("input: pointer events are validated and sent as CDP mouse events", async () => {
  const { engine, handle, id, page } = await openOne();
  await handle.pointer(id, { type: "move", x: 10, y: 20 });
  await handle.pointer(id, { type: "down", x: 10, y: 20, button: "left", clickCount: 2 });
  await handle.pointer(id, { type: "up", x: 10, y: 20, button: "left" });
  const sent = page.cdp.sent.filter((entry) => entry.method === "Input.dispatchMouseEvent").map((entry) => entry.params.type);
  assert.deepEqual(sent, ["mouseMoved", "mousePressed", "mouseReleased"]);
  for (const bad of [
    { type: "move", x: -1, y: 0 },
    { type: "move", x: 801, y: 0 },
    { type: "move", x: 0, y: 601 },
    { type: "move", x: Number.NaN, y: 0 },
    { type: "move", x: "1", y: 0 },
    { type: "down", x: 1, y: 1, button: "back" },
    { type: "down", x: 1, y: 1, button: "__proto__" },
    { type: "down", x: 1, y: 1, clickCount: 4 },
    { type: "down", x: 1, y: 1, modifiers: 16 },
    { type: "drag", x: 1, y: 1 },
  ]) {
    await assert.rejects(handle.pointer(id, bad), (error) => error.code === "bad-request", JSON.stringify(bad));
  }
  await engine.shutdown();
});

test("input: an up with no matching down is dropped", async () => {
  const { engine, handle, id, page } = await openOne();
  await handle.pointer(id, { type: "up", x: 1, y: 1, button: "left" });
  assert.equal(page.cdp.count("Input.dispatchMouseEvent"), 0);
  await engine.shutdown();
});

test("input: wheel deltas are bounded", async () => {
  const { engine, handle, id, page } = await openOne();
  await handle.wheel(id, { x: 5, y: 5, dx: 0, dy: 120 });
  assert.equal(page.cdp.sent.at(-1).params.type, "mouseWheel");
  for (const bad of [{ x: 5, y: 5, dx: 0, dy: 10001 }, { x: 5, y: 5, dx: Number.POSITIVE_INFINITY, dy: 0 }, { x: 5, y: 5, dx: "1", dy: 0 }, { x: 900, y: 5, dx: 0, dy: 1 }]) {
    await assert.rejects(handle.wheel(id, bad), (error) => error.code === "bad-request", JSON.stringify(bad));
  }
  await engine.shutdown();
});

test("input: keys are validated, tracked, and released together", async () => {
  const { engine, handle, id, page } = await openOne();
  await handle.key(id, { type: "down", key: "Shift" });
  await handle.key(id, { type: "down", key: "a" });
  await handle.pointer(id, { type: "down", x: 1, y: 1, button: "left" });
  await handle.release(id);
  assert.deepEqual(page.keys, [["down", "Shift"], ["down", "a"], ["up", "a"], ["up", "Shift"]]);
  assert.equal(page.cdp.sent.at(-1).params.type, "mouseReleased");
  for (const bad of [{ type: "down", key: "" }, { type: "down", key: "x".repeat(33) }, { type: "down", key: "a\nb" }, { type: "down", key: 7 }, { type: "tap", key: "a" }, { type: "down", key: "Bogus" }]) {
    await assert.rejects(handle.key(id, bad), (error) => error.code === "bad-request", JSON.stringify(bad));
  }
  await engine.shutdown();
});

test("input: committed text is bounded and goes through insertText", async () => {
  const { engine, handle, id, page } = await openOne();
  await handle.text(id, { text: "héllo 世界" });
  assert.deepEqual(page.inserted, ["héllo 世界"]);
  for (const bad of [{ text: "" }, { text: "x".repeat(4097) }, { text: "a\u0000b" }, { text: 5 }, {}]) {
    await assert.rejects(handle.text(id, bad), (error) => error.code === "bad-request", JSON.stringify(bad));
  }
  assert.equal(page.inserted.length, 1);
  await engine.shutdown();
});

test("input: resize is validated and bumps the page viewport", async () => {
  const { engine, handle, id, page } = await openOne();
  assert.deepEqual(await handle.resize(id, 1000, 700), { width: 1000, height: 700 });
  assert.deepEqual(page.viewport, { width: 1000, height: 700 });
  for (const [width, height] of [[0, 1], [1921, 1], [1, 1081], [1.5, 1], ["1", 1], [Number.NaN, 1]]) {
    await assert.rejects(handle.resize(id, width, height), (error) => error.code === "bad-request");
  }
  await handle.pointer(id, { type: "move", x: 999, y: 699 });
  await engine.shutdown();
});

test("input: no operation runs arbitrary script, clipboard, upload or download", async () => {
  const { engine, handle } = await openOne();
  for (const name of Object.keys(handle)) {
    assert.ok(!/eval|script|clipboard|upload|download|execute|rpc/iu.test(name), name);
  }
  await engine.shutdown();
});

// ---- find -----------------------------------------------------------------------------------

test("find: runs one fixed function with data only, never code", async () => {
  const { engine, handle, id, page, events } = await openOne();
  const result = await handle.findStart(id, "needle'); alert(1); ('");
  assert.deepEqual(result, { count: 3, active: 1 });
  const [call] = page.evaluations;
  assert.equal(typeof call.fn, "function");
  assert.deepEqual(Object.keys(call.arg).sort(), ["index", "max", "mode", "term"]);
  assert.equal(call.arg.term, "needle'); alert(1); ('");
  assert.ok(!call.fn.toString().includes("alert"));
  assert.deepEqual(ofType(events, "find.result").at(-1), { type: "find.result", tabId: id, count: 3, active: 1 });
  assert.deepEqual(await handle.findNext(id), { count: 3, active: 2 });
  assert.deepEqual(await handle.findPrev(id), { count: 3, active: 1 });
  await engine.shutdown();
});

test("find: the term is bounded and free of control characters", async () => {
  const { engine, handle, id, page } = await openOne();
  for (const bad of ["", "x".repeat(257), "a\nb", "a\u0000", 5, null]) {
    await assert.rejects(handle.findStart(id, bad), (error) => error.code === "bad-request");
  }
  assert.equal(page.evaluations.length, 0);
  await assert.rejects(handle.findNext(id), (error) => error.code === "bad-request");
  await engine.shutdown();
});

test("find: Escape clears the highlights and reports zero", async () => {
  const { engine, handle, id, page, events } = await openOne();
  await handle.findStart(id, "abc");
  await handle.key(id, { type: "down", key: "Escape" });
  assert.equal(page.evaluations.at(-1).arg.mode, "clear");
  assert.deepEqual(ofType(events, "find.result").at(-1), { type: "find.result", tabId: id, count: 0, active: 0 });
  await assert.rejects(handle.findNext(id), (error) => error.code === "bad-request");
  await engine.shutdown();
});

test("find: a navigation resets it", async () => {
  const { engine, handle, id, events } = await openOne();
  await handle.findStart(id, "abc");
  await handle.goto(id, "https://example.com/next");
  assert.deepEqual(ofType(events, "find.result").at(-1), { type: "find.result", tabId: id, count: 0, active: 0 });
  await assert.rejects(handle.findNext(id), (error) => error.code === "bad-request");
  await engine.shutdown();
});

test("find: switching to another tab clears the previous tab's search", async () => {
  const { engine, handle, id, events } = await openOne();
  const other = await handle.open();
  await handle.findStart(id, "abc");
  await handle.select(other.tabId);
  assert.deepEqual(ofType(events, "find.result").at(-1), { type: "find.result", tabId: id, count: 0, active: 0 });
  await assert.rejects(handle.findNext(id), (error) => error.code === "bad-request");
  await engine.shutdown();
});

test("find: findClear on a tab with no search does nothing", async () => {
  const { engine, handle, id, page } = await openOne();
  await handle.findClear(id);
  assert.equal(page.evaluations.length, 0);
  await engine.shutdown();
});

// ---- tab switch and screencast ---------------------------------------------------------------

test("select: the other tabs stop streaming and release held input", async () => {
  const { engine, handle, id, page } = await openOne();
  await handle.startScreencast(id);
  await handle.key(id, { type: "down", key: "Shift" });
  const other = await handle.open();
  await handle.select(other.tabId);
  assert.equal(page.cdp.count("Page.stopScreencast"), 1);
  assert.deepEqual(page.keys.at(-1), ["up", "Shift"]);
  await engine.shutdown();
});

test("screencast: start and stop are idempotent and use CDP with the tab's viewport", async () => {
  const { engine, handle, id, page } = await openOne();
  await handle.startScreencast(id);
  await handle.startScreencast(id);
  assert.equal(page.cdp.count("Page.startScreencast"), 1);
  const params = page.cdp.sent.find((entry) => entry.method === "Page.startScreencast").params;
  assert.deepEqual([params.format, params.maxWidth, params.maxHeight], ["jpeg", 800, 600]);
  await handle.stopScreencast(id);
  await handle.stopScreencast(id);
  assert.equal(page.cdp.count("Page.stopScreencast"), 1);
  await engine.shutdown();
});

test("screencast: every frame is acked at once and delivered with the tab size", async () => {
  const { engine, handle, id, page, events } = await openOne();
  await handle.startScreencast(id);
  page.cdp.emit("Page.screencastFrame", { data: Buffer.from("jpegbytes").toString("base64"), sessionId: 7 });
  await flush();
  assert.deepEqual(page.cdp.sent.filter((entry) => entry.method === "Page.screencastFrameAck").map((entry) => entry.params.sessionId), [7]);
  const frame = ofType(events, "frame")[0];
  assert.equal(frame.tabId, id);
  assert.equal(frame.jpeg.toString(), "jpegbytes");
  assert.deepEqual([frame.width, frame.height], [800, 600]);
  await handle.stopScreencast(id);
  page.cdp.emit("Page.screencastFrame", { data: "AAAA", sessionId: 8 });
  await flush();
  assert.equal(ofType(events, "frame").length, 1);
  assert.equal(page.cdp.sent.filter((entry) => entry.method === "Page.screencastFrameAck").length, 2);
  await engine.shutdown();
});

test("screencast: an oversized frame is acked and dropped", async () => {
  const { engine, handle, id, page, events } = await openOne();
  await handle.startScreencast(id);
  page.cdp.emit("Page.screencastFrame", { data: Buffer.alloc(2 * 1024 * 1024 + 1).toString("base64"), sessionId: 1 });
  await flush();
  assert.equal(ofType(events, "frame").length, 0);
  assert.equal(page.cdp.count("Page.screencastFrameAck"), 1);
  await engine.shutdown();
});

test("screencast: a resize restarts the stream at the new size", async () => {
  const { engine, handle, id, page } = await openOne();
  await handle.startScreencast(id);
  await handle.resize(id, 640, 480);
  const starts = page.cdp.sent.filter((entry) => entry.method === "Page.startScreencast");
  assert.equal(starts.length, 2);
  assert.deepEqual([starts[1].params.maxWidth, starts[1].params.maxHeight], [640, 480]);
  await engine.shutdown();
});

// ---- session end and shutdown -----------------------------------------------------------------

test("dispose: closes only this session's tabs", async () => {
  const { engine } = setup();
  const one = session(engine, "owner-1");
  const two = session(engine, "owner-2");
  const a = await one.handle.open();
  const b = await two.handle.open();
  await one.handle.dispose();
  assert.equal(engine.stats().tabs, 1);
  assert.equal((await two.handle.state(b.tabId)).tabId, b.tabId);
  await assert.rejects(one.handle.state(a.tabId), (error) => error.code === "unavailable");
  await one.handle.dispose();
  await engine.shutdown();
});

test("dispose: an open that finishes after the session ended leaves no tab behind", async () => {
  const { engine } = setup({ launchDelay: 20 });
  const { handle } = session(engine);
  const pending = handle.open();
  await handle.dispose();
  await assert.rejects(pending, (error) => error.code === "unavailable");
  assert.equal(engine.stats().tabs, 0);
  await engine.shutdown();
});

test("shutdown: closes pages, CDP sessions and the context, then frees the profile", async () => {
  const { engine, launches, home } = setup();
  const { handle, events } = session(engine);
  await handle.open();
  await handle.open();
  await handle.startScreencast(handle.tabIds()[0]);
  const context = launches[0].context;
  await engine.shutdown();
  assert.equal(context.closeCalls, 1);
  assert.ok(context.created.every((page) => page.closed));
  assert.ok(context.cdps.every((cdp) => cdp.detached));
  assert.equal(context.cdps[0].count("Page.stopScreencast"), 1);
  assert.equal(engine.stats().running, false);
  assert.equal(engine.stats().tabs, 0);
  assert.equal(existsSync(path.join(profilePath(home), "herdr-engine.lock")), false);
  assert.deepEqual(ofType(events, "tab.closed").map((event) => event.reason), ["shutdown", "shutdown"]);
});

test("shutdown: waits for a launch in flight, is idempotent, and the engine can start again", async () => {
  const { engine, launches } = setup({ launchDelay: 30 });
  const { handle } = session(engine);
  const pending = handle.open().catch((error) => error);
  await sleep(5);
  await Promise.all([engine.shutdown(), engine.shutdown()]);
  assert.ok((await pending) instanceof Error);
  assert.equal(launches[0].context.closeCalls, 1);
  assert.equal(engine.stats().running, false);
  const again = session(engine, "owner-2");
  await again.handle.open();
  assert.equal(launches.length, 2);
  await engine.shutdown();
});

test("shutdown: a context that never closes does not hang it", async () => {
  const { engine, launches } = setup({ closeTimeoutMs: 30 });
  const { handle } = session(engine);
  await handle.open();
  launches[0].context.close = () => new Promise(() => {});
  const started = Date.now();
  await engine.shutdown();
  assert.ok(Date.now() - started < 1000);
  assert.equal(engine.stats().running, false);
});

test("shutdown: with nothing started it is a no-op", async () => {
  const { engine, launches } = setup();
  await engine.shutdown();
  assert.equal(launches.length, 0);
});

test("egress: Chromium launches through the loopback proxy, loopback is not bypassed, local is allowed", async () => {
  const egress = fakeEgress({ port: 45555 });
  const { engine, launches } = setup({ createEgressProxy: egress.create, workbenchPort: 3333 });
  await engine.ensureStarted();
  const options = launches[0].options;
  assert.deepEqual(options.proxy, { server: "http://127.0.0.1:45555", bypass: "<-loopback>" });
  assert.equal(options.args.some((arg) => arg.startsWith("--proxy")), false);
  assert.equal(options.args.some((arg) => arg.includes("loopback") && !arg.startsWith("--proxy")), false);
  assert.deepEqual(egress.made.map((proxy) => proxy.policyOptions), [{ allowLocal: true, deniedPorts: [3333] }]);
  assert.equal(egress.made[0].closed, 0);
  await engine.shutdown();
  assert.equal(egress.made[0].closed, 1);
});

test("egress: a proxy that cannot start fails closed, Chromium is not launched and the lock is free", async () => {
  const egress = fakeEgress({ failListen: true });
  const { engine, launches } = setup({ createEgressProxy: egress.create });
  await assert.rejects(engine.ensureStarted(), (error) => error instanceof BrowserError && error.code === "unavailable" && error.message === "the browser could not start");
  assert.equal(launches.length, 0);
  assert.equal(egress.made[0].closed, 1);
  const retry = fakeEgress();
  const second = setup({ createEgressProxy: retry.create });
  await second.engine.ensureStarted();
  assert.equal(second.launches.length, 1);
  await second.engine.shutdown();
});

test("egress: a failed Chromium launch closes its proxy, and a Chromium exit closes it too", async () => {
  const egress = fakeEgress();
  const { engine, launches } = setup({ failLaunches: 1, createEgressProxy: egress.create });
  await assert.rejects(engine.ensureStarted(), (error) => error.code === "unavailable");
  assert.equal(egress.made[0].closed, 1);
  const context = await engine.ensureStarted();
  assert.equal(egress.made.length, 2);
  assert.equal(egress.made[1].closed, 0);
  context.emit("close");
  await flush();
  assert.equal(egress.made[1].closed, 1);
  assert.equal(launches.length, 2);
  await engine.shutdown();
});
