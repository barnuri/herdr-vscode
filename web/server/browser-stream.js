// Browser stream session for one admitted WebSocket (browser-plan.md R2, R3).
//
// The caller (B8) admits the upgrade (Origin, Host, peer, token) and hands the open `ws` socket to
// `attach`. This module owns everything after that: the v1 control protocol, the tabs of the socket,
// the active tab and its viewport epoch, frame flow control and cleanup. It does not route HTTP,
// read settings or touch the profile: the engine (B4) owns Chromium.
//
// Flow control (R2): Chromium screencast frames are acked to Chromium by the engine at once. Here,
// per socket, one frame is in flight and waits for `frame.ack {tabId, epoch, seq}`. Newer frames
// replace one pending slot (never a queue). After FRAME_ACK_TIMEOUT_MS without an ack the in-flight
// slot is discarded and the newest pending frame goes out if the socket buffer is below a cap. A
// client that misses several acks in a row, or whose socket buffer stays full, is disconnected.
//
// Ownership: tab ids are server-created and checked against the socket's own set before any engine
// call. The engine checks again (another owner's tab is "not-found").
//
// Epoch: every tab has an epoch from a per-socket counter. It changes when the tab becomes active,
// on resize and on show. A pointer or wheel message carries the epoch of the frame the user saw and
// is refused as "stale-epoch" when it differs, or when the tab is not the active one.
//
// The wire protocol has no "hide" message. A hidden view is a closed socket (the tabs close with
// it). `connection.hide()` and `show()` are for the server when it knows a view is hidden but wants
// to keep the socket.

import { randomBytes } from "node:crypto";
import {
  ERROR_CODES,
  FRAME_ACK_TIMEOUT_MS,
  MAX_SOCKETS,
  MAX_TABS_PER_SOCKET,
  MAX_TITLE,
  PROTOCOL_VERSION,
  encodeFrame,
  errorReply,
  okReply,
  parseControlMessage,
  sameFrameKey,
  tabStateEvent,
} from "../../shared/browser-stream-core.js";
import { BrowserError, DEFAULT_VIEWPORT } from "./browser-engine.js";

export const DEFAULTS = Object.freeze({
  /** Send the pending frame only while the socket holds less than this many unsent bytes. */
  maxBufferedBytes: 1024 * 1024,
  /** A socket holding more than this many unsent bytes is dropped. */
  hardBufferedBytes: 8 * 1024 * 1024,
  /** Consecutive frames without an ack before the client is dropped. */
  maxConsecutiveTimeouts: 5,
  /** The socket buffer may stay above `maxBufferedBytes` this long with a frame waiting. */
  bufferStallMs: 5000,
  bufferRetryMs: 100,
  /** Commands accepted but not yet finished per socket. */
  maxQueuedCommands: 128,
  /** Malformed messages tolerated per window. */
  maxStrikes: 20,
  strikeWindowMs: 10_000,
  /** All messages (valid or not) per second. */
  maxMessagesPerSecond: 300,
});

const WS_OPEN = 1;
const WS_CONNECTING = 0;
/** WebSocket close codes. */
const CLOSE = Object.freeze({ going: 1001, policy: 1008, error: 1011, retry: 1013 });

/** @typedef {{ now: () => number, setTimeout: (fn: () => void, ms: number) => unknown, clearTimeout: (handle: unknown) => void }} Clock */

/** @type {Clock} */
const systemClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => {
    const handle = setTimeout(fn, ms);
    handle.unref?.();
    return handle;
  },
  clearTimeout: (handle) => clearTimeout(/** @type {any} */ (handle)),
};

/** @param {unknown} error */
function describeError(error) {
  if (error instanceof BrowserError || (/** @type {any} */ (error)?.name === "BrowserError" && ERROR_CODES.includes(/** @type {any} */ (error).code))) {
    return { code: /** @type {BrowserError} */ (error).code, message: /** @type {BrowserError} */ (error).message };
  }
  return { code: "internal", message: "the request failed" };
}

/** @param {string} code @param {string} message */
const refuse = (code, message) => new BrowserError(code, message);

/**
 * @typedef {{ id: string, viewport: { width: number, height: number } | null, epoch: number }} StreamTab
 * @typedef {{ key: { tabId: string, epoch: number, seq: number }, timer: unknown }} InFlight
 * @typedef {{ tabId: string, epoch: number, seq: number, width: number, height: number, jpeg: Uint8Array }} PendingFrame
 */

/**
 * @param {{
 *   engine: { openSession: (ownerId: string, onEvent: (event: any) => void) => any, shutdown?: () => Promise<void> },
 *   clock?: Clock,
 *   maxSockets?: number,
 *   maxTabsPerSocket?: number,
 *   ackTimeoutMs?: number,
 *   limits?: Partial<typeof DEFAULTS>,
 *   newId?: () => string,
 *   log?: (message: string) => void,
 * }} options
 */
export function createBrowserStream(options) {
  const { engine } = options;
  const clock = options.clock ?? systemClock;
  const maxSockets = options.maxSockets ?? MAX_SOCKETS;
  const maxTabsPerSocket = options.maxTabsPerSocket ?? MAX_TABS_PER_SOCKET;
  const ackTimeoutMs = options.ackTimeoutMs ?? FRAME_ACK_TIMEOUT_MS;
  const limits = { ...DEFAULTS, ...options.limits };
  const newId = options.newId ?? (() => randomBytes(9).toString("base64url"));
  const log = options.log ?? (() => {});

  /** @type {Set<ReturnType<typeof createConnection>>} */
  const connections = new Set();
  let enabled = true;
  let stopped = false;
  const totals = { attached: 0, refused: 0, framesSent: 0, framesDropped: 0, framesReplaced: 0, ackTimeouts: 0, staleAcks: 0, strikes: 0, slowDrops: 0 };

  /** @param {any} ws */
  function createConnection(ws) {
    const id = newId();
    /** @type {Map<string, StreamTab>} */
    const tabs = new Map();
    /** @type {StreamTab | null} */
    let active = null;
    let hidden = false;
    let closed = false;
    let epochCounter = 0;
    let seqCounter = 0;
    /** @type {{ width: number, height: number } | null} */
    let lastViewport = null;
    /** @type {InFlight | null} */
    let inflight = null;
    /** @type {PendingFrame | null} */
    let pending = null;
    let timeouts = 0;
    /** @type {unknown} */
    let retryTimer = null;
    /** @type {number | null} */
    let blockedSince = null;
    /** @type {number[]} */
    let strikeTimes = [];
    let windowStart = clock.now();
    let windowCount = 0;
    let openingTabs = 0;
    /** @type {Array<() => Promise<void>>} */
    const queue = [];
    let draining = false;
    /** @type {Promise<void> | null} */
    let disposing = null;

    /** @type {any} */
    let session = null;

    const isOpen = () => ws.readyState === (ws.OPEN ?? WS_OPEN);
    const buffered = () => (Number.isFinite(ws.bufferedAmount) ? ws.bufferedAmount : 0);

    // ---- sending ------------------------------------------------------------------------

    /** @param {string} text */
    function sendText(text) {
      if (closed || !isOpen()) {
        return;
      }
      try {
        ws.send(text, (/** @type {Error | undefined} */ error) => {
          if (error) {
            drop(CLOSE.error, "send failed", true);
          }
        });
      } catch {
        drop(CLOSE.error, "send failed", true);
        return;
      }
      checkHardBuffer();
    }

    function checkHardBuffer() {
      if (!closed && buffered() > limits.hardBufferedBytes) {
        totals.slowDrops += 1;
        drop(CLOSE.policy, "client is too slow", true);
      }
    }

    /** @param {Record<string, unknown>} event */
    const sendEvent = (event) => sendText(JSON.stringify({ v: PROTOCOL_VERSION, ...event }));

    /** @param {StreamTab} tab @param {Record<string, any>} state */
    function sendTabState(tab, state) {
      const clean = { tabId: tab.id, url: String(state.url ?? "").slice(0, 2048), title: String(state.title ?? "").slice(0, MAX_TITLE), loading: Boolean(state.loading), canGoBack: Boolean(state.canGoBack), canGoForward: Boolean(state.canGoForward) };
      try {
        sendText(tabStateEvent(clean));
      } catch (error) {
        log(`browser stream: tab state dropped (${/** @type {Error} */ (error).message})`);
      }
    }

    // ---- frame flow ---------------------------------------------------------------------

    function clearFlow() {
      if (inflight) {
        clock.clearTimeout(inflight.timer);
        inflight = null;
      }
      if (retryTimer !== null) {
        clock.clearTimeout(retryTimer);
        retryTimer = null;
      }
      pending = null;
      blockedSince = null;
    }

    /** @param {PendingFrame} frame */
    function sendFrame(frame) {
      let data;
      try {
        data = encodeFrame({ v: PROTOCOL_VERSION, tabId: frame.tabId, epoch: frame.epoch, seq: frame.seq, width: frame.width, height: frame.height }, frame.jpeg);
      } catch {
        totals.framesDropped += 1;
        return;
      }
      if (closed || !isOpen()) {
        return;
      }
      const key = { tabId: frame.tabId, epoch: frame.epoch, seq: frame.seq };
      const timer = clock.setTimeout(() => onAckTimeout(key), ackTimeoutMs);
      inflight = { key, timer };
      blockedSince = null;
      totals.framesSent += 1;
      try {
        ws.send(data, { binary: true }, (/** @type {Error | undefined} */ error) => {
          if (error) {
            drop(CLOSE.error, "send failed", true);
          }
        });
      } catch {
        drop(CLOSE.error, "send failed", true);
        return;
      }
      checkHardBuffer();
    }

    /** Send the pending frame when the slot is free and the socket buffer is below the cap. */
    function pump() {
      if (closed || inflight || !pending) {
        return;
      }
      if (buffered() >= limits.maxBufferedBytes) {
        checkHardBuffer();
        if (closed) {
          return;
        }
        const now = clock.now();
        blockedSince ??= now;
        if (now - blockedSince >= limits.bufferStallMs) {
          totals.slowDrops += 1;
          drop(CLOSE.policy, "client is too slow", true);
          return;
        }
        if (retryTimer === null) {
          retryTimer = clock.setTimeout(() => {
            retryTimer = null;
            pump();
          }, limits.bufferRetryMs);
        }
        return;
      }
      const frame = pending;
      pending = null;
      sendFrame(frame);
    }

    /** @param {{ tabId: string, epoch: number, seq: number }} key */
    function onAckTimeout(key) {
      if (closed || !inflight || !sameFrameKey(inflight.key, key)) {
        return;
      }
      inflight = null;
      totals.ackTimeouts += 1;
      timeouts += 1;
      if (timeouts >= limits.maxConsecutiveTimeouts) {
        totals.slowDrops += 1;
        drop(CLOSE.policy, "client does not acknowledge frames", true);
        return;
      }
      pump();
    }

    /** @param {{ tabId: string, epoch: number, seq: number }} key */
    function onAck(key) {
      if (!inflight || !sameFrameKey(inflight.key, key)) {
        totals.staleAcks += 1;
        return;
      }
      clock.clearTimeout(inflight.timer);
      inflight = null;
      timeouts = 0;
      pump();
    }

    /** @param {{ tabId: string, jpeg: Uint8Array, width: number, height: number }} event */
    function onFrame(event) {
      const tab = tabs.get(event.tabId);
      const viewport = tab?.viewport;
      if (closed || hidden || !tab || tab !== active || !viewport || event.width !== viewport.width || event.height !== viewport.height) {
        totals.framesDropped += 1;
        return;
      }
      seqCounter += 1;
      const frame = { tabId: tab.id, epoch: tab.epoch, seq: seqCounter, width: event.width, height: event.height, jpeg: event.jpeg };
      if (pending) {
        totals.framesReplaced += 1;
      }
      pending = frame;
      pump();
    }

    // ---- tabs ---------------------------------------------------------------------------

    /** @param {string} tabId @returns {StreamTab | null} */
    function adopt(tabId) {
      const known = tabs.get(tabId);
      if (known) {
        return known;
      }
      if (tabs.size >= maxTabsPerSocket) {
        return null;
      }
      /** @type {StreamTab} */
      const tab = { id: tabId, viewport: lastViewport ?? { ...DEFAULT_VIEWPORT }, epoch: 0 };
      tabs.set(tabId, tab);
      return tab;
    }

    /** @param {unknown} tabId @returns {StreamTab} */
    function own(tabId) {
      const tab = typeof tabId === "string" ? tabs.get(tabId) : undefined;
      if (!tab) {
        throw refuse("not-found", "no such tab");
      }
      return tab;
    }

    /** @param {StreamTab} tab */
    function requireActive(tab) {
      if (tab !== active || hidden) {
        throw refuse("stale-epoch", "the tab is not the visible one");
      }
    }

    /** @param {StreamTab} tab @param {unknown} epoch */
    function requireEpoch(tab, epoch) {
      requireActive(tab);
      if (tab.epoch !== epoch || !tab.viewport) {
        throw refuse("stale-epoch", "the view changed; wait for a new frame");
      }
    }

    /** @param {StreamTab} tab @param {unknown} x @param {unknown} y */
    function requireInside(tab, x, y) {
      const viewport = tab.viewport;
      if (!viewport || typeof x !== "number" || typeof y !== "number" || x > viewport.width || y > viewport.height) {
        throw refuse("bad-request", "pointer is outside the page");
      }
    }

    /** Make a tab the visible one: new epoch, fresh frame slot, stream on. @param {StreamTab} tab */
    async function activate(tab) {
      active = tab;
      epochCounter += 1;
      tab.epoch = epochCounter;
      clearFlow();
      await session.select(tab.id);
      if (!hidden && active === tab && tabs.get(tab.id) === tab) {
        await session.startScreencast(tab.id);
      }
    }

    /** @param {StreamTab} tab */
    function forget(tab) {
      tabs.delete(tab.id);
      if (active === tab) {
        active = null;
        clearFlow();
      }
    }

    /** Engine events for this socket's tabs. @param {any} event */
    function onEngineEvent(event) {
      if (closed || !event || typeof event !== "object") {
        return;
      }
      switch (event.type) {
        case "frame":
          onFrame(event);
          return;
        case "tab.state": {
          const tab = adopt(event.state?.tabId);
          if (tab) {
            sendTabState(tab, event.state);
          }
          return;
        }
        case "tab.opened": {
          const opener = tabs.get(event.openerTabId);
          const tab = adopt(event.state?.tabId);
          if (!tab) {
            session.close(event.state?.tabId).catch(() => {});
            sendEvent({ ev: "status", code: "limit", message: "too many tabs: a popup was closed" });
            return;
          }
          tab.viewport = opener?.viewport ? { ...opener.viewport } : tab.viewport;
          epochCounter += 1;
          tab.epoch = epochCounter;
          sendTabState(tab, event.state);
          return;
        }
        case "tab.closed": {
          const tab = tabs.get(event.tabId);
          if (tab) {
            forget(tab);
            sendEvent({ ev: "tab.closed", tabId: tab.id });
          }
          return;
        }
        case "find.result": {
          const tab = tabs.get(event.tabId);
          if (tab) {
            sendEvent({ ev: "find.result", tabId: tab.id, count: event.count, active: event.active });
          }
          return;
        }
        case "status":
          if (ERROR_CODES.includes(event.code)) {
            sendEvent({ ev: "status", code: event.code, message: String(event.message ?? "").slice(0, 200) });
          }
          return;
        default:
          return;
      }
    }

    // ---- commands -----------------------------------------------------------------------

    /**
     * Run one validated control message. Everything but frame.ack goes through here in arrival order.
     * @param {any} message
     * @returns {Promise<Record<string, unknown> | undefined>}
     */
    async function execute(message) {
      const { op, tabId, args } = message;
      switch (op) {
        case "tab.open": {
          if (tabs.size + openingTabs >= maxTabsPerSocket) {
            throw refuse("limit", `at most ${maxTabsPerSocket} tabs per connection`);
          }
          const viewport = lastViewport ?? { ...DEFAULT_VIEWPORT };
          openingTabs += 1;
          let state;
          try {
            state = await session.open({ ...(args.url === undefined ? {} : { url: args.url }), width: viewport.width, height: viewport.height });
          } finally {
            openingTabs -= 1;
          }
          const tab = adopt(state.tabId);
          if (!tab) {
            await session.close(state.tabId).catch(() => {});
            throw refuse("limit", `at most ${maxTabsPerSocket} tabs per connection`);
          }
          tab.viewport = { ...viewport };
          await activate(tab);
          return { ...state, epoch: tab.epoch, width: viewport.width, height: viewport.height };
        }
        case "tab.close": {
          const tab = own(tabId);
          await session.close(tab.id);
          forget(tab);
          return undefined;
        }
        case "tab.select": {
          const tab = own(tabId);
          if (tab !== active) {
            await activate(tab);
          }
          return { ...(await session.state(tab.id)), epoch: tab.epoch, width: tab.viewport?.width, height: tab.viewport?.height };
        }
        case "nav.goto":
          return { ...(await session.goto(own(tabId).id, args.url)) };
        case "nav.back":
          return { ...(await session.back(own(tabId).id)) };
        case "nav.forward":
          return { ...(await session.forward(own(tabId).id)) };
        case "nav.reload":
          return { ...(await session.reload(own(tabId).id)) };
        case "view.resize": {
          const tab = own(tabId);
          const before = tab.viewport;
          epochCounter += 1;
          tab.epoch = epochCounter;
          tab.viewport = null; // frames of the old size are dropped until the engine confirms
          if (tab === active) {
            clearFlow();
          }
          try {
            await session.resize(tab.id, args.width, args.height);
          } catch (error) {
            tab.viewport = before;
            throw error;
          }
          tab.viewport = { width: args.width, height: args.height };
          lastViewport = { ...tab.viewport };
          return { width: args.width, height: args.height, epoch: tab.epoch };
        }
        case "input.pointer": {
          const tab = own(tabId);
          requireEpoch(tab, args.epoch);
          requireInside(tab, args.x, args.y);
          const { epoch: _epoch, ...input } = args;
          await session.pointer(tab.id, input);
          return undefined;
        }
        case "input.wheel": {
          const tab = own(tabId);
          requireEpoch(tab, args.epoch);
          requireInside(tab, args.x, args.y);
          const { epoch: _epoch, ...input } = args;
          await session.wheel(tab.id, input);
          return undefined;
        }
        case "input.key": {
          const tab = own(tabId);
          requireActive(tab);
          await session.key(tab.id, args);
          return undefined;
        }
        case "input.text": {
          const tab = own(tabId);
          requireActive(tab);
          await session.text(tab.id, args);
          return undefined;
        }
        case "input.release":
          // Blur: allowed on any own tab, active or not, so a late blur never leaves a key held.
          await session.release(own(tabId).id);
          return undefined;
        case "find.start": {
          const tab = own(tabId);
          requireActive(tab);
          return { ...(await session.findStart(tab.id, args.term)) };
        }
        case "find.next": {
          const tab = own(tabId);
          requireActive(tab);
          return { ...(await session.findNext(tab.id)) };
        }
        case "find.prev": {
          const tab = own(tabId);
          requireActive(tab);
          return { ...(await session.findPrev(tab.id)) };
        }
        case "find.clear":
          await session.findClear(own(tabId).id);
          return undefined;
        default:
          throw refuse("unsupported", "unknown op");
      }
    }

    /** @param {any} message */
    async function runCommand(message) {
      if (closed) {
        return;
      }
      try {
        const result = await execute(message);
        if (!closed) {
          sendText(okReply(message.id, result));
        }
      } catch (error) {
        const { code, message: text } = describeError(error);
        if (code === "internal") {
          log(`browser stream: ${message.op} failed (${String(/** @type {Error} */ (error)?.message ?? error).split("\n")[0].slice(0, 200)})`);
        }
        if (!closed) {
          sendText(errorReply(message.id, code, text));
        }
      }
    }

    async function drain() {
      if (draining) {
        return;
      }
      draining = true;
      try {
        for (let next = queue.shift(); next; next = queue.shift()) {
          await next();
        }
      } finally {
        draining = false;
      }
    }

    /** @template T @param {() => Promise<T>} job @returns {Promise<T>} */
    function enqueue(job) {
      return new Promise((resolve, reject) => {
        queue.push(async () => {
          try {
            resolve(await job());
          } catch (error) {
            reject(error);
          }
        });
        void drain();
      });
    }

    // ---- inbound ------------------------------------------------------------------------

    function strike() {
      const now = clock.now();
      totals.strikes += 1;
      strikeTimes = strikeTimes.filter((at) => now - at < limits.strikeWindowMs);
      strikeTimes.push(now);
      if (strikeTimes.length > limits.maxStrikes) {
        drop(CLOSE.policy, "too many invalid messages", true);
      }
    }

    /** @param {unknown} data @param {boolean} [isBinary] */
    function onMessage(data, isBinary = false) {
      if (closed) {
        return;
      }
      const now = clock.now();
      if (now - windowStart >= 1000) {
        windowStart = now;
        windowCount = 0;
      }
      windowCount += 1;
      if (windowCount > limits.maxMessagesPerSecond) {
        drop(CLOSE.policy, "too many messages", true);
        return;
      }
      if (isBinary || !(typeof data === "string" || data instanceof Uint8Array)) {
        strike();
        sendText(errorReply(null, "bad-request", "control messages are text"));
        return;
      }
      const parsed = parseControlMessage(data);
      if (!parsed.ok) {
        strike();
        sendText(errorReply(parsed.id ?? null, parsed.code ?? "bad-request", parsed.message ?? "invalid message"));
        return;
      }
      const message = parsed.message;
      if (message.op === "frame.ack") {
        // An ack names a frame, not a tab to act on: an unknown or foreign tab id is just stale.
        onAck(message.args);
        return;
      }
      if (queue.length >= limits.maxQueuedCommands) {
        sendText(errorReply(message.id, "limit", "too many pending commands"));
        return;
      }
      void enqueue(() => runCommand(message));
    }

    // ---- lifecycle ----------------------------------------------------------------------

    /**
     * Close the socket and free the session. Safe to call many times.
     * @param {number} code @param {string} reason @param {boolean} [terminate] do not wait for the close handshake
     */
    function drop(code, reason, terminate = false) {
      const state = ws.readyState;
      if (state === (ws.OPEN ?? WS_OPEN) || state === (ws.CONNECTING ?? WS_CONNECTING)) {
        try {
          ws.close(code, reason);
        } catch {
          // already closing
        }
        if (terminate) {
          try {
            ws.terminate?.();
          } catch {
            // already gone
          }
        }
      }
      return dispose();
    }

    function dispose() {
      disposing ??= (async () => {
        closed = true;
        clearFlow();
        queue.length = 0;
        active = null;
        connections.delete(connection);
        ws.off?.("message", onMessage);
        try {
          await session?.dispose();
        } catch (error) {
          log(`browser stream: dispose failed (${/** @type {Error} */ (error).message})`);
        }
        tabs.clear();
      })();
      return disposing;
    }

    /** The view is hidden: stop the stream and release input. Tabs stay. */
    function hide() {
      return enqueue(async () => {
        if (closed || hidden) {
          return;
        }
        hidden = true;
        const tab = active;
        clearFlow();
        if (tab) {
          epochCounter += 1;
          tab.epoch = epochCounter;
          await Promise.all([session.stopScreencast(tab.id), session.release(tab.id)]).catch(() => {});
        }
      });
    }

    /** The view is visible again: new epoch, stream on. */
    function show() {
      return enqueue(async () => {
        if (closed || !hidden) {
          return;
        }
        hidden = false;
        if (active) {
          await activate(active);
        }
      });
    }

    const connection = {
      id,
      hide,
      show,
      dispose: () => drop(CLOSE.going, "closed"),
      close: (/** @type {number} */ code, /** @type {string} */ reason) => drop(code, reason),
      stats: () => ({ tabs: tabs.size, activeTabId: active?.id ?? null, hidden, inflight: inflight?.key ?? null, hasPending: pending !== null, consecutiveTimeouts: timeouts, queued: queue.length, closed }),
    };

    try {
      session = engine.openSession(id, onEngineEvent);
    } catch (error) {
      log(`browser stream: session failed (${/** @type {Error} */ (error).message})`);
      closed = true;
      try {
        ws.close(CLOSE.error, "browser unavailable");
      } catch {
        // already closed
      }
      return null;
    }
    ws.on("message", onMessage);
    ws.on("close", () => void dispose());
    ws.on("error", (/** @type {Error} */ error) => {
      log(`browser stream: socket error (${error?.message})`);
      void drop(CLOSE.error, "socket error", true);
    });
    return connection;
  }

  /**
   * Take an admitted socket. Returns the connection, or null after closing the socket (disabled,
   * too many sockets or the engine refused a session).
   * @param {any} ws
   */
  function attach(ws) {
    if (!enabled || stopped || connections.size >= maxSockets) {
      totals.refused += 1;
      try {
        ws.close(CLOSE.retry, enabled && !stopped ? "too many browser connections" : "browser is disabled");
      } catch {
        // already closed
      }
      return null;
    }
    const connection = createConnection(ws);
    if (!connection) {
      totals.refused += 1;
      return null;
    }
    connections.add(connection);
    totals.attached += 1;
    return connection;
  }

  /** @param {number} code @param {string} reason */
  async function closeAll(code, reason) {
    await Promise.all([...connections].map((connection) => connection.close(code, reason)));
  }

  /** Browser turned off: close every socket and tab, close Chromium, refuse new sockets until enable(). */
  async function disable() {
    enabled = false;
    await closeAll(CLOSE.going, "browser is disabled");
    await engine.shutdown?.();
  }

  /** Allow new sockets again. Returns false after shutdown(). */
  function enable() {
    if (stopped) {
      return false;
    }
    enabled = true;
    return true;
  }

  /** Service stops: same as disable(), and enable() no longer works. */
  async function shutdown() {
    stopped = true;
    await disable();
  }

  return {
    attach,
    closeAll,
    disable,
    enable,
    shutdown,
    stats: () => ({ enabled: enabled && !stopped, sockets: connections.size, ...totals }),
  };
}
