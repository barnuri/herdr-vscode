// Persistent Chromium and tab engine for the web Browser (browser-plan.md R1, R3).
//
// One lazy persistent context (single-flight launch, owner lock, private profile) shared by every
// session. A session belongs to one owner (one WebSocket in B6) and sees only its own tabs: a tab id
// from another owner is "not-found". The engine knows nothing about sockets, epochs or frame acks.
//
// The engine launches Chromium with the Chromium sandbox on and certificate checks on, behind one
// loopback egress proxy (browser-egress.js) that it starts first. Chromium sends every request
// through it, loopback hosts included (`<-loopback>` removes Chromium's implicit loopback bypass), so
// the proxy decides. It allows public, loopback and private targets and always denies cloud metadata,
// the workbench's own port and the proxy's own port. If the proxy cannot start, Chromium is not
// launched. Admission to the Browser routes is the Origin/Host guard in front of them.
// Nothing here is a script RPC. The only code run in a page is the fixed find function below.

import { homedir } from "node:os";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";
import { validateWebUrl } from "../../shared/browser-favorites-core.js";
import { MAX_FIND_TERM, MAX_FRAME_BYTES, MAX_KEY_NAME, MAX_TABS_PER_SOCKET, MAX_TEXT_INPUT, MAX_TITLE, MAX_VIEWPORT_HEIGHT, MAX_VIEWPORT_WIDTH, MAX_WHEEL_DELTA, isOpaqueId } from "../../shared/browser-stream-core.js";
import { assertBrowserIsolation, createBrowserEgressPolicy, createBrowserEgressProxy } from "./browser-egress.js";
import { BrowserProfileError, acquireProfileLock, assertSafeLaunchOptions, browserChildEnv, prepareProfileDir, resolveExecutable, withRestrictiveUmask } from "./browser-profile.js";

export const DEFAULT_VIEWPORT = Object.freeze({ width: 1280, height: 720 });
export const DEFAULT_MAX_TABS = 16;
export const MAX_FIND_MATCHES = 5000;
const NAVIGATION_TIMEOUT_MS = 30_000;
const LAUNCH_TIMEOUT_MS = 30_000;
const CLOSE_TIMEOUT_MS = 5_000;
const STRAY_PAGE_GRACE_MS = 1_000;
const SCREENCAST_QUALITY = 60;

const CONTROL_CHARACTERS = /[\p{Cc}\p{Zl}\p{Zp}]/u;
const BUTTON_BITS = Object.freeze({ left: 1, right: 2, middle: 4 });

export class BrowserError extends Error {
  /** @param {string} code one of ERROR_CODES @param {string} message */
  constructor(code, message) {
    super(message);
    this.name = "BrowserError";
    this.code = code;
  }
}

const bad = (/** @type {string} */ message) => new BrowserError("bad-request", message);

/**
 * The fixed find function. It runs inside the page with one JSON argument and never receives code.
 * Search is per text node of the main document (open shadow roots and cross-origin frames are out of
 * scope). Highlights use the CSS Custom Highlight API: nothing is added to the page DOM.
 * @param {{ mode: "find" | "clear", term: string, index: number, max: number }} arg
 * @returns {{ count: number, active: number }}
 */
function pageFind(arg) {
  const key = Symbol.for("herdr.find");
  // @ts-ignore page global
  const state = window[key] ?? (window[key] = {});
  const registry = CSS.highlights;
  registry.delete("herdr-find");
  registry.delete("herdr-find-active");
  const sheets = document.adoptedStyleSheets;
  if (arg.mode === "clear") {
    if (state.sheet) {
      document.adoptedStyleSheets = sheets.filter((sheet) => sheet !== state.sheet);
      state.sheet = null;
    }
    return { count: 0, active: 0 };
  }
  if (!state.sheet) {
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync("::highlight(herdr-find){background-color:#ffe066;color:#000}::highlight(herdr-find-active){background-color:#ff9632;color:#000}");
      document.adoptedStyleSheets = [...sheets, sheet];
      state.sheet = sheet;
    } catch {
      state.sheet = null;
    }
  }
  const needle = arg.term.toLowerCase();
  /** @type {Range[]} */
  const ranges = [];
  const root = document.body ?? document.documentElement;
  const skipped = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "TEXTAREA"]);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent || skipped.has(parent.tagName) || (parent.checkVisibility && !parent.checkVisibility())) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  for (let node = walker.nextNode(); node && ranges.length < arg.max; node = walker.nextNode()) {
    const text = (node.textContent ?? "").toLowerCase();
    const length = (node.textContent ?? "").length;
    for (let at = text.indexOf(needle); at !== -1 && ranges.length < arg.max; at = text.indexOf(needle, at + needle.length)) {
      if (at + needle.length > length) {
        break;
      }
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + needle.length);
      ranges.push(range);
    }
  }
  if (ranges.length === 0) {
    return { count: 0, active: 0 };
  }
  const active = ((arg.index % ranges.length) + ranges.length) % ranges.length;
  registry.set("herdr-find", new Highlight(...ranges));
  registry.set("herdr-find-active", new Highlight(ranges[active]));
  ranges[active].startContainer.parentElement?.scrollIntoView({ block: "center", inline: "nearest" });
  return { count: ranges.length, active: active + 1 };
}

/** Load the pinned playwright-core and the Chromium revision it expects. */
export async function loadPlaywright() {
  const require = createRequire(import.meta.url);
  const core = await import("playwright-core");
  const manifest = path.join(path.dirname(require.resolve("playwright-core/package.json")), "browsers.json");
  const browsers = JSON.parse(readFileSync(manifest, "utf8")).browsers;
  const revision = browsers.find((/** @type {{ name: string }} */ entry) => entry.name === "chromium")?.revision ?? null;
  return { chromium: core.chromium, revision };
}

/** @param {string} url */
function isWebUrl(url) {
  return url.startsWith("http://") || url.startsWith("https://");
}

/** Pages the engine may sit on: web pages, the blank start state and Chromium's own error page. */
function isAllowedLocation(/** @type {string} */ url) {
  return isWebUrl(url) || url === "about:blank" || url.startsWith("chrome-error://");
}

/** @param {unknown} value @param {number} max */
const cleanTitle = (value, max = MAX_TITLE) => String(value ?? "").replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, " ").slice(0, max);

/** @param {Promise<unknown>} promise @param {number} ms */
function withTimeout(promise, ms) {
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve("timeout"), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** @param {unknown} error */
const isAbort = (error) => /ERR_ABORTED|frame was detached|Target closed|Navigation interrupted/iu.test(String(/** @type {Error} */ (error)?.message ?? ""));

/**
 * @typedef {{ type: string, [key: string]: unknown }} EngineEvent
 * @typedef {{ tabId: string, url: string, title: string, loading: boolean, canGoBack: boolean, canGoForward: boolean }} TabState
 */

/**
 * @param {{
 *   home?: string,
 *   env?: Record<string, string | undefined>,
 *   loadPlaywright?: () => Promise<{ chromium: any, revision: string | null }>,
 *   profile?: Partial<{ prepareProfileDir: typeof prepareProfileDir, acquireProfileLock: typeof acquireProfileLock, resolveExecutable: typeof resolveExecutable }>,
 *   workbenchPort?: number,
 *   createEgressProxy?: (policyOptions: { allowLocal: boolean, deniedPorts: number[] }) => { listen: () => Promise<{ address: string, port: number }>, close: () => Promise<void> },
 *   maxTabs?: number,
 *   maxTabsPerOwner?: number,
 *   launchTimeoutMs?: number,
 *   closeTimeoutMs?: number,
 *   strayGraceMs?: number,
 *   newId?: () => string,
 *   log?: (message: string) => void,
 * }} [options]
 */
export function createBrowserEngine(options = {}) {
  const home = options.home ?? homedir();
  const env = options.env ?? process.env;
  const load = options.loadPlaywright ?? loadPlaywright;
  const profile = { prepareProfileDir, acquireProfileLock, resolveExecutable, ...options.profile };
  const maxTabs = options.maxTabs ?? DEFAULT_MAX_TABS;
  const maxTabsPerOwner = options.maxTabsPerOwner ?? MAX_TABS_PER_SOCKET;
  const launchTimeoutMs = options.launchTimeoutMs ?? LAUNCH_TIMEOUT_MS;
  const closeTimeoutMs = options.closeTimeoutMs ?? CLOSE_TIMEOUT_MS;
  const strayGraceMs = options.strayGraceMs ?? STRAY_PAGE_GRACE_MS;
  const newId = options.newId ?? (() => randomBytes(9).toString("base64url"));
  const log = options.log ?? (() => {});
  const createEgressProxy = options.createEgressProxy ?? ((policyOptions) => createBrowserEgressProxy({ policy: createBrowserEgressPolicy(policyOptions) }));

  /** @type {any} */
  let context = null;
  /** The egress proxy of the running context. @type {{ close: () => Promise<void> } | null} */
  let egress = null;
  /** @type {{ release: () => void } | null} */
  let lock = null;
  /** @type {Promise<any> | null} */
  let starting = null;
  let closing = false;
  /** Pages Chromium opened on its own at launch. The first tab reuses one. @type {any[]} */
  let spare = [];
  let launchCount = 0;
  /** @type {Map<string, Tab>} */
  const tabs = new Map();
  /** @type {Map<any, Tab>} */
  const tabsByPage = new Map();
  /** @type {Map<string, Owner>} */
  const owners = new Map();
  let pendingOpens = 0;
  /** @type {Promise<void> | null} */
  let shuttingDown = null;

  /**
   * @typedef {{ id: string, onEvent: (event: EngineEvent) => void, tabs: Set<string>, pending: number, closed: boolean }} Owner
   * @typedef {{ id: string, owner: Owner, page: any, cdp: any, url: string, lastUrl: string, title: string, loading: boolean, canGoBack: boolean, canGoForward: boolean,
   *   width: number, height: number, buttons: number, pointer: { x: number, y: number }, keys: Set<string>, find: { term: string, index: number } | null,
   *   screencast: boolean, closed: boolean, stateJson: string }} Tab
   */

  /** @param {Owner} owner @param {EngineEvent} event */
  function emit(owner, event) {
    try {
      owner.onEvent(event);
    } catch (error) {
      log(`browser event handler failed: ${/** @type {Error} */ (error).message}`);
    }
  }

  /** @param {Tab} tab @returns {TabState} */
  const stateOf = (tab) => ({ tabId: tab.id, url: tab.url, title: tab.title, loading: tab.loading, canGoBack: tab.canGoBack, canGoForward: tab.canGoForward });

  /** @param {Tab} tab */
  function pushState(tab) {
    if (tab.closed) {
      return;
    }
    const state = stateOf(tab);
    const json = JSON.stringify(state);
    if (json !== tab.stateJson) {
      tab.stateJson = json;
      emit(tab.owner, { type: "tab.state", state });
    }
  }

  /** @param {Owner} owner @param {string} code @param {string} message */
  const status = (owner, code, message) => emit(owner, { type: "status", code, message: message.slice(0, 200) });

  // ---- launch -------------------------------------------------------------------------------

  /** @param {unknown} error */
  function launchError(error) {
    if (error instanceof BrowserError) {
      return error;
    }
    const message = String(/** @type {Error} */ (error)?.message ?? error);
    log(`browser launch failed: ${message.split("\n")[0].slice(0, 300)}`);
    if (error instanceof BrowserProfileError) {
      const text = error.code === "profile-busy" ? "the browser profile is in use by another process" : error.code === "no-browser" || error.code === "bad-executable" ? "no usable Chromium found" : `browser profile refused (${error.code})`;
      return new BrowserError("unavailable", text);
    }
    if (/ProcessSingleton|SingletonLock|profile.*in use|existing browser session/iu.test(message)) {
      return new BrowserError("unavailable", "the browser profile is in use by another process");
    }
    return new BrowserError("unavailable", "the browser could not start");
  }

  async function launch() {
    /** @type {{ release: () => void } | null} */
    let held = null;
    /** @type {{ close: () => Promise<void> } | null} */
    let proxy = null;
    try {
      const { chromium, revision } = await load();
      const executable = profile.resolveExecutable({ home, env, revision });
      const dir = profile.prepareProfileDir({ home });
      held = profile.acquireProfileLock(dir);
      // Fail closed: no proxy, no browser.
      const { proxyUrl, bypassList } = await startEgressProxy((started) => {
        proxy = started;
      });
      const launchOptions = {
        proxy: { server: proxyUrl, bypass: bypassList },
        executablePath: executable.path,
        headless: true,
        chromiumSandbox: true,
        acceptDownloads: false,
        viewport: null,
        timeout: launchTimeoutMs,
        env: browserChildEnv(env),
        handleSIGINT: false,
        handleSIGTERM: false,
        handleSIGHUP: false,
        // Home/End/PageUp/PageDown otherwise animate and stream a burst of frames per key.
        args: ["--disable-smooth-scrolling"],
      };
      assertSafeLaunchOptions(launchOptions, { requireProxy: true });
      const created = await withRestrictiveUmask(() => chromium.launchPersistentContext(dir, launchOptions));
      created.on("close", () => onContextClosed(created));
      watchStrayPages(created);
      context = created;
      lock = held;
      egress = proxy;
      spare = [...created.pages()];
      launchCount += 1;
      return created;
    } catch (error) {
      await proxy?.close().catch(() => {});
      held?.release();
      throw launchError(error);
    }
  }

  /**
   * Starts the egress proxy and returns its isolation contract. Allows local targets (a dev server on
   * this machine) and always denies the workbench port. The proxy denies its own port after it binds.
   * @param {(proxy: { close: () => Promise<void> }) => void} remember
   */
  async function startEgressProxy(remember) {
    try {
      const started = createEgressProxy({ allowLocal: true, deniedPorts: options.workbenchPort === undefined ? [] : [options.workbenchPort] });
      remember(started);
      const bound = await started.listen();
      return assertBrowserIsolation({ available: true, kind: "loopback-proxy", address: bound.address, port: bound.port });
    } catch {
      throw new BrowserError("unavailable", "the browser could not start");
    }
  }

  /** The lazy, single-flight entry point. A failed launch is not cached: the next call retries. */
  async function ensureStarted() {
    if (closing) {
      throw new BrowserError("unavailable", "the browser is shutting down");
    }
    if (context) {
      return context;
    }
    if (!starting) {
      const attempt = launch().finally(() => {
        if (starting === attempt) {
          starting = null;
        }
      });
      starting = attempt;
    }
    return starting;
  }

  function closeEgress() {
    const stopping = egress;
    egress = null;
    stopping?.close().catch(() => {});
  }

  /** @param {any} closed */
  function onContextClosed(closed) {
    if (context !== closed) {
      return;
    }
    context = null;
    spare = [];
    lock?.release();
    lock = null;
    closeEgress();
    const lost = [...tabs.values()];
    for (const tab of lost) {
      dropTab(tab, "browser-closed");
    }
    for (const owner of owners.values()) {
      status(owner, "unavailable", "the browser stopped; open a new tab to start it again");
    }
  }

  // ---- tab lifecycle ------------------------------------------------------------------------

  /** @param {Tab} tab @param {string} reason */
  function dropTab(tab, reason) {
    if (tab.closed) {
      return;
    }
    tab.closed = true;
    tabs.delete(tab.id);
    tabsByPage.delete(tab.page);
    tab.owner.tabs.delete(tab.id);
    emit(tab.owner, { type: "tab.closed", tabId: tab.id, reason });
  }

  /** @param {Tab} tab @param {string} reason closes the page too */
  async function closeTabPage(tab, reason) {
    if (tab.closed) {
      return;
    }
    const wasScreencast = tab.screencast;
    dropTab(tab, reason);
    tab.screencast = false;
    if (wasScreencast) {
      await tab.cdp.send("Page.stopScreencast").catch(() => {});
    }
    await tab.cdp.detach?.().catch(() => {});
    await tab.page.close({ runBeforeUnload: false }).catch(() => {});
  }

  /** @param {Tab} tab */
  async function refreshHistory(tab) {
    try {
      const history = await tab.cdp.send("Page.getNavigationHistory");
      const { back, forward } = historyTargets(history);
      tab.canGoBack = back !== null;
      tab.canGoForward = forward !== null;
    } catch {
      // page closed or navigating: keep the last known flags
    }
  }

  /**
   * Nearest earlier and later web entries. The blank start entry and error pages are not targets.
   * @param {{ currentIndex: number, entries: Array<{ id: number, url: string }> }} history
   */
  function historyTargets(history) {
    const { currentIndex, entries } = history;
    let back = null;
    for (let index = currentIndex - 1; index >= 0 && back === null; index -= 1) {
      if (isWebUrl(entries[index]?.url ?? "")) {
        back = entries[index];
      }
    }
    let forward = null;
    for (let index = currentIndex + 1; index < entries.length && forward === null; index += 1) {
      if (isWebUrl(entries[index]?.url ?? "")) {
        forward = entries[index];
      }
    }
    return { back, forward };
  }

  /** @param {Tab} tab */
  async function refreshTitle(tab) {
    try {
      tab.title = cleanTitle(await tab.page.title());
    } catch {
      // navigated away
    }
  }

  /** @param {Tab} tab */
  async function settle(tab) {
    await Promise.all([refreshTitle(tab), refreshHistory(tab)]);
    pushState(tab);
  }

  /** @param {Tab} tab */
  function resetFindState(tab) {
    if (tab.find) {
      tab.find = null;
      emit(tab.owner, { type: "find.result", tabId: tab.id, count: 0, active: 0 });
    }
  }

  /** @param {Tab} tab @param {string} url */
  function onMainFrameNavigated(tab, url) {
    if (tab.closed) {
      return;
    }
    resetFindState(tab);
    if (!isAllowedLocation(url)) {
      tab.loading = false;
      status(tab.owner, "blocked-url", "that address type is not allowed");
      tab.page.goto("about:blank").catch(() => {});
      return;
    }
    if (url.startsWith("chrome-error://")) {
      tab.loading = false;
    } else {
      tab.lastUrl = url === "about:blank" ? "" : url;
      tab.url = tab.lastUrl;
      tab.loading = url !== "about:blank";
    }
    pushState(tab);
    settle(tab).catch(() => {});
  }

  /**
   * Wire one page into a tab: navigation state, popups, dialogs, downloads, crash and close.
   * @param {Owner} owner @param {any} page @param {number} width @param {number} height
   */
  async function adoptPage(owner, page, width, height) {
    const cdp = await context.newCDPSession(page);
    /** @type {Tab} */
    const tab = {
      id: newId(), owner, page, cdp, url: "", lastUrl: "", title: "", loading: false, canGoBack: false, canGoForward: false,
      width, height, buttons: 0, pointer: { x: 0, y: 0 }, keys: new Set(), find: null, screencast: false, closed: false, stateJson: "",
    };
    tabs.set(tab.id, tab);
    tabsByPage.set(page, tab);
    owner.tabs.add(tab.id);

    page.on("framenavigated", (/** @type {any} */ frame) => {
      if (frame === page.mainFrame()) {
        onMainFrameNavigated(tab, frame.url());
      }
    });
    page.on("load", () => {
      tab.loading = false;
      settle(tab).catch(() => {});
    });
    page.on("domcontentloaded", () => {
      settle(tab).catch(() => {});
    });
    page.on("popup", (/** @type {any} */ popup) => {
      adoptPopup(tab, popup).catch((error) => log(`popup failed: ${error.message}`));
    });
    page.on("crash", () => {
      void closeTabPage(tab, "crashed");
    });
    page.on("close", () => dropTab(tab, "page-closed"));
    // A JavaScript dialog would freeze the page: refuse it. A file chooser or download never
    // reaches the host file system: the chooser is intercepted and left unanswered, downloads are off.
    page.on("dialog", (/** @type {any} */ dialog) => void dialog.dismiss().catch(() => {}));
    page.on("filechooser", () => {});
    page.on("download", (/** @type {any} */ download) => void download.cancel?.().catch(() => {}));
    cdp.on("Page.screencastFrame", (/** @type {{ data: string, sessionId: number }} */ frame) => {
      // Ack at once so Chromium keeps producing, whatever the client does with the frame.
      cdp.send("Page.screencastFrameAck", { sessionId: frame.sessionId }).catch(() => {});
      if (!tab.screencast || tab.closed) {
        return;
      }
      const jpeg = Buffer.from(frame.data, "base64");
      if (jpeg.byteLength === 0 || jpeg.byteLength > MAX_FRAME_BYTES) {
        return;
      }
      emit(owner, { type: "frame", tabId: tab.id, jpeg, width: tab.width, height: tab.height });
    });

    await page.setViewportSize({ width, height });
    return tab;
  }

  /** @param {Tab} opener @param {any} popup */
  async function adoptPopup(opener, popup) {
    const owner = opener.owner;
    if (opener.closed || owner.closed || owner.tabs.size >= maxTabsPerOwner || tabs.size >= maxTabs) {
      await popup.close({ runBeforeUnload: false }).catch(() => {});
      if (!owner.closed) {
        status(owner, "limit", "too many tabs: a popup was closed");
      }
      return;
    }
    const tab = await adoptPage(owner, popup, opener.width, opener.height);
    if (owner.closed) {
      await closeTabPage(tab, "closed");
      return;
    }
    // The popup may have navigated before the listeners were attached.
    onMainFrameNavigated(tab, popup.url());
    emit(owner, { type: "tab.opened", state: stateOf(tab), openerTabId: opener.id });
  }

  /** Close pages nobody owns, after a grace period for the popup handler to claim them. @param {any} created */
  function watchStrayPages(created) {
    created.on("page", (/** @type {any} */ page) => {
      const timer = setTimeout(() => {
        if (context === created && !tabsByPage.has(page) && !spare.includes(page) && !page.isClosed?.()) {
          page.close({ runBeforeUnload: false }).catch(() => {});
        }
      }, strayGraceMs);
      timer.unref?.();
    });
  }

  /** @param {Owner} owner @param {{ url?: string, width?: number, height?: number }} args */
  async function openTab(owner, args) {
    assertOpen(owner);
    if (owner.tabs.size + owner.pending >= maxTabsPerOwner) {
      throw new BrowserError("limit", `at most ${maxTabsPerOwner} tabs per connection`);
    }
    if (tabs.size + pendingOpens >= maxTabs) {
      throw new BrowserError("limit", "too many browser tabs");
    }
    const width = args.width ?? DEFAULT_VIEWPORT.width;
    const height = args.height ?? DEFAULT_VIEWPORT.height;
    checkViewport(width, height);
    let target = null;
    if (args.url !== undefined) {
      target = checkUrl(args.url);
    }
    // Reserve the slot before awaiting so parallel opens cannot pass the limits together.
    owner.pending += 1;
    pendingOpens += 1;
    let tab;
    try {
      const fresh = await ensureStarted();
      assertOpen(owner);
      const page = spare.shift() ?? (await createPage(fresh));
      try {
        tab = await adoptPage(owner, page, width, height);
      } catch {
        await page.close({ runBeforeUnload: false }).catch(() => {});
        throw new BrowserError("unavailable", "the tab could not be opened");
      }
    } finally {
      owner.pending -= 1;
      pendingOpens -= 1;
    }
    if (owner.closed) {
      await closeTabPage(tab, "closed");
      throw new BrowserError("unavailable", "the connection closed");
    }
    pushState(tab);
    if (target !== null) {
      await navigate(tab, target);
    }
    return stateOf(tab);
  }

  /** @param {any} created */
  async function createPage(created) {
    try {
      return await created.newPage();
    } catch (error) {
      if (context === created && /closed|Target|crash/iu.test(String(/** @type {Error} */ (error).message))) {
        // The context died between the check and the call: drop it so the next call relaunches.
        onContextClosed(created);
      }
      throw new BrowserError("unavailable", "the browser stopped; try again");
    }
  }

  // ---- validation ---------------------------------------------------------------------------

  /** @param {Owner} owner */
  function assertOpen(owner) {
    if (owner.closed) {
      throw new BrowserError("unavailable", "the connection closed");
    }
    if (closing) {
      throw new BrowserError("unavailable", "the browser is shutting down");
    }
  }

  /** @param {unknown} width @param {unknown} height */
  function checkViewport(width, height) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || /** @type {number} */ (width) < 1 || /** @type {number} */ (height) < 1 || /** @type {number} */ (width) > MAX_VIEWPORT_WIDTH || /** @type {number} */ (height) > MAX_VIEWPORT_HEIGHT) {
      throw bad("viewport must be whole pixels within 1920x1080");
    }
  }

  /** @param {unknown} input */
  function checkUrl(input) {
    const checked = validateWebUrl(input);
    if (!checked.ok) {
      throw new BrowserError(checked.code === "url-scheme" || checked.code === "url-credentials" ? "blocked-url" : "bad-request", `address refused (${checked.code})`);
    }
    return /** @type {string} */ (checked.value);
  }

  /** @param {Owner} owner @param {unknown} tabId @returns {Tab} */
  function tabOf(owner, tabId) {
    const tab = isOpaqueId(tabId) ? tabs.get(/** @type {string} */ (tabId)) : undefined;
    if (!tab || tab.owner !== owner || tab.closed) {
      throw new BrowserError("not-found", "no such tab");
    }
    return tab;
  }

  // ---- navigation ---------------------------------------------------------------------------

  /** @param {Tab} tab @param {string} url */
  async function navigate(tab, url) {
    tab.loading = true;
    pushState(tab);
    try {
      await tab.page.goto(url, { waitUntil: "commit", timeout: NAVIGATION_TIMEOUT_MS });
    } catch (error) {
      tab.loading = false;
      if (!isAbort(error)) {
        status(tab.owner, "internal", "navigation failed");
      }
    }
    await settle(tab);
    return stateOf(tab);
  }

  /** @param {Tab} tab @param {"back" | "forward"} direction */
  async function step(tab, direction) {
    const history = await tab.cdp.send("Page.getNavigationHistory");
    const target = historyTargets(history)[direction];
    if (target === null) {
      return stateOf(tab);
    }
    tab.loading = true;
    pushState(tab);
    try {
      await tab.cdp.send("Page.navigateToHistoryEntry", { entryId: target.id });
    } catch {
      tab.loading = false;
    }
    await settle(tab);
    return stateOf(tab);
  }

  // ---- input --------------------------------------------------------------------------------

  /** @param {unknown} value */
  function modifiersOf(value) {
    if (value === undefined) {
      return 0;
    }
    if (!Number.isInteger(value) || /** @type {number} */ (value) < 0 || /** @type {number} */ (value) > 15) {
      throw bad("invalid modifiers");
    }
    return /** @type {number} */ (value);
  }

  /** @param {Tab} tab @param {unknown} x @param {unknown} y */
  function checkPoint(tab, x, y) {
    if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > tab.width || y > tab.height) {
      throw bad("pointer is outside the page");
    }
  }

  /** @param {Tab} tab @param {Record<string, any>} args */
  async function pointer(tab, args) {
    checkPoint(tab, args.x, args.y);
    const button = args.button ?? "left";
    if (!Object.hasOwn(BUTTON_BITS, button)) {
      throw bad("invalid button");
    }
    const clickCount = args.clickCount ?? 1;
    if (!Number.isInteger(clickCount) || clickCount < 1 || clickCount > 3) {
      throw bad("invalid click count");
    }
    const modifiers = modifiersOf(args.modifiers);
    const bit = BUTTON_BITS[/** @type {"left" | "right" | "middle"} */ (button)];
    tab.pointer = { x: args.x, y: args.y };
    if (args.type === "down") {
      tab.buttons |= bit;
      await tab.cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: args.x, y: args.y, button, buttons: tab.buttons, clickCount, modifiers });
    } else if (args.type === "up") {
      if ((tab.buttons & bit) === 0) {
        return; // an up with no matching down (after a release) is dropped
      }
      tab.buttons &= ~bit;
      await tab.cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: args.x, y: args.y, button, buttons: tab.buttons, clickCount, modifiers });
    } else if (args.type === "move") {
      await tab.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: args.x, y: args.y, buttons: tab.buttons, modifiers });
    } else {
      throw bad("invalid pointer type");
    }
  }

  /** @param {Tab} tab @param {Record<string, any>} args */
  async function wheel(tab, args) {
    checkPoint(tab, args.x, args.y);
    const limit = MAX_WHEEL_DELTA;
    for (const delta of [args.dx, args.dy]) {
      if (typeof delta !== "number" || !Number.isFinite(delta) || Math.abs(delta) > limit) {
        throw bad("invalid wheel delta");
      }
    }
    await tab.cdp.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: args.x, y: args.y, deltaX: args.dx, deltaY: args.dy, modifiers: modifiersOf(args.modifiers) });
  }

  /** @param {Tab} tab @param {Record<string, any>} args */
  async function key(tab, args) {
    const name = args.key;
    if (typeof name !== "string" || name.length < 1 || name.length > MAX_KEY_NAME || CONTROL_CHARACTERS.test(name)) {
      throw bad("invalid key");
    }
    modifiersOf(args.modifiers);
    if (args.type !== "down" && args.type !== "up") {
      throw bad("invalid key type");
    }
    try {
      if (args.type === "down") {
        tab.keys.add(name);
        await tab.page.keyboard.down(name);
        if (name === "Escape") {
          await clearFind(tab);
        }
      } else {
        tab.keys.delete(name);
        await tab.page.keyboard.up(name);
      }
    } catch (error) {
      tab.keys.delete(name);
      if (/Unknown key/iu.test(String(/** @type {Error} */ (error).message))) {
        throw bad("unsupported key");
      }
      throw error;
    }
  }

  /** @param {Tab} tab @param {Record<string, any>} args */
  async function typeText(tab, args) {
    const value = args.text;
    if (typeof value !== "string" || value === "" || value.length > MAX_TEXT_INPUT || value.includes("\u0000")) {
      throw bad("invalid text");
    }
    await tab.page.keyboard.insertText(value);
  }

  /** Release every held button and key (blur, tab switch, socket loss). @param {Tab} tab */
  async function release(tab) {
    const buttons = tab.buttons;
    const keys = [...tab.keys];
    tab.buttons = 0;
    tab.keys.clear();
    for (const [button, bit] of Object.entries(BUTTON_BITS)) {
      if (buttons & bit) {
        await tab.cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: tab.pointer.x, y: tab.pointer.y, button, buttons: 0, clickCount: 1 }).catch(() => {});
      }
    }
    for (const name of keys.reverse()) {
      await tab.page.keyboard.up(name).catch(() => {});
    }
  }

  // ---- find ---------------------------------------------------------------------------------

  /** @param {Tab} tab @param {number} delta */
  async function runFind(tab, delta) {
    const find = tab.find;
    if (!find) {
      throw bad("no search is active");
    }
    find.index += delta;
    const found = await tab.page.evaluate(pageFind, { mode: "find", term: find.term, index: find.index, max: MAX_FIND_MATCHES });
    const count = Number.isInteger(found?.count) ? found.count : 0;
    const active = Number.isInteger(found?.active) ? found.active : 0;
    find.index = Math.max(0, active - 1);
    emit(tab.owner, { type: "find.result", tabId: tab.id, count, active });
    return { count, active };
  }

  /** @param {Tab} tab @param {unknown} term */
  async function findStart(tab, term) {
    if (typeof term !== "string" || term === "" || term.length > MAX_FIND_TERM || CONTROL_CHARACTERS.test(term)) {
      throw bad("invalid search term");
    }
    tab.find = { term, index: 0 };
    return runFind(tab, 0);
  }

  /** @param {Tab} tab */
  async function clearFind(tab) {
    if (!tab.find) {
      return;
    }
    resetFindState(tab);
    await tab.page.evaluate(pageFind, { mode: "clear", term: "", index: 0, max: 0 }).catch(() => {});
  }

  // ---- screencast ---------------------------------------------------------------------------

  /** @param {Tab} tab */
  async function startScreencast(tab) {
    if (tab.screencast) {
      return;
    }
    tab.screencast = true;
    try {
      await tab.cdp.send("Page.startScreencast", { format: "jpeg", quality: SCREENCAST_QUALITY, everyNthFrame: 1, maxWidth: tab.width, maxHeight: tab.height });
    } catch {
      tab.screencast = false;
      throw new BrowserError("unavailable", "the page stream could not start");
    }
  }

  /** @param {Tab} tab */
  async function stopScreencast(tab) {
    if (!tab.screencast) {
      return;
    }
    tab.screencast = false;
    await tab.cdp.send("Page.stopScreencast").catch(() => {});
  }

  // ---- sessions -----------------------------------------------------------------------------

  /**
   * One owner's view of the engine. Every call is checked against the owner's own tabs.
   * @param {string} ownerId opaque id (one per WebSocket)
   * @param {(event: EngineEvent) => void} onEvent
   */
  function openSession(ownerId, onEvent) {
    if (!isOpaqueId(ownerId) || typeof onEvent !== "function") {
      throw bad("invalid session");
    }
    if (owners.has(ownerId)) {
      throw bad("session already exists");
    }
    /** @type {Owner} */
    const owner = { id: ownerId, onEvent, tabs: new Set(), pending: 0, closed: false };
    owners.set(ownerId, owner);

    /** @template T @param {unknown} tabId @param {(tab: Tab) => Promise<T>} fn */
    const withTab = async (tabId, fn) => {
      assertOpen(owner);
      return fn(tabOf(owner, tabId));
    };

    return {
      ownerId,
      tabIds: () => [...owner.tabs],
      open: (/** @type {{ url?: string, width?: number, height?: number }} */ args = {}) => openTab(owner, args),
      state: (/** @type {string} */ tabId) => withTab(tabId, async (tab) => stateOf(tab)),
      close: (/** @type {string} */ tabId) => withTab(tabId, (tab) => closeTabPage(tab, "closed")),
      /** Make one tab the visible one: the others stop streaming, drop find and release input. */
      select: (/** @type {string} */ tabId) =>
        withTab(tabId, async (tab) => {
          for (const otherId of owner.tabs) {
            const other = tabs.get(otherId);
            if (other && other !== tab) {
              await Promise.all([stopScreencast(other), clearFind(other), release(other)]);
            }
          }
          await tab.page.bringToFront().catch(() => {});
          return stateOf(tab);
        }),
      goto: (/** @type {string} */ tabId, /** @type {unknown} */ url) => withTab(tabId, (tab) => navigate(tab, checkUrl(url))),
      back: (/** @type {string} */ tabId) => withTab(tabId, (tab) => step(tab, "back")),
      forward: (/** @type {string} */ tabId) => withTab(tabId, (tab) => step(tab, "forward")),
      reload: (/** @type {string} */ tabId) =>
        withTab(tabId, async (tab) => {
          if (tab.url === "") {
            return stateOf(tab);
          }
          tab.loading = true;
          pushState(tab);
          await tab.page.reload({ waitUntil: "commit", timeout: NAVIGATION_TIMEOUT_MS }).catch((/** @type {unknown} */ error) => {
            tab.loading = false;
            if (!isAbort(error)) {
              status(owner, "internal", "reload failed");
            }
          });
          await settle(tab);
          return stateOf(tab);
        }),
      resize: (/** @type {string} */ tabId, /** @type {unknown} */ width, /** @type {unknown} */ height) =>
        withTab(tabId, async (tab) => {
          checkViewport(width, height);
          await tab.page.setViewportSize({ width, height });
          tab.width = /** @type {number} */ (width);
          tab.height = /** @type {number} */ (height);
          if (tab.screencast) {
            await stopScreencast(tab);
            await startScreencast(tab);
          }
          return { width: tab.width, height: tab.height };
        }),
      pointer: (/** @type {string} */ tabId, /** @type {Record<string, any>} */ args) => withTab(tabId, (tab) => pointer(tab, args ?? {})),
      wheel: (/** @type {string} */ tabId, /** @type {Record<string, any>} */ args) => withTab(tabId, (tab) => wheel(tab, args ?? {})),
      key: (/** @type {string} */ tabId, /** @type {Record<string, any>} */ args) => withTab(tabId, (tab) => key(tab, args ?? {})),
      text: (/** @type {string} */ tabId, /** @type {Record<string, any>} */ args) => withTab(tabId, (tab) => typeText(tab, args ?? {})),
      release: (/** @type {string} */ tabId) => withTab(tabId, release),
      findStart: (/** @type {string} */ tabId, /** @type {unknown} */ term) => withTab(tabId, (tab) => findStart(tab, term)),
      findNext: (/** @type {string} */ tabId) => withTab(tabId, (tab) => runFind(tab, 1)),
      findPrev: (/** @type {string} */ tabId) => withTab(tabId, (tab) => runFind(tab, -1)),
      findClear: (/** @type {string} */ tabId) => withTab(tabId, clearFind),
      startScreencast: (/** @type {string} */ tabId) => withTab(tabId, startScreencast),
      stopScreencast: (/** @type {string} */ tabId) => withTab(tabId, stopScreencast),
      /** Close this owner's tabs. The profile and the other owners stay. */
      async dispose() {
        if (owner.closed) {
          return;
        }
        owner.closed = true;
        owners.delete(ownerId);
        await Promise.all([...owner.tabs].map((id) => tabs.get(id)).filter(Boolean).map((tab) => closeTabPage(/** @type {Tab} */ (tab), "closed")));
      },
    };
  }

  // ---- shutdown -----------------------------------------------------------------------------

  /** Close every page, CDP session and the context, then free the profile lock. Reusable after. */
  function shutdown() {
    shuttingDown ??= runShutdown().finally(() => {
      shuttingDown = null;
    });
    return shuttingDown;
  }

  async function runShutdown() {
    closing = true;
    try {
      if (starting) {
        await starting.catch(() => {});
      }
      const active = context;
      await Promise.all([...tabs.values()].map((tab) => closeTabPage(tab, "shutdown")));
      for (const owner of owners.values()) {
        owner.closed = true;
      }
      owners.clear();
      context = null;
      spare = [];
      if (active) {
        const outcome = await withTimeout(active.close().catch(() => {}), closeTimeoutMs);
        if (outcome === "timeout") {
          log("browser context did not close in time");
        }
      }
      lock?.release();
      lock = null;
      const proxy = egress;
      egress = null;
      await proxy?.close().catch(() => {});
    } finally {
      closing = false;
    }
  }

  return {
    ensureStarted,
    openSession,
    shutdown,
    /** Counters for tests and health checks. No page data. */
    stats: () => ({ running: context !== null, launches: launchCount, tabs: tabs.size, sessions: owners.size }),
  };
}
