// Isolated end-to-end acceptance for the web Browser (agent-spec/2026-12-04-herdr-qa/browser-plan.md, Acceptance).
//
//   node tests/browser-e2e.mjs [--headed] [--session NAME] [--shots DIR] [--keep]
//
// What runs, all on temporary resources this script owns:
//   - a test-owned web origin (browser-e2e-fixture.mjs) on an ephemeral 127.0.0.1 port
//   - the workbench server (web/server/server.js) on a free port in 3361-3390, token mode, with a temporary
//     settings.json and a temporary HOME, so the Chromium profile is <tmp>/.config/herdr-vscode/browser-profile
//   - a Playwright context at 390 px with touch (the phone), which drives the Browser view
// Nothing touches the live service on :3333, the live app, or ~/.config/herdr-vscode.
//
// There is no egress gate: access is the Origin/Host guard plus token mode (plan decision of the orchestrator),
// so no blocked-egress assertions run here. Exit code 0 = all assertions passed, 1 = a failure, 2 = the real
// browser gate cannot run (no Chromium), which is reported as blocked and never as passed.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { WebSocket } from "ws";
import { createBrowserEngine, loadPlaywright } from "../web/server/browser-engine.js";
import { resolveExecutable } from "../web/server/browser-profile.js";
import { mergeFavoritesViaApi, planFavoritesImport } from "../web/server/browser-favorites.js";
import { startServer } from "../web/server/server.js";
import { COOKIE_NAME, FIELD_Y, LINK_Y, PAD_Y, POPUP_Y, startFixture } from "./browser-e2e-fixture.mjs";

const PORT_FIRST = 3361;
const PORT_LAST = 3390;
const PHONE = Object.freeze({ width: 390, height: 844 });
const MIN_TARGET = 44;
const STEP_TIMEOUT_MS = 20_000;
const IMPORT_SOURCES = Object.freeze({
  config: "/Users/barnu/sandbox/private/web-terminal/config.json",
  standalone: "/Users/barnu/sandbox/private/web-terminal/browser-favorites.json",
});

const { values: args } = parseArgs({ options: { headed: { type: "boolean", default: false }, session: { type: "string", default: "browser-port-390" }, shots: { type: "string" }, keep: { type: "boolean", default: false } } });
const results = /** @type {Array<{ name: string, ok: boolean, error?: string }>} */ ([]);
const sleep = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms));
const say = (/** @type {string} */ line) => console.log(line);

/** @param {string} name @param {() => Promise<void>} fn */
async function step(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    say(`ok    ${name}`);
  } catch (error) {
    const message = String(/** @type {Error} */ (error)?.message ?? error).split("\n").slice(0, 4).join(" | ");
    results.push({ name, ok: false, error: message });
    say(`FAIL  ${name}: ${message}`);
  }
}

/** Poll until `fn` returns a truthy value. @template T @param {() => Promise<T> | T} fn @param {string} what @param {number} [timeout] */
async function until(fn, what, timeout = STEP_TIMEOUT_MS) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    try {
      last = await fn();
      if (last) {
        return last;
      }
    } catch (error) {
      last = error;
    }
    await sleep(100);
  }
  throw new Error(`timed out waiting for ${what}${last instanceof Error ? ` (${last.message})` : ""}`);
}

// ---- Chromium (the Browser engine's own) ------------------------------------------------------------

/** The Chromium the engine will launch, resolved from the real home (the temporary home has no Playwright cache). */
async function findEngineExecutable() {
  const { revision } = await loadPlaywright();
  return resolveExecutable({ home: homedir(), env: process.env, revision }).path;
}

// ---- Temporary workspace ----------------------------------------------------------------------------

const work = mkdtempSync(path.join(tmpdir(), `herdr-browser-e2e-${args.session}-`));
const settingsPath = path.join(work, ".config", "herdr-vscode", "settings.json");
const profileDir = path.join(work, ".config", "herdr-vscode", "browser-profile");
const shotsDir = args.shots ? path.resolve(args.shots) : null;
const serverLog = /** @type {string[]} */ ([]);
const token = `e2e-${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
let shotCount = 0;

// ---- Workbench server -------------------------------------------------------------------------------

/** @param {string} executable @param {number | null} wantPort */
async function startWorkbench(executable, wantPort) {
  const log = (/** @type {string} */ line) => serverLog.push(line);
  const engine = createBrowserEngine({
    home: work,
    env: { PATH: process.env.PATH, HOME: work, TMPDIR: process.env.TMPDIR, HERDR_BROWSER_EXECUTABLE: executable },
    log,
  });
  // Tailscale is not part of this test: an empty status leaves only the loopback origins admitted.
  const readTailscaleStatus = async () => ({ Self: { DNSName: "", TailscaleIPs: [] }, Peer: {} });
  const candidates = wantPort ? [wantPort] : Array.from({ length: PORT_LAST - PORT_FIRST + 1 }, (_, index) => PORT_FIRST + ((index + Math.floor(Math.random() * 30)) % 30));
  let lastError;
  for (const port of candidates) {
    try {
      const server = await startServer({ port, host: "127.0.0.1", token, settingsPath, proxyPorts: [], browser: { engine, readTailscaleStatus, log, recheckMs: 60_000 } });
      return { server, engine };
    } catch (error) {
      lastError = error;
      if (/** @type {any} */ (error)?.code !== "EADDRINUSE") {
        throw error;
      }
    }
  }
  throw new Error(`no free port in ${PORT_FIRST}-${PORT_LAST}: ${/** @type {Error} */ (lastError)?.message}`);
}

/** One request with full control of the headers (fetch forbids Origin). @param {{ port: number, method?: string, path?: string, headers?: Record<string, string>, body?: string }} input */
function rawRequest({ port, method = "POST", path: target = "/browser/favorites", headers = {}, body }) {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: "127.0.0.1", port, method, path: target, headers }, (response) => {
      /** @type {Buffer[]} */
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {
          json = null;
        }
        resolve({ status: response.statusCode ?? 0, json });
      });
    });
    req.on("error", reject);
    req.end(body);
  });
}

/** @param {number} port @param {Record<string, unknown>} body */
const favoritesApi = (port, body) =>
  /** @type {Promise<{ status: number, json: any }>} */ (
    rawRequest({ port, headers: { origin: `http://127.0.0.1:${port}`, authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) })
  );

/** @param {number} port @param {string | null} origin @returns {Promise<string>} "open", or the refusal text */
function tryBrowserSocket(port, origin) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/browser/ws`, { headers: { ...(origin ? { origin } : {}), authorization: `Bearer ${token}` } });
    const finish = (/** @type {string} */ text) => {
      ws.terminate();
      resolve(text);
    };
    ws.once("open", () => finish("open"));
    ws.once("unexpected-response", (_request, response) => finish(`http ${response.statusCode}`));
    ws.once("error", (error) => finish(`error ${error.message}`));
  });
}

// ---- Phone (Playwright) -----------------------------------------------------------------------------

/** @param {import("playwright-core").Browser} browser @param {string} url */
async function openPhone(browser, url) {
  const context = await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const problems = /** @type {string[]} */ ([]);
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  page.on("dialog", (dialog) => void dialog.accept());
  await page.goto(url);
  return { context, page, problems };
}

/** @param {import("playwright-core").Page} page @param {string} name */
async function shot(page, name) {
  if (!shotsDir) {
    return;
  }
  mkdirSync(shotsDir, { recursive: true });
  shotCount += 1;
  await page.screenshot({ path: path.join(shotsDir, `${args.session}-${String(shotCount).padStart(2, "0")}-${name}.png`) });
}

/** Viewport point of a point in the streamed page (the canvas letterbox is removed, as the view does). @param {import("playwright-core").Page} page */
const pagePoint = (page, /** @type {number} */ px, /** @type {number} */ py) =>
  page.evaluate(
    ([x, y]) => {
      const canvas = /** @type {HTMLCanvasElement} */ (document.querySelector(".browser-canvas"));
      const box = canvas.getBoundingClientRect();
      const scale = Math.min(box.width / canvas.width, box.height / canvas.height);
      return { x: box.left + (box.width - canvas.width * scale) / 2 + x * scale, y: box.top + (box.height - canvas.height * scale) / 2 + y * scale };
    },
    [px, py],
  );

/** @param {import("playwright-core").Page} page @param {number} px @param {number} py */
async function tapPage(page, px, py) {
  const point = await pagePoint(page, px, py);
  await page.touchscreen.tap(point.x, point.y);
}

const activeTitle = (/** @type {import("playwright-core").Page} */ page) => page.locator(".browser-tab.active .browser-tab-label").first().innerText().catch(() => "");
const tabTitles = (/** @type {import("playwright-core").Page} */ page) => page.locator(".browser-tab-label").allInnerTexts();

/** @param {import("playwright-core").Page} page @param {string} title */
const waitTitle = (page, title) => until(async () => (await activeTitle(page)) === title, `active tab "${title}"`);

/** @param {import("playwright-core").Page} page */
const waitFrame = (page) => until(() => page.evaluate(() => { const canvas = /** @type {HTMLCanvasElement} */ (document.querySelector(".browser-canvas")); return canvas.width > 100 && document.querySelector(".browser-empty")?.hasAttribute("hidden"); }), "a streamed frame");

/** @param {import("playwright-core").Page} page @param {string} url @param {string} title */
async function go(page, url, title) {
  await page.locator('input[aria-label="Web address"]').fill(url);
  await page.locator(".browser-address button[type=submit]").tap();
  await waitTitle(page, title);
  await waitFrame(page);
}

/** @param {import("playwright-core").Page} page @param {string} label */
const control = (page, label) => page.locator(`button[aria-label="${label}"]`);

/** @param {import("playwright-core").Page} page */
const overflow = (page) =>
  page.evaluate(() => ({
    document: document.documentElement.scrollWidth - window.innerWidth,
    view: (() => { const view = document.querySelector(".browser-view"); return view ? view.scrollWidth - view.clientWidth : 0; })(),
    inner: window.innerWidth,
  }));

/** The phone layout keeps a terminal panel under the view; collapse it so the streamed page has room. @param {import("playwright-core").Page} page */
async function hidePanel(page) {
  await until(() => page.locator("#panel-close").count(), "the panel control");
  if (await page.locator("#panel-close").isVisible()) {
    await page.locator("#panel-close").tap();
  }
  await until(() => page.evaluate(() => { const canvas = document.querySelector(".browser-canvas"); return canvas ? canvas.getBoundingClientRect().height > 400 : false; }), "a streamed page taller than 400 px");
  await until(() => page.locator(".browser-tab-label").count(), "the first tab label after the layout change");
  await sleep(1500);
  await until(async () => (await page.locator(".browser-tab-label").count()) === 1, "exactly one tab after the layout change");
}

// ---- Main -------------------------------------------------------------------------------------------

async function main() {
  say(`session ${args.session}, ${args.headed ? "headed" : "headless"}, work dir ${work}`);
  /** @type {string} */
  let executable;
  try {
    executable = await findEngineExecutable();
  } catch (error) {
    say(`BLOCKED: no Chromium for the Browser engine (${/** @type {Error} */ (error).message})`);
    return 2;
  }
  const fixture = await startFixture();
  mkdirSync(path.dirname(settingsPath), { recursive: true });
  writeFileSync(settingsPath, `${JSON.stringify({ panel: { visible: false }, browser: { favPages: [{ id: "fx-b", name: "Fixture B", url: `${fixture.origin}/b` }, { id: "fx-find", name: "Fixture Find", url: `${fixture.origin}/find` }] } }, null, 2)}\n`);
  let { server, engine } = await startWorkbench(executable, null);
  const port = server.port;
  const origin = `http://127.0.0.1:${port}`;
  const entry = `${origin}/?token=${encodeURIComponent(token)}#view=browser`;
  say(`workbench :${port}, fixture :${fixture.port}, Chromium ${path.basename(path.dirname(path.dirname(path.dirname(executable))))}`);

  const { chromium } = await loadPlaywright();
  const driver = await chromium.launch({ headless: !args.headed });
  /** @type {Awaited<ReturnType<typeof openPhone>> | null} */
  let phone = null;
  const needPhone = () => /** @type {NonNullable<typeof phone>} */ (phone);
  let exit = 0;
  try {
    await step("guard: Origin, Host and token on favorites and socket", async () => {
      const body = JSON.stringify({ op: "list" });
      const okHeaders = { origin, authorization: `Bearer ${token}`, "content-type": "application/json" };
      assert.equal(/** @type {any} */ (await rawRequest({ port, headers: okHeaders, body })).status, 200, "good origin and token");
      assert.equal(/** @type {any} */ (await rawRequest({ port, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body })).status, 403, "missing Origin refused");
      assert.ok([401, 403].includes(/** @type {any} */ (await rawRequest({ port, headers: { ...okHeaders, origin: fixture.origin }, body })).status), "cross-site Origin refused (the HTTP guard answers 401, the Browser admission 403)");
      assert.equal(/** @type {any} */ (await rawRequest({ port, headers: { ...okHeaders, authorization: "Bearer wrong" }, body })).status, 401, "wrong token refused");
      assert.equal(await tryBrowserSocket(port, origin), "open", "socket with the right Origin opens");
      assert.match(await tryBrowserSocket(port, fixture.origin), /^http (401|403)$/u, "socket with a foreign Origin is refused");
      assert.equal(await tryBrowserSocket(port, null), "http 403", "socket without Origin is refused");
      assert.equal(fixture.requests.length, 0, "the fixture saw no request from the guard checks");
      assert.equal(engine.stats().running, false, "refused and bare connections never started Chromium");
    });

    await step("seed favorites: import sources through the Browser API (counts only)", async () => {
      if (!existsSync(IMPORT_SOURCES.config) || !existsSync(IMPORT_SOURCES.standalone)) {
        say("      skipped: the two local import files are not present");
        return;
      }
      const plan = planFavoritesImport({ config: JSON.parse(readFileSync(IMPORT_SOURCES.config, "utf8")), standalone: JSON.parse(readFileSync(IMPORT_SOURCES.standalone, "utf8")) });
      assert.ok(plan.entries.length >= 3, `at least 3 importable entries (got ${plan.entries.length})`);
      const merged = await mergeFavoritesViaApi((body) => favoritesApi(port, body).then((reply) => ({ status: reply.status, body: reply.json })), plan.entries);
      assert.equal(merged.failed, 0, "no import failure");
      const list = (await favoritesApi(port, { op: "list" })).json;
      assert.equal(list.list.length, 2 + merged.added, "fixture favorites plus imported ones");
      say(`      read ${plan.counts.configRead}+${plan.counts.standaloneRead}, importable ${plan.entries.length}, skipped credentials ${plan.counts.skippedCredentials}, internal ${plan.counts.skippedInternal}, added ${merged.added}`);
    });

    phone = await openPhone(driver, entry);
    const { page } = needPhone();
    page.on("console", () => {});

    await step("390 px: view connects, no horizontal overflow, 44 px controls, 16 px inputs", async () => {
      await until(() => page.locator(".browser-view").count(), "the Browser view");
      await until(() => page.locator(".browser-tab.active").count(), "a first tab");
      await hidePanel(page);
      const sizes = await overflow(page);
      assert.equal(sizes.inner, PHONE.width, "viewport is 390 px");
      assert.ok(sizes.document <= 0, `document overflows by ${sizes.document} px`);
      assert.ok(sizes.view <= 0, `Browser view overflows by ${sizes.view} px`);
      const small = await page.evaluate((min) => [...document.querySelectorAll(".browser-toolbar button, .browser-toolbar input, .browser-tab-label, .browser-tab-close, .browser-tab-add")].map((node) => { const box = node.getBoundingClientRect(); return { label: node.getAttribute("aria-label") ?? node.className, width: Math.round(box.width), height: Math.round(box.height) }; }).filter((box) => box.width > 0 && (box.width < min || box.height < min)), MIN_TARGET);
      assert.deepEqual(small, [], `controls under ${MIN_TARGET} px`);
      const fonts = await page.evaluate(() => [".browser-address input", ".browser-find input"].map((selector) => { const node = document.querySelector(selector); return node ? Number.parseFloat(getComputedStyle(node).fontSize) : 16; }));
      assert.ok(fonts.every((size) => size >= 16), `input text ${fonts.join(",")} px (iOS zooms below 16)`);
      await shot(page, "connected");
    });

    await step("address bar, link taps and history (back, forward, reload)", async () => {
      await go(page, `${fixture.origin}/`, "Fixture A");
      assert.equal(await control(page, "Go back").isDisabled(), true, "no back at the first page");
      await tapPage(page, 100, LINK_Y);
      await waitTitle(page, "Fixture B");
      await tapPage(page, 100, 40);
      await waitTitle(page, "Fixture C");
      await control(page, "Go back").tap();
      await waitTitle(page, "Fixture B");
      await control(page, "Go back").tap();
      await waitTitle(page, "Fixture A");
      await until(async () => (await control(page, "Go back").isDisabled()) && !(await control(page, "Go forward").isDisabled()), "back off, forward on");
      await control(page, "Go forward").tap();
      await waitTitle(page, "Fixture B");
      const before = fixture.requests.filter((request) => request.path === "/b").length;
      await control(page, "Reload page").tap();
      await until(() => fixture.requests.filter((request) => request.path === "/b").length === before + 1, "one reload request");
      assert.equal(await page.locator('input[aria-label="Web address"]').inputValue(), `${fixture.origin}/b`);
      assert.equal(await page.locator("a[aria-label], .browser-notice:not([hidden])").count(), 0, "no notice");
    });

    await step("one tap sends one click (no duplicate from the made-up mouse events)", async () => {
      await go(page, `${fixture.origin}/`, "Fixture A");
      await sleep(500);
      await shot(page, "before-tap");
      const base = fixture.clicks();
      await tapPage(page, 150, PAD_Y);
      await until(() => fixture.clicks() === base + 1, "the click");
      await sleep(1200);
      assert.equal(fixture.clicks(), base + 1, "exactly one click after 1.2 s");
      await tapPage(page, 150, PAD_Y + 100);
      await sleep(1200);
      assert.equal(fixture.clicks(), base + 2, "a second tap adds exactly one click");
      await shot(page, "after-taps");
    });

    await step("keyboard sink: the sink still holds focus after a tap (compat mouse events must not blur it)", async () => {
      await tapPage(page, 150, PAD_Y);
      await sleep(600);
      const state = await page.evaluate(() => document.activeElement?.className || document.activeElement?.tagName);
      assert.equal(state, "browser-sink", `focus after the tap is on "${state}" (the made-up mousedown moves it off the sink)`);
    });

    await step("keyboard sink: a tap on the active sink blurs then refocuses it, without scrolling", async () => {
      await page.evaluate(() => {
        const sink = /** @type {HTMLElement} */ (document.querySelector(".browser-sink"));
        const seen = /** @type {string[]} */ ([]);
        // @ts-ignore test probe
        window.__sinkEvents = seen;
        sink.addEventListener("blur", () => seen.push("blur"));
        sink.addEventListener("focus", () => seen.push("focus"));
        sink.focus({ preventScroll: true });
        seen.length = 0;
      });
      const scrollBefore = await page.evaluate(() => [window.scrollX, window.scrollY, document.querySelector(".browser-stage")?.scrollTop ?? 0]);
      await tapPage(page, 150, PAD_Y + 40);
      await until(() => page.evaluate(() => /** @type {any} */ (window).__sinkEvents.length >= 2), "blur and focus events");
      const sequence = await page.evaluate(() => /** @type {any} */ (window).__sinkEvents);
      assert.deepEqual(sequence.slice(0, 2), ["blur", "focus"], `blur first, then focus, inside one tap (saw ${sequence.join(",")})`);
      assert.deepEqual(await page.evaluate(() => [window.scrollX, window.scrollY, document.querySelector(".browser-stage")?.scrollTop ?? 0]), scrollBefore, "refocus does not scroll");
    });

    await step("typing reaches the page once (committed text, no doubled characters)", async () => {
      // The tap puts the page caret in the field. The sink is focused directly here, so a focus loss caught by the
      // step above does not hide a typing fault.
      await tapPage(page, 150, FIELD_Y);
      await sleep(300);
      await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector(".browser-sink")).focus({ preventScroll: true }));
      await until(() => page.evaluate(() => document.activeElement?.classList.contains("browser-sink")), "sink focus");
      await page.keyboard.type("hello");
      await until(() => fixture.lastInput() === "hello", "page field value");
      await sleep(500);
      assert.equal(fixture.lastInput(), "hello");
    });

    await step("address and find forms keep focus while frames stream", async () => {
      const address = page.locator('input[aria-label="Web address"]');
      await address.tap();
      await page.keyboard.type("x");
      await sleep(800);
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Web address");
      await address.fill("");
      await page.evaluate(() => /** @type {HTMLElement} */ (document.activeElement)?.blur());
    });

    await step("tabs: new, select, popup-to-tab, close", async () => {
      const initial = await tabTitles(page);
      assert.equal(initial.length, 1, `one tab at the start (${initial.join(" | ")})`);
      await control(page, "New tab").tap();
      await until(async () => (await tabTitles(page)).length === 2, "second tab");
      await go(page, `${fixture.origin}/find`, "Fixture Find");
      await page.locator(".browser-tab-label", { hasText: "Fixture A" }).tap();
      await waitTitle(page, "Fixture A");
      await waitFrame(page);
      await tapPage(page, 100, POPUP_Y);
      await until(async () => (await tabTitles(page)).length === 3, "popup opened as a tab");
      await waitTitle(page, "Fixture Popup");
      await control(page, "Close Fixture Popup").tap();
      await until(async () => (await tabTitles(page)).length === 2, "popup tab closed");
      await control(page, "Close Fixture A").tap();
      await until(async () => (await tabTitles(page)).length === 1, "first tab closed");
      await waitTitle(page, "Fixture Find");
      assert.equal(engine.stats().tabs, 1, "the engine holds one tab");
    });

    await step("find: count, next, previous, no matches, Escape clears", async () => {
      await waitFrame(page);
      await control(page, "Find in page").tap();
      const input = page.locator('.browser-find input[type=search]');
      await input.fill("needle");
      await input.press("Enter");
      const count = page.locator(".browser-find-count");
      await until(async () => (await count.innerText()) === "1 of 3", "1 of 3");
      await control(page, "Next match").tap();
      await until(async () => (await count.innerText()) === "2 of 3", "2 of 3");
      await control(page, "Previous match").tap();
      await until(async () => (await count.innerText()) === "1 of 3", "back to 1 of 3");
      await shot(page, "find");
      await input.fill("zzzzz");
      await input.press("Enter");
      await until(async () => (await count.innerText()) === "No matches", "No matches");
      await input.press("Escape");
      await until(() => page.locator(".browser-find").isHidden(), "find bar closed");
    });

    /** @type {string} */
    let addedId = "";
    await step("favorites: list, open, add, edit, move, delete (UI), API agrees", async () => {
      await control(page, "Favorites").tap();
      const panel = page.locator(".browser-favorites");
      await until(() => panel.isVisible(), "favorites panel");
      await until(async () => (await panel.locator(".browser-favorite-name").allInnerTexts()).slice(0, 2).join("|") === "Fixture B|Fixture Find", "fixture favorites first");
      await panel.locator(".browser-favorite-open", { hasText: "Fixture B" }).first().tap();
      await waitTitle(page, "Fixture B");
      await until(() => panel.isHidden(), "panel closed after opening");

      await control(page, "Favorites").tap();
      const form = panel.locator(".browser-favorite-editor form");
      await form.locator('input[aria-label="Favorite name"]').fill("E2E added");
      await form.locator('input[aria-label="Favorite address"]').fill(`${fixture.origin}/c`);
      await form.locator("button[type=submit]").tap();
      await until(async () => (await panel.locator(".browser-favorite-name").allInnerTexts()).includes("E2E added"), "added favorite");
      const added = (await favoritesApi(port, { op: "list" })).json.list.find((/** @type {any} */ item) => item.name === "E2E added");
      assert.ok(added, "the API lists the added favorite");
      addedId = added.id;

      await control(page, "Edit E2E added").tap();
      const editForm = panel.locator(".browser-favorite-editor form");
      await editForm.locator('input[aria-label="Favorite name"]').fill("E2E renamed");
      await editForm.locator("button[type=submit]").tap();
      await until(async () => (await panel.locator(".browser-favorite-name").allInnerTexts()).includes("E2E renamed"), "renamed favorite");

      const orderBefore = (await favoritesApi(port, { op: "list" })).json.list.map((/** @type {any} */ item) => item.id);
      const index = orderBefore.indexOf(addedId);
      await control(page, "Move E2E renamed up").tap();
      await until(async () => (await favoritesApi(port, { op: "list" })).json.list.findIndex((/** @type {any} */ item) => item.id === addedId) === index - 1, "moved up by one");

      await control(page, "Delete E2E renamed").tap();
      await until(async () => !(await favoritesApi(port, { op: "list" })).json.list.some((/** @type {any} */ item) => item.id === addedId), "deleted on the server");
      await until(async () => !(await panel.locator(".browser-favorite-name").allInnerTexts()).includes("E2E renamed"), "deleted in the panel");
      await control(page, "Favorites").tap();
      await until(() => panel.isHidden(), "panel closed");
      const settings = JSON.parse(readFileSync(settingsPath, "utf8"));
      assert.ok(Array.isArray(settings.browser.favPages) && settings.browser.favPages.length >= 2, "favorites are in the temporary settings file");
    });

    await step("handoff: #view=browser&favorite=<id> opens it once, an unknown id shows a notice and a blank tab", async () => {
      const second = await needPhone().context.newPage();
      second.on("dialog", (dialog) => void dialog.accept());
      await second.goto(`${origin}/#view=browser&favorite=fx-find`);
      await waitTitle(second, "Fixture Find");
      await until(() => second.evaluate(() => !location.hash.includes("favorite=")), "handoff fragment consumed");
      assert.match(await second.evaluate(() => location.hash), /view=browser/u);
      await second.close();
      const third = await needPhone().context.newPage();
      await third.goto(`${origin}/#view=browser&favorite=does-not-exist`);
      await until(async () => (await third.locator(".browser-notice-text").innerText()).includes("no longer exists"), "unknown favorite notice");
      assert.equal((await tabTitles(third)).every((title) => title !== "Fixture Find"), true, "nothing navigated");
      await third.close();
    });

    await step("phone: leaving the view disposes its tabs and socket", async () => {
      const second = await needPhone().context.newPage();
      await second.goto(`${origin}/#view=browser`);
      await until(() => second.locator(".browser-tab.active").count(), "second view tab");
      assert.ok(engine.stats().sessions >= 2, "two views, two sessions");
      await second.close();
      await until(() => engine.stats().sessions === 1, "second session gone after the page closed");
    });

    await step("cookie: the fixture cookie is set in Chromium", async () => {
      await go(page, `${fixture.origin}/cookie/echo`, "Fixture Cookie Echo");
      assert.equal(fixture.requests.filter((request) => request.path === "/cookie/echo").at(-1)?.cookie.includes(COOKIE_NAME), false, "no cookie before it is set");
      await go(page, `${fixture.origin}/cookie/set`, "Fixture Cookie Set");
      await go(page, `${fixture.origin}/cookie/echo`, "Fixture Cookie Echo");
      assert.ok(fixture.requests.filter((request) => request.path === "/cookie/echo").at(-1)?.cookie.includes(`${COOKIE_NAME}=${fixture.cookieValue}`), "cookie sent on the next request");
    });

    await step("restart: close the phone context and the server, start both again", async () => {
      await needPhone().context.close();
      phone = null;
      await until(() => engine.stats().sessions === 0, "all sessions gone");
      await server.close();
      assert.equal(engine.stats().running, false, "Chromium stopped with the server");
      assert.equal(engine.stats().tabs, 0, "no tabs left");
      ({ server, engine } = await startWorkbench(executable, port));
      assert.equal(server.port, port, "same port again");
      phone = await openPhone(driver, entry);
      await until(() => needPhone().page.locator(".browser-tab.active").count(), "a first tab after the restart");
      await hidePanel(needPhone().page);
    });

    await step("cookie persists across the context and server restart", async () => {
      const again = needPhone().page;
      await go(again, `${fixture.origin}/cookie/echo`, "Fixture Cookie Echo");
      const last = fixture.requests.filter((request) => request.path === "/cookie/echo").at(-1);
      assert.ok(last?.cookie.includes(`${COOKIE_NAME}=${fixture.cookieValue}`), "the stored cookie came back after the restart");
      assert.equal(engine.stats().launches, 1, "one Chromium launch in the new server");
      const mode = statSync(profileDir).mode & 0o777;
      assert.equal(mode, 0o700, `profile mode ${mode.toString(8)}`);
      assert.ok(profileDir.startsWith(work), "the profile is under the temporary home");
      await shot(again, "after-restart");
    });

    await step("favorites survive the restart; the page raised no errors", async () => {
      const list = (await favoritesApi(port, { op: "list" })).json.list;
      assert.ok(list.some((/** @type {any} */ item) => item.id === "fx-b"), "fixture favorite still stored");
      assert.deepEqual(needPhone().problems, [], "no page errors in the phone page");
    });

    await step("logs hold no page data (no fixture origin, URL, cookie or token)", async () => {
      const text = serverLog.join("\n");
      for (const secret of [fixture.origin, fixture.cookieValue, token, "/cookie/"]) {
        assert.equal(text.includes(secret), false, "server log leaks page data");
      }
    });
  } finally {
    await needPhone()?.context.close().catch(() => {});
    await driver.close().catch(() => {});
    await server.close().catch(() => {});
    await fixture.close().catch(() => {});
    assert.equal(engine.stats().running, false);
  }
  const failed = results.filter((result) => !result.ok);
  say(`\n${results.length - failed.length}/${results.length} steps passed`);
  for (const result of failed) {
    say(`  FAIL ${result.name}: ${result.error}`);
  }
  exit = failed.length > 0 ? 1 : 0;
  return exit;
}

let code = 1;
try {
  code = await main();
} catch (error) {
  say(`error: ${/** @type {Error} */ (error)?.stack ?? error}`);
} finally {
  if (args.keep) {
    say(`kept ${work}`);
  } else {
    try {
      execFileSync("trash", [work]);
    } catch {
      say(`could not move ${work} to the trash; remove it by hand`);
    }
  }
}
process.exit(code);
