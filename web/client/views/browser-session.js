// Browser view session: everything the Browser view does that is not DOM drawing. No DOM, no globals:
// the socket, timers, clock, fetch and frame decoder are injected, so tests run it in Node.
//
// Parts:
//   createFrameTracker   which frame is shown, and whether input coordinates are still valid (epochs)
//   containedRect, mapPointer   client pixels -> page pixels, with the letterbox removed
//   createTouchGesture   scroll or tap from touch events, and the guard against the synthetic mouse events
//   createTextInput, classifyKey   committed text and keys from the hidden keyboard sink, no duplicates
//   raiseKeyboard        phone keyboard refocus (web-terminal commit 8635325)
//   normalizeAddress     address bar text -> a validated top-level web URL
//   createFavoritesStore revisioned favorites CRUD over POST /browser/favorites
//   createBrowserSession socket lifecycle, request/reply, tabs, input, find, frame acks

import {
  MAX_FIND_TERM,
  MAX_TABS_PER_SOCKET,
  MAX_VIEWPORT_HEIGHT,
  MAX_VIEWPORT_WIDTH,
  MAX_WHEEL_DELTA,
  decodeFrame,
  encodeControlMessage,
  parseServerMessage,
} from "../../../shared/browser-stream-core.js";
import { validateWebUrl } from "../../../shared/browser-favorites-core.js";

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// ---------------------------------------------------------------------------------------------
// Frames and coordinates
// ---------------------------------------------------------------------------------------------

/**
 * Tracks the frame on screen. A frame is accepted when it belongs to the active tab, is not older than
 * the shown one and is not older than `minEpoch`. Input is valid only while the shown frame's epoch is
 * current: a resize or a server `stale-epoch` reply moves `minEpoch` past it until a newer frame shows.
 */
export function createFrameTracker() {
  /** @type {string | null} */
  let activeTab = null;
  /** @type {{ tabId: string, epoch: number, seq: number, width: number, height: number } | null} */
  let shown = null;
  let minEpoch = 0;
  return {
    /** @param {string | null} tabId */
    setActive(tabId) {
      if (tabId !== activeTab) {
        activeTab = tabId;
        shown = null;
        minEpoch = 0;
      }
    },
    get activeTab() {
      return activeTab;
    },
    /** @param {{ tabId: string, epoch: number, seq: number }} header */
    accepts(header) {
      if (header.tabId !== activeTab || header.epoch < minEpoch) {
        return false;
      }
      if (shown === null) {
        return true;
      }
      return header.epoch > shown.epoch || (header.epoch === shown.epoch && header.seq > shown.seq);
    },
    /** @param {{ tabId: string, epoch: number, seq: number, width: number, height: number }} header */
    show(header) {
      shown = { tabId: header.tabId, epoch: header.epoch, seq: header.seq, width: header.width, height: header.height };
    },
    /** The page size changed (resize): coordinates of the shown frame no longer map to the page. */
    invalidate() {
      if (shown !== null) {
        minEpoch = Math.max(minEpoch, shown.epoch + 1);
      }
    },
    /** The server refused an input as `stale-epoch`. */
    markStale() {
      this.invalidate();
    },
    /** Epoch to send with a pointer or wheel input, or null while no current frame is shown. */
    inputEpoch() {
      return shown !== null && shown.epoch >= minEpoch ? shown.epoch : null;
    },
    /** Size of the shown frame in page pixels, or null. */
    frameSize() {
      return shown === null ? null : { width: shown.width, height: shown.height };
    },
    get shown() {
      return shown;
    },
  };
}

/**
 * The part of `box` an object-fit: contain image of `frame` size covers.
 * @param {{ left: number, top: number, width: number, height: number }} box
 * @param {{ width: number, height: number }} frame
 */
export function containedRect(box, frame) {
  if (!(box.width > 0 && box.height > 0 && frame.width > 0 && frame.height > 0)) {
    return null;
  }
  const scale = Math.min(box.width / frame.width, box.height / frame.height);
  const width = frame.width * scale;
  const height = frame.height * scale;
  return { left: box.left + (box.width - width) / 2, top: box.top + (box.height - height) / 2, width, height, scale };
}

/**
 * Map a client point to page pixels. The letterbox is removed, the result is rounded and clamped to
 * the page. `inside` is false when the point is in the letterbox.
 * @param {{ left: number, top: number, width: number, height: number }} box rendered box of the image element
 * @param {{ width: number, height: number }} frame page size of the shown frame
 * @returns {{ x: number, y: number, inside: boolean } | null}
 */
export function mapPointer(box, frame, clientX, clientY) {
  const rect = containedRect(box, frame);
  if (rect === null || !Number.isFinite(clientX) || !Number.isFinite(clientY)) {
    return null;
  }
  const rawX = (clientX - rect.left) / rect.scale;
  const rawY = (clientY - rect.top) / rect.scale;
  const inside = rawX >= 0 && rawX <= frame.width && rawY >= 0 && rawY <= frame.height;
  return { x: clamp(Math.round(rawX), 0, frame.width - 1), y: clamp(Math.round(rawY), 0, frame.height - 1), inside };
}

/** Wheel delta in pixels from a DOM wheel event. @param {{ deltaMode?: number, deltaX: number, deltaY: number }} event @param {{ height: number }} page */
export function wheelDelta(event, page) {
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? page.height : 1;
  return { dx: clamp(event.deltaX * unit, -MAX_WHEEL_DELTA, MAX_WHEEL_DELTA), dy: clamp(event.deltaY * unit, -MAX_WHEEL_DELTA, MAX_WHEEL_DELTA) };
}

// ---------------------------------------------------------------------------------------------
// Touch gestures
// ---------------------------------------------------------------------------------------------

/**
 * One finger scrolls the page, a tap without movement taps it once. Two fingers belong to the browser
 * (pinch zoom). After a gesture ends, the mouse events a touch browser makes up are ignored for
 * `mouseGuardMs`, so one tap is never sent twice (touch, then the made-up mousedown/up/click).
 */
export function createTouchGesture({ threshold = 8, mouseGuardMs = 500, now = Date.now } = {}) {
  /** @type {{ id: number, startX: number, startY: number, lastX: number, lastY: number, moved: boolean } | null} */
  let touch = null;
  let multi = false;
  let lastEnd = Number.NEGATIVE_INFINITY;
  return {
    /** @param {{ id: number, x: number, y: number, count: number }} point count = fingers on the screen */
    start({ id, x, y, count }) {
      if (count !== 1) {
        multi = true;
        touch = null;
        return;
      }
      multi = false;
      touch = { id, startX: x, startY: y, lastX: x, lastY: y, moved: false };
    },
    /** @returns {{ dx: number, dy: number } | null} scroll delta for the page */
    move({ x, y, count }) {
      if (count !== 1) {
        multi = true;
        touch = null;
        return null;
      }
      if (touch === null) {
        return null;
      }
      if (!touch.moved && Math.abs(x - touch.startX) <= threshold && Math.abs(y - touch.startY) <= threshold) {
        return null;
      }
      // The first delta covers the distance from the start, so the threshold costs no scroll distance.
      const from = touch.moved ? { x: touch.lastX, y: touch.lastY } : { x: touch.startX, y: touch.startY };
      touch.moved = true;
      touch.lastX = x;
      touch.lastY = y;
      return { dx: from.x - x, dy: from.y - y };
    },
    /** @param {{ x: number, y: number, remaining: number }} point remaining = fingers still on the screen */
    end({ x, y, remaining }) {
      if (remaining > 0) {
        return { tap: false };
      }
      const wasTap = touch !== null && !touch.moved && !multi;
      touch = null;
      multi = false;
      lastEnd = now();
      return wasTap ? { tap: true, x, y } : { tap: false };
    },
    cancel() {
      touch = null;
      multi = false;
      lastEnd = now();
    },
    /** True for a mouse event right after a touch gesture. */
    ignoreMouse() {
      return now() - lastEnd < mouseGuardMs;
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Keyboard sink
// ---------------------------------------------------------------------------------------------

const NAMED_KEYS = new Set(["Enter", "Backspace", "Delete", "Tab", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown", "Insert"]);

/** Modifier bit mask of the control protocol: alt 1, ctrl 2, meta 4, shift 8. @param {{ altKey?: boolean, ctrlKey?: boolean, metaKey?: boolean, shiftKey?: boolean }} event */
export const modifierMask = (event) => (event.altKey ? 1 : 0) | (event.ctrlKey ? 2 : 0) | (event.metaKey ? 4 : 0) | (event.shiftKey ? 8 : 0);

/**
 * Decide what a keydown on the sink means.
 *  - key:    send as a key press (named keys, function keys, ctrl/meta shortcuts)
 *  - text:   a printable character: leave it to the textarea so the `input` event sends it once
 *  - ignore: IME in progress, dead keys, bare modifiers
 * @param {{ key: string, code?: string, keyCode?: number, isComposing?: boolean, altKey?: boolean, ctrlKey?: boolean, metaKey?: boolean, shiftKey?: boolean }} event
 */
export function classifyKey(event) {
  const key = event.key;
  if (event.isComposing || event.keyCode === 229 || key === "Process" || key === "Dead" || key === "Unidentified" || typeof key !== "string" || key === "") {
    return { kind: "ignore" };
  }
  const press = { kind: "key", key, code: (event.code ?? "").slice(0, 32), modifiers: modifierMask(event) };
  if (NAMED_KEYS.has(key) || /^F\d{1,2}$/u.test(key)) {
    return press;
  }
  if (Array.from(key).length === 1) {
    return event.ctrlKey || event.metaKey ? press : { kind: "text" };
  }
  return { kind: "ignore" };
}

/**
 * Committed text from the keyboard sink, each commit sent once.
 * Some browsers fire a final `input` after `compositionend` with the same text: that one is dropped.
 * @param {{ send: (text: string) => void, now?: () => number, dedupMs?: number }} options
 */
export function createTextInput({ send, now = Date.now, dedupMs = 100 }) {
  let composing = false;
  /** @type {{ text: string, at: number } | null} */
  let lastCommit = null;
  const commit = (text) => {
    if (text !== "") {
      send(text);
    }
  };
  return {
    get composing() {
      return composing;
    },
    compositionStart() {
      composing = true;
    },
    /** @param {string} data the committed composition text */
    compositionEnd(data) {
      composing = false;
      if (typeof data === "string" && data !== "") {
        lastCommit = { text: data, at: now() };
        commit(data);
      }
    },
    /**
     * @param {{ value: string, isComposing?: boolean }} event the sink's value
     * @returns {boolean} true when the sink value was consumed (the caller clears it)
     */
    input({ value, isComposing = false }) {
      if (composing || isComposing) {
        return false;
      }
      if (lastCommit !== null) {
        const duplicate = lastCommit.text === value && now() - lastCommit.at <= dedupMs;
        lastCommit = null;
        if (duplicate) {
          return true;
        }
      }
      if (value === "") {
        return false;
      }
      commit(value);
      return true;
    },
    /** `beforeinput` on soft keyboards that send no usable keydown. @returns {string | null} the key to press */
    beforeInput({ inputType, isComposing = false }) {
      if (composing || isComposing) {
        return null;
      }
      if (inputType === "deleteContentBackward") {
        return "Backspace";
      }
      if (inputType === "insertLineBreak" || inputType === "insertParagraph") {
        return "Enter";
      }
      return null;
    },
  };
}

/**
 * Raise the phone keyboard from a tap. Blur an already focused sink first (a focused sink does not
 * raise the keyboard again), then focus without scrolling. Call it synchronously inside the tap's own
 * event handler: iOS ignores focus() after any asynchronous step.
 * @param {{ blur: () => void, focus: (options?: { preventScroll?: boolean }) => void }} sink
 * @param {unknown} activeElement
 */
export function raiseKeyboard(sink, activeElement) {
  if (activeElement === sink) {
    sink.blur();
  }
  sink.focus({ preventScroll: true });
}

// ---------------------------------------------------------------------------------------------
// Address bar
// ---------------------------------------------------------------------------------------------

const ADDRESS_MESSAGES = Object.freeze({
  "url-empty": "Enter a web address.",
  "url-scheme": "Only http and https addresses open here.",
  "url-credentials": "Addresses with a user name or password are not allowed.",
  "url-too-long": "That address is too long.",
  "url-characters": "That address has spaces or control characters.",
  "url-invalid": "That is not a valid web address.",
  "url-type": "Enter a web address.",
});

/**
 * Address bar text to a canonical web URL. A bare host gets https://. Query and fragment are kept.
 * @param {unknown} input
 * @returns {{ ok: true, url: string } | { ok: false, message: string }}
 */
export function normalizeAddress(input) {
  if (typeof input !== "string") {
    return { ok: false, message: ADDRESS_MESSAGES["url-type"] };
  }
  let text = input.trim();
  // "host:3000" is a host and port, "javascript:x" and "file:///x" are schemes.
  if (text !== "" && !/^[a-z][a-z0-9+.-]*:\/\//iu.test(text) && !/^[a-z][a-z0-9+.-]*:(?!\d)/iu.test(text)) {
    text = `https://${text}`;
  }
  const checked = validateWebUrl(text);
  if (checked.ok) {
    return { ok: true, url: /** @type {string} */ (checked.value) };
  }
  return { ok: false, message: ADDRESS_MESSAGES[/** @type {keyof typeof ADDRESS_MESSAGES} */ (checked.code)] ?? ADDRESS_MESSAGES["url-invalid"] };
}

/** A tab with no page yet. @param {{ url?: string } | null | undefined} tab */
export const isBlankTab = (tab) => !tab || tab.url === "" || tab.url === "about:blank";

// ---------------------------------------------------------------------------------------------
// Favorites
// ---------------------------------------------------------------------------------------------

/**
 * Favorites client for POST /browser/favorites. The server is the single writer: every change carries the
 * revision it is based on and the committed list comes back. A conflict reply carries the latest list,
 * which replaces the local one. The list is held in memory only, never in storage.
 *
 * state: { status: "idle" | "loading" | "ready" | "error", list, revision, message }
 * @param {{ fetch: typeof fetch, url?: string, onChange?: (state: any) => void }} options
 */
export function createFavoritesStore({ fetch: request, url = "/browser/favorites", onChange = () => {} }) {
  const state = { status: "idle", list: [], revision: "", message: "" };
  let disposed = false;
  let queue = Promise.resolve();
  const publish = () => {
    if (!disposed) {
      onChange({ ...state, list: state.list.map((entry) => ({ ...entry })) });
    }
  };

  /** @param {Record<string, unknown>} body */
  async function post(body) {
    let response;
    try {
      response = await request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin" });
    } catch {
      return { ok: false, code: "network", message: "Favorites are unreachable." };
    }
    let data;
    try {
      data = await response.json();
    } catch {
      return { ok: false, code: "bad-response", message: `Favorites reply was not understood (${response.status}).` };
    }
    if (data === null || typeof data !== "object") {
      return { ok: false, code: "bad-response", message: "Favorites reply was not understood." };
    }
    return data;
  }

  /** @param {any} data */
  function apply(data) {
    if (Array.isArray(data.list) && typeof data.revision === "string") {
      state.list = data.list.filter((entry) => entry && typeof entry.id === "string" && typeof entry.name === "string" && typeof entry.url === "string").map(({ id, name, url: href }) => ({ id, name, url: href }));
      state.revision = data.revision;
    }
  }

  /** Run one operation. Operations run one at a time so each one uses the revision the last one returned. */
  function run(op, args, { mutates }) {
    const job = queue.then(async () => {
      if (disposed) {
        return { ok: false, code: "disposed", message: "closed" };
      }
      if (!mutates) {
        state.status = "loading";
        publish();
      }
      const data = await post({ op, ...(mutates ? { revision: state.revision } : {}), ...(args === undefined ? {} : { args }) });
      if (disposed) {
        return { ok: false, code: "disposed", message: "closed" };
      }
      apply(data);
      if (data.ok === true) {
        state.status = "ready";
        state.message = "";
      } else if (data.code === "conflict") {
        state.status = "ready";
        state.message = "Favorites changed elsewhere. The list is reloaded: review it and try again.";
      } else if (Array.isArray(data.list)) {
        state.status = "ready";
        state.message = String(data.message ?? "The change was refused.").slice(0, 200);
      } else {
        state.status = "error";
        state.message = String(data.message ?? "Favorites are unavailable.").slice(0, 200);
      }
      publish();
      return data;
    });
    queue = job.then(() => undefined, () => undefined);
    return job;
  }

  return {
    get state() {
      return { ...state, list: state.list.map((entry) => ({ ...entry })) };
    },
    load: () => run("list", undefined, { mutates: false }),
    add: (name, href) => run("add", { name, url: href }, { mutates: true }),
    update: (id, patch) => run("update", { id, ...patch }, { mutates: true }),
    remove: (id) => run("delete", { id }, { mutates: true }),
    reorder: (ids) => run("reorder", { ids }, { mutates: true }),
    /** Move one favorite by `delta` places (-1 earlier, +1 later). */
    move(id, delta) {
      const ids = state.list.map((entry) => entry.id);
      const from = ids.indexOf(id);
      const to = from + delta;
      if (from < 0 || to < 0 || to >= ids.length) {
        return Promise.resolve({ ok: false, code: "bad-reorder", message: "cannot move there" });
      }
      ids.splice(to, 0, ids.splice(from, 1)[0]);
      return run("reorder", { ids }, { mutates: true });
    },
    find: (id) => state.list.find((entry) => entry.id === id) ?? null,
    dispose() {
      disposed = true;
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Session
// ---------------------------------------------------------------------------------------------

const NO_RETRY_CLOSE_CODES = new Set([1003, 1008, 4401, 4403]);
const MAX_ATTEMPTS = 5;
const MAX_PENDING = 256;
const SCROLL_FLUSH_MS = 16;
const STALE_ACK_CODES = new Set(["stale-epoch"]);

/**
 * @typedef {{ tabId: string, url: string, title: string, loading: boolean, canGoBack: boolean, canGoForward: boolean }} TabState
 * @typedef {{ decode: (jpeg: Uint8Array, header: any) => Promise<{ close?: () => void }>, draw: (image: any, header: any) => void, clear?: () => void }} Renderer
 */

/**
 * Socket lifecycle, request/reply, tabs, input and frame flow for one Browser view.
 *
 * Frames: the server sends one frame at a time. A frame is decoded (one decode at a time, a newer frame
 * replaces a waiting one), drawn, then acknowledged with `frame.ack`. A frame that is stale, from another
 * tab, or fails to decode is acknowledged too (the server ignores an unknown key) so its slot is free.
 *
 * @param {object} options
 * @param {string} options.url ws(s) URL of /browser/ws
 * @param {(url: string) => any} options.createSocket returns a WebSocket-like object
 * @param {Renderer} options.renderer
 * @param {(fn: () => void, ms: number) => any} [options.setTimer]
 * @param {(handle: any) => void} [options.clearTimer]
 * @param {() => number} [options.now]
 * @param {(snapshot: any) => void} [options.onChange]
 * @param {number} [options.requestTimeoutMs]
 */
export function createBrowserSession(options) {
  const {
    url,
    createSocket,
    renderer,
    setTimer = (fn, ms) => setTimeout(fn, ms),
    clearTimer = (handle) => clearTimeout(handle),
    onChange = () => {},
    requestTimeoutMs = 10_000,
  } = options;

  const frames = createFrameTracker();
  const snapshotState = {
    status: "idle", // idle | connecting | open | reconnecting | cancelled | closed | disposed
    attempt: 0,
    notice: "",
    /** @type {TabState[]} */
    tabs: [],
    activeTabId: /** @type {string | null} */ (null),
    find: { open: false, term: "", count: 0, active: 0 },
    frameReady: false,
  };

  let socket = null;
  let socketId = 0;
  let disposed = false;
  let nextRequest = 1;
  let reconnectTimer = null;
  let scrollTimer = null;
  let initialUrl = null;
  let firstNotice = "";
  let lastUrl = null;
  let viewport = null;
  const sentViewport = new Map();
  /** @type {Map<string, { resolve: (value: any) => void, reject: (error: Error) => void, timer: any }>} */
  const pending = new Map();
  let scrollAcc = null;
  const held = { buttons: new Set(), keys: new Set() };

  // frame pipeline
  let decoding = false;
  let waiting = null;
  let frameGeneration = 0;

  const emit = () => {
    if (!disposed) {
      onChange(snapshot());
    }
  };
  const snapshot = () => ({
    ...snapshotState,
    tabs: snapshotState.tabs.map((tab) => ({ ...tab })),
    find: { ...snapshotState.find },
    activeTab: snapshotState.tabs.find((tab) => tab.tabId === snapshotState.activeTabId) ?? null,
    canOpenTab: snapshotState.tabs.length < MAX_TABS_PER_SOCKET,
  });
  const setNotice = (text) => {
    snapshotState.notice = String(text ?? "").slice(0, 200);
  };

  // ---- requests

  function fail(error) {
    return error instanceof Error ? error : new Error(String(error));
  }

  /** Send one control message. Resolves with the reply result, rejects with `Error` (`code` set). */
  function request(op, tabId, args, { reply = true } = {}) {
    if (disposed || socket === null || socket.readyState !== 1) {
      return Promise.reject(Object.assign(new Error("not connected"), { code: "unavailable" }));
    }
    if (pending.size >= MAX_PENDING) {
      return Promise.reject(Object.assign(new Error("too many requests"), { code: "limit" }));
    }
    const id = `c${(nextRequest++).toString(36)}`;
    let text;
    try {
      text = encodeControlMessage({ id, op, tabId, args });
    } catch (error) {
      return Promise.reject(Object.assign(fail(error), { code: "bad-request" }));
    }
    if (!reply) {
      try {
        socket.send(text);
        return Promise.resolve({});
      } catch (error) {
        return Promise.reject(Object.assign(fail(error), { code: "unavailable" }));
      }
    }
    return new Promise((resolve, reject) => {
      const timer = setTimer(() => {
        pending.delete(id);
        reject(Object.assign(new Error("request timed out"), { code: "timeout" }));
      }, requestTimeoutMs);
      pending.set(id, { resolve, reject, timer });
      try {
        socket.send(text);
      } catch (error) {
        clearTimer(timer);
        pending.delete(id);
        reject(Object.assign(fail(error), { code: "unavailable" }));
      }
    });
  }

  /** Input is fire and forget: a failure only matters when it says the frame is stale. A frame ack gets no reply. */
  function input(op, tabId, args) {
    request(op, tabId, args, { reply: op !== "frame.ack" }).catch((error) => {
      if (STALE_ACK_CODES.has(error?.code)) {
        frames.markStale();
        snapshotState.frameReady = false;
        emit();
      }
    });
  }

  function rejectPending(message, code) {
    for (const [id, waiter] of pending) {
      pending.delete(id);
      clearTimer(waiter.timer);
      waiter.reject(Object.assign(new Error(message), { code }));
    }
  }

  // ---- connection

  function connect() {
    if (disposed) {
      return;
    }
    clearTimer(reconnectTimer);
    reconnectTimer = null;
    snapshotState.status = snapshotState.attempt === 0 ? "connecting" : "reconnecting";
    emit();
    const id = ++socketId;
    let ws;
    try {
      ws = createSocket(url);
    } catch (error) {
      onClose(id, 1006, String(error?.message ?? "cannot connect"));
      return;
    }
    socket = ws;
    ws.binaryType = "arraybuffer";
    ws.onopen = () => {
      if (disposed || id !== socketId) {
        return;
      }
      snapshotState.status = "open";
      snapshotState.attempt = 0;
      setNotice(firstNotice);
      firstNotice = "";
      // A new socket starts with no tabs: open one, on the last page when there was one.
      const target = lastUrl ?? initialUrl;
      snapshotState.tabs = [];
      snapshotState.activeTabId = null;
      frames.setActive(null);
      sentViewport.clear();
      emit();
      openTab(target ?? undefined).catch(() => {});
    };
    ws.onmessage = (event) => {
      if (!disposed && id === socketId) {
        onMessage(event.data);
      }
    };
    ws.onerror = () => {};
    ws.onclose = (event) => onClose(id, event?.code ?? 1006, event?.reason ?? "");
  }

  function onClose(id, code, reason) {
    if (disposed || id !== socketId) {
      return;
    }
    socket = null;
    releaseLocal();
    rejectPending("connection closed", "unavailable");
    resetFrames();
    snapshotState.frameReady = false;
    if (snapshotState.status === "cancelled") {
      emit();
      return;
    }
    const reasonText = String(reason ?? "").replace(/[\p{Cc}]/gu, "").slice(0, 120);
    if (NO_RETRY_CLOSE_CODES.has(code) || snapshotState.attempt >= MAX_ATTEMPTS) {
      snapshotState.status = "closed";
      setNotice(reasonText || (NO_RETRY_CLOSE_CODES.has(code) ? "The browser service refused this connection." : "The browser service is not reachable."));
      emit();
      return;
    }
    snapshotState.attempt += 1;
    snapshotState.status = "reconnecting";
    setNotice(reasonText || "Browser connection lost. Reconnecting…");
    const delay = Math.min(500 * 2 ** (snapshotState.attempt - 1), 8000);
    reconnectTimer = setTimer(() => {
      reconnectTimer = null;
      connect();
    }, delay);
    emit();
  }

  function resetFrames() {
    frameGeneration += 1;
    waiting = null;
    renderer.clear?.();
  }

  // ---- messages

  function onMessage(data) {
    if (typeof data === "string") {
      handleText(data);
      return;
    }
    handleFrame(data);
  }

  function handleText(text) {
    const message = parseServerMessage(text);
    if (!message.ok) {
      return;
    }
    if (message.kind === "reply") {
      const waiter = message.id === null ? undefined : pending.get(message.id);
      if (!waiter) {
        return;
      }
      pending.delete(message.id);
      clearTimer(waiter.timer);
      if (message.success) {
        waiter.resolve(message.result ?? {});
      } else {
        waiter.reject(Object.assign(new Error(message.error.message), { code: message.error.code }));
      }
      return;
    }
    const data = message.data;
    if (message.ev === "tab.state") {
      applyTabState(data);
    } else if (message.ev === "tab.closed") {
      removeTab(data.tabId);
    } else if (message.ev === "find.result") {
      if (data.tabId === snapshotState.activeTabId) {
        snapshotState.find.count = Number(data.count) || 0;
        snapshotState.find.active = Number(data.active) || 0;
        emit();
      }
    } else if (message.ev === "status") {
      setNotice(data.message);
      emit();
    }
  }

  function applyTabState(state) {
    const index = snapshotState.tabs.findIndex((tab) => tab.tabId === state.tabId);
    if (index < 0) {
      if (snapshotState.tabs.length >= MAX_TABS_PER_SOCKET) {
        return;
      }
      snapshotState.tabs.push({ ...state });
      // A tab we did not hear about is a popup, or the tab we just asked for: show it.
      activate(state.tabId);
    } else {
      const previous = snapshotState.tabs[index];
      snapshotState.tabs[index] = { ...state };
      if (previous.url !== state.url && state.tabId === snapshotState.activeTabId) {
        clearFindLocal();
      }
    }
    if (state.tabId === snapshotState.activeTabId && !isBlankTab(state) && state.url !== "") {
      lastUrl = state.url;
    }
    emit();
  }

  function removeTab(tabId) {
    const index = snapshotState.tabs.findIndex((tab) => tab.tabId === tabId);
    if (index < 0) {
      return;
    }
    snapshotState.tabs.splice(index, 1);
    sentViewport.delete(tabId);
    if (snapshotState.activeTabId === tabId) {
      const next = snapshotState.tabs[Math.min(index, snapshotState.tabs.length - 1)] ?? null;
      snapshotState.activeTabId = null;
      frames.setActive(null);
      resetFrames();
      snapshotState.frameReady = false;
      clearFindLocal();
      if (next) {
        activate(next.tabId);
      }
    }
    emit();
  }

  /** Make a tab the active one locally and tell the server (once). */
  function activate(tabId, { remote = true } = {}) {
    if (snapshotState.activeTabId === tabId) {
      return;
    }
    const previous = snapshotState.activeTabId;
    releaseHeld(previous);
    if (previous !== null && snapshotState.find.open) {
      input("find.clear", previous, undefined);
    }
    snapshotState.activeTabId = tabId;
    frames.setActive(tabId);
    resetFrames();
    snapshotState.frameReady = false;
    clearFindLocal();
    if (remote) {
      input("tab.select", tabId, undefined);
    }
    syncViewport();
  }

  function clearFindLocal() {
    snapshotState.find = { open: false, term: "", count: 0, active: 0 };
  }

  // ---- frames

  function handleFrame(data) {
    const parsed = decodeFrame(data);
    if (!parsed.ok) {
      return;
    }
    if (!frames.accepts(parsed.header)) {
      ack(parsed.header);
      return;
    }
    waiting = parsed; // a newer frame replaces a waiting one; the server sent only one, so nothing is lost
    pump();
  }

  async function pump() {
    if (decoding || waiting === null || disposed) {
      return;
    }
    const { header, jpeg } = waiting;
    waiting = null;
    decoding = true;
    const generation = frameGeneration;
    let image = null;
    try {
      image = await renderer.decode(jpeg, header);
    } catch {
      image = null;
    }
    decoding = false;
    if (disposed) {
      image?.close?.();
      return;
    }
    if (image !== null && generation === frameGeneration && frames.accepts(header)) {
      try {
        renderer.draw(image, header);
        frames.show(header);
        snapshotState.frameReady = true;
        emit();
      } finally {
        image.close?.();
      }
    } else {
      image?.close?.();
    }
    ack(header);
    if (waiting !== null) {
      pump();
    }
  }

  function ack(header) {
    input("frame.ack", undefined, { tabId: header.tabId, epoch: header.epoch, seq: header.seq });
  }

  // ---- viewport

  function syncViewport() {
    const tabId = snapshotState.activeTabId;
    if (viewport === null || tabId === null || socket === null) {
      return;
    }
    const key = `${viewport.width}x${viewport.height}`;
    if (sentViewport.get(tabId) === key) {
      return;
    }
    sentViewport.set(tabId, key);
    frames.invalidate();
    snapshotState.frameReady = false;
    input("view.resize", tabId, { width: viewport.width, height: viewport.height });
  }

  // ---- input helpers

  function releaseHeld(tabId) {
    if ((held.buttons.size > 0 || held.keys.size > 0) && tabId) {
      input("input.release", tabId, undefined);
    }
    releaseLocal();
  }

  function releaseLocal() {
    held.buttons.clear();
    held.keys.clear();
    scrollAcc = null;
    clearTimer(scrollTimer);
    scrollTimer = null;
  }

  function flushScroll() {
    scrollTimer = null;
    const acc = scrollAcc;
    scrollAcc = null;
    const tabId = snapshotState.activeTabId;
    const epoch = frames.inputEpoch();
    if (acc === null || tabId === null || epoch === null) {
      return;
    }
    input("input.wheel", tabId, { epoch, x: acc.x, y: acc.y, dx: clamp(acc.dx, -MAX_WHEEL_DELTA, MAX_WHEEL_DELTA), dy: clamp(acc.dy, -MAX_WHEEL_DELTA, MAX_WHEEL_DELTA), modifiers: 0 });
  }

  function openTab(target) {
    if (snapshotState.tabs.length >= MAX_TABS_PER_SOCKET) {
      setNotice(`At most ${MAX_TABS_PER_SOCKET} tabs.`);
      emit();
      return Promise.resolve(null);
    }
    return request("tab.open", undefined, target === undefined ? undefined : { url: target }).then(
      (result) => {
        if (typeof result?.tabId === "string" && /^[A-Za-z0-9_-]{1,64}$/u.test(result.tabId) && !disposed) {
          if (!snapshotState.tabs.some((tab) => tab.tabId === result.tabId)) {
            snapshotState.tabs.push({ tabId: result.tabId, url: target ?? "", title: "", loading: target !== undefined, canGoBack: false, canGoForward: false });
          }
          activate(result.tabId);
          emit();
          return result.tabId;
        }
        return null;
      },
      (error) => {
        setNotice(errorText(error));
        emit();
        return null;
      },
    );
  }

  function errorText(error) {
    const code = error?.code;
    if (code === "blocked-url") {
      return "That address is blocked by the browser's network policy.";
    }
    if (code === "limit") {
      return `At most ${MAX_TABS_PER_SOCKET} tabs.`;
    }
    if (code === "unavailable") {
      return "The browser is unavailable. Retry in a moment.";
    }
    return String(error?.message ?? "The browser refused the request.").slice(0, 200);
  }

  const withTab = (fn) => {
    const tabId = snapshotState.activeTabId;
    return tabId === null ? Promise.resolve(null) : fn(tabId);
  };

  return {
    snapshot,
    frames,

    /** Connect. `target` is opened in the first tab (and after a reconnect, the last page replaces it). `startNotice` shows once the socket opens. */
    start(target, startNotice = "") {
      if (disposed || socket !== null) {
        return;
      }
      initialUrl = target ?? null;
      firstNotice = String(startNotice ?? "");
      snapshotState.attempt = 0;
      connect();
    },
    /** Stop connecting or reconnecting and close the socket. */
    cancel() {
      if (disposed) {
        return;
      }
      clearTimer(reconnectTimer);
      reconnectTimer = null;
      snapshotState.status = "cancelled";
      setNotice("Connection cancelled.");
      const current = socket;
      socket = null;
      socketId += 1;
      rejectPending("cancelled", "cancelled");
      releaseLocal();
      resetFrames();
      snapshotState.frameReady = false;
      try {
        current?.close(1000, "cancelled");
      } catch {
        // already closed
      }
      emit();
    },
    /** Connect again after a cancel or a failure. */
    retry() {
      if (disposed || (socket !== null && socket.readyState <= 1)) {
        return;
      }
      clearTimer(reconnectTimer);
      reconnectTimer = null;
      snapshotState.attempt = 0;
      setNotice("");
      connect();
    },

    openTab: (target) => openTab(target),
    closeTab: (tabId) => {
      input("tab.close", tabId, undefined);
    },
    selectTab(tabId) {
      if (snapshotState.tabs.some((tab) => tab.tabId === tabId)) {
        activate(tabId);
        emit();
      }
    },
    /** Open an address in the active tab, or in a new tab when there is none. */
    navigate(address) {
      const checked = normalizeAddress(address);
      if (checked.ok === false) {
        setNotice(checked.message);
        emit();
        return Promise.resolve(false);
      }
      setNotice("");
      lastUrl = checked.url;
      const tabId = snapshotState.activeTabId;
      if (tabId === null) {
        return openTab(checked.url).then((id) => id !== null);
      }
      return request("nav.goto", tabId, { url: checked.url }).then(
        () => true,
        (error) => {
          setNotice(errorText(error));
          emit();
          return false;
        },
      );
    },
    back: () => withTab((tabId) => request("nav.back", tabId).catch(() => null)),
    forward: () => withTab((tabId) => request("nav.forward", tabId).catch(() => null)),
    reload: () => withTab((tabId) => request("nav.reload", tabId).catch(() => null)),

    /** Page size in CSS pixels, from the stage. Clamped to the protocol maximum. */
    setViewport(width, height) {
      const w = clamp(Math.floor(width), 1, MAX_VIEWPORT_WIDTH);
      const h = clamp(Math.floor(height), 1, MAX_VIEWPORT_HEIGHT);
      if (!Number.isFinite(w) || !Number.isFinite(h)) {
        return;
      }
      viewport = { width: w, height: h };
      syncViewport();
      emit();
    },

    // ---- pointer, wheel, keys, text. Each returns false when it was not sent.
    /** @param {"down" | "up" | "move"} type */
    pointer(type, x, y, { button = "left", clickCount = 1, modifiers = 0 } = {}) {
      const tabId = snapshotState.activeTabId;
      const epoch = frames.inputEpoch();
      if (tabId === null || epoch === null || socket === null) {
        return false;
      }
      if (type === "down") {
        held.buttons.add(button);
      } else if (type === "up") {
        held.buttons.delete(button);
      }
      input("input.pointer", tabId, { epoch, type, x, y, button, clickCount, modifiers });
      return true;
    },
    /** A tap: press and release at one point. */
    tap(x, y) {
      return this.pointer("down", x, y) && this.pointer("up", x, y);
    },
    /** Scroll by (dx, dy) page pixels at (x, y). Deltas of one 16 ms window are sent as one wheel input. */
    scroll(x, y, dx, dy) {
      if (snapshotState.activeTabId === null || frames.inputEpoch() === null) {
        return false;
      }
      scrollAcc = scrollAcc === null ? { x, y, dx, dy } : { x, y, dx: scrollAcc.dx + dx, dy: scrollAcc.dy + dy };
      scrollTimer ??= setTimer(flushScroll, SCROLL_FLUSH_MS);
      return true;
    },
    key(type, key, code = "", modifiers = 0) {
      const tabId = snapshotState.activeTabId;
      if (tabId === null || socket === null) {
        return false;
      }
      if (type === "down") {
        held.keys.add(key);
      } else {
        held.keys.delete(key);
      }
      input("input.key", tabId, { type, key, code, modifiers });
      return true;
    },
    /** A key press: down then up. */
    press(key, code = "", modifiers = 0) {
      return this.key("down", key, code, modifiers) && this.key("up", key, code, modifiers);
    },
    text(text) {
      const tabId = snapshotState.activeTabId;
      if (tabId === null || socket === null || typeof text !== "string" || text === "") {
        return false;
      }
      input("input.text", tabId, { text: text.slice(0, 4096) });
      return true;
    },
    /** Release held buttons and keys: blur, tab switch, hide. */
    release() {
      releaseHeld(snapshotState.activeTabId);
    },

    // ---- find
    findStart(term) {
      const tabId = snapshotState.activeTabId;
      const clean = String(term ?? "").slice(0, MAX_FIND_TERM);
      if (tabId === null || clean === "") {
        return this.findClear();
      }
      snapshotState.find = { open: true, term: clean, count: 0, active: 0 };
      input("find.start", tabId, { term: clean });
      emit();
    },
    findNext() {
      if (snapshotState.activeTabId !== null && snapshotState.find.term !== "") {
        input("find.next", snapshotState.activeTabId, undefined);
      }
    },
    findPrev() {
      if (snapshotState.activeTabId !== null && snapshotState.find.term !== "") {
        input("find.prev", snapshotState.activeTabId, undefined);
      }
    },
    findOpen() {
      snapshotState.find.open = true;
      emit();
    },
    findClear() {
      if (snapshotState.activeTabId !== null && (snapshotState.find.term !== "" || snapshotState.find.open)) {
        input("find.clear", snapshotState.activeTabId, undefined);
      }
      snapshotState.find = { open: false, term: "", count: 0, active: 0 };
      emit();
    },

    /** Close the socket and every timer. No callback runs afterwards. */
    dispose() {
      if (disposed) {
        return;
      }
      try {
        releaseHeld(snapshotState.activeTabId);
      } catch {
        // the socket may be gone
      }
      disposed = true;
      clearTimer(reconnectTimer);
      reconnectTimer = null;
      clearTimer(scrollTimer);
      scrollTimer = null;
      rejectPending("closed", "disposed");
      waiting = null;
      frameGeneration += 1;
      socketId += 1;
      const current = socket;
      socket = null;
      if (current) {
        current.onopen = current.onmessage = current.onclose = current.onerror = null;
        try {
          current.close(1000, "view closed");
        } catch {
          // already closed
        }
      }
      snapshotState.status = "disposed";
    },
  };
}
