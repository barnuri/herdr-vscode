// Browser view: a streamed Chromium tab set. The page runs in a server-side Chromium and arrives as JPEG
// frames on /browser/ws. This file draws the controls and wires DOM events to browser-session.js,
// which holds the frame, input and connection logic. Nothing is stored in the browser (no localStorage,
// no settings snapshot): favorites live on the server and are fetched through POST /browser/favorites.
import { iconButton } from "../icons.js";
import { confirmAction } from "./dialog.js";
import {
  classifyKey,
  containedRect,
  createBrowserSession,
  createFavoritesStore,
  createTextInput,
  createTouchGesture,
  isBlankTab,
  mapPointer,
  modifierMask,
  raiseKeyboard,
  wheelDelta,
} from "./browser-session.js";

const RESIZE_DEBOUNCE_MS = 150;
const HOVER_MOVE_MS = 40;
const MOUSE_BUTTONS = ["left", "middle", "right"];

/** @param {string} tag @param {Record<string, any>} [props] @param {Array<Node | string>} [children] */
function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === "class") {
      node.className = value;
    } else if (key === "text") {
      node.textContent = value;
    } else if (value === true) {
      node.setAttribute(key, "");
    } else if (value !== false && value !== null && value !== undefined) {
      node.setAttribute(key, String(value));
    }
  }
  node.append(...children);
  return node;
}

/** @param {string} name @param {string} label @param {string} className */
function button(name, label, className = "browser-icon-button") {
  return iconButton(name, label, { className });
}

/** @param {string} label @param {string} className */
function textButton(label, className = "") {
  return el("button", { type: "button", class: className, text: label });
}

/** @param {string} url */
function hostLabel(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

/** Frame decoder and canvas painter. The decoded image is closed by the session as soon as it is drawn. */
function createCanvasRenderer(canvas) {
  const context = canvas.getContext("2d");
  return {
    async decode(jpeg) {
      const blob = new Blob([jpeg], { type: "image/jpeg" });
      if (typeof createImageBitmap === "function") {
        return createImageBitmap(blob);
      }
      const url = URL.createObjectURL(blob);
      const image = new Image();
      try {
        image.src = url;
        await image.decode();
      } catch (error) {
        URL.revokeObjectURL(url);
        throw error;
      }
      return { image, close: () => URL.revokeObjectURL(url) };
    },
    draw(decoded, header) {
      if (canvas.width !== header.width || canvas.height !== header.height) {
        canvas.width = header.width;
        canvas.height = header.height;
      }
      context?.drawImage(decoded.image ?? decoded, 0, 0, header.width, header.height);
    },
    clear() {
      context?.clearRect(0, 0, canvas.width, canvas.height);
    },
  };
}

/**
 * Mount the Browser view and return its disposer.
 * @param {{ container: HTMLElement, favoriteId?: string | null, onTitle?: (title: string) => void }} context
 *   favoriteId: a favorite to open in the first tab (an unknown ID shows a notice and leaves the tab blank)
 * @returns {() => void}
 */
export function browserView({ container, favoriteId = null, onTitle = () => {} }) {
  let disposed = false;
  let lastStatus = "idle";
  let lastTabKey = "";
  let lastAddressKey = "";
  let addressDirty = false;
  let favoritesOpen = false;
  let editingId = null;
  let favoritesState = { status: "idle", list: [], revision: "", message: "" };
  let hoverAt = 0;
  let resizeTimer = null;
  let dragListeners = null;

  container.replaceChildren();
  container.className = "browser-view";

  // ---- DOM
  const tabStrip = el("div", { class: "browser-tabs", role: "tablist", "aria-label": "Browser tabs" });
  const back = button("key-left", "Go back");
  const forward = button("key-right", "Go forward");
  const reload = button("refresh", "Reload page");
  const address = el("input", { type: "url", inputmode: "url", autocomplete: "off", spellcheck: "false", autocapitalize: "none", "aria-label": "Web address", placeholder: "Enter a web address" });
  const go = el("button", { type: "submit", text: "Go" });
  const form = el("form", { class: "browser-address" }, [address, go]);
  const findToggle = button("search", "Find in page");
  const favoritesToggle = button("globe", "Favorites");
  const toolbar = el("div", { class: "browser-toolbar" }, [back, forward, reload, form, findToggle, favoritesToggle]);

  const findInput = el("input", { type: "search", autocomplete: "off", spellcheck: "false", "aria-label": "Find in page", placeholder: "Find in page" });
  const findCount = el("span", { class: "browser-find-count", "aria-live": "polite" });
  const findPrev = button("arrow-up", "Previous match");
  const findNext = button("arrow-down", "Next match");
  const findClose = button("x", "Close find");
  const findBar = el("form", { class: "browser-find", hidden: true }, [findInput, findCount, findPrev, findNext, findClose]);

  const noticeText = el("span", { class: "browser-notice-text" });
  const cancelButton = textButton("Cancel", "browser-notice-action");
  const retryButton = textButton("Retry", "browser-notice-action");
  const notice = el("div", { class: "browser-notice", role: "status", hidden: true }, [noticeText, cancelButton, retryButton]);

  const favoritesPanel = el("div", { class: "browser-favorites", hidden: true });

  const canvas = el("canvas", { class: "browser-canvas", "aria-label": "Web page", role: "img" });
  const empty = el("div", { class: "browser-empty" });
  const sink = el("textarea", { class: "browser-sink", "aria-label": "Page keyboard input", autocapitalize: "none", autocomplete: "off", autocorrect: "off", spellcheck: "false", rows: "1" });
  const stage = el("div", { class: "browser-stage" }, [canvas, empty, sink]);
  container.append(tabStrip, toolbar, findBar, notice, favoritesPanel, stage);

  // ---- state
  const renderer = createCanvasRenderer(canvas);
  const favorites = createFavoritesStore({
    fetch: (...args) => fetch(...args),
    onChange: (state) => {
      favoritesState = state;
      renderFavorites();
    },
  });
  const session = createBrowserSession({
    url: `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/browser/ws`,
    createSocket: (url) => new WebSocket(url),
    renderer,
    onChange: render,
  });
  const touch = createTouchGesture();
  const text = createTextInput({ send: (value) => session.text(value) });

  // ---- rendering
  function render(snap = session.snapshot()) {
    if (disposed) {
      return;
    }
    renderTabs(snap);
    renderNavigation(snap);
    renderNotice(snap);
    renderFind(snap);
    renderEmpty(snap);
    container.classList.toggle("loading", Boolean(snap.activeTab?.loading));
    if (snap.status === "open" && lastStatus !== "open") {
      void favorites.load();
    }
    lastStatus = snap.status;
  }

  function renderTabs(snap) {
    const key = JSON.stringify([snap.activeTabId, snap.canOpenTab, snap.tabs.map((tab) => [tab.tabId, tab.title, tab.url, tab.loading])]);
    if (key === lastTabKey) {
      return;
    }
    lastTabKey = key;
    const nodes = snap.tabs.map((tab) => {
      const label = tab.title || hostLabel(tab.url) || "New tab";
      const active = tab.tabId === snap.activeTabId;
      const select = el("button", { type: "button", class: "browser-tab-label", role: "tab", "aria-selected": String(active), title: tab.url || label, text: label });
      select.addEventListener("click", () => session.selectTab(tab.tabId));
      const close = button("x", `Close ${label}`, "browser-tab-close");
      close.addEventListener("click", () => session.closeTab(tab.tabId));
      return el("div", { class: active ? "browser-tab active" : "browser-tab" }, [select, close]);
    });
    const add = button("plus", "New tab", "browser-icon-button browser-tab-add");
    add.disabled = !snap.canOpenTab;
    add.addEventListener("click", () => {
      void session.openTab().then(() => address.focus());
    });
    tabStrip.replaceChildren(...nodes, add);
  }

  function renderNavigation(snap) {
    const tab = snap.activeTab;
    back.disabled = !tab?.canGoBack;
    forward.disabled = !tab?.canGoForward;
    reload.disabled = !tab || isBlankTab(tab);
    go.disabled = snap.status !== "open";
    const key = `${snap.activeTabId}|${tab?.url ?? ""}`;
    if (key !== lastAddressKey && !(document.activeElement === address && addressDirty)) {
      lastAddressKey = key;
      address.value = tab && !isBlankTab(tab) ? tab.url : "";
      addressDirty = false;
    }
    if (tab) {
      onTitle(tab.title || hostLabel(tab.url) || "Web Browser");
    }
  }

  function renderNotice(snap) {
    const waiting = snap.status === "connecting" || snap.status === "reconnecting";
    const canRetry = snap.status === "cancelled" || snap.status === "closed";
    noticeText.textContent = snap.notice;
    cancelButton.hidden = !waiting;
    retryButton.hidden = !canRetry;
    notice.hidden = !snap.notice && !waiting && !canRetry;
  }

  function renderFind(snap) {
    findBar.hidden = !snap.find.open;
    findToggle.setAttribute("aria-pressed", String(snap.find.open));
    if (!snap.find.open) {
      return;
    }
    findCount.textContent = snap.find.term === "" ? "" : snap.find.count > 0 ? `${snap.find.active} of ${snap.find.count}` : "No matches";
    findPrev.disabled = findNext.disabled = snap.find.count === 0;
  }

  function renderEmpty(snap) {
    let message = "";
    if (!snap.frameReady) {
      if (snap.status === "connecting" || snap.status === "reconnecting") {
        message = "Connecting to the browser…";
      } else if (snap.status === "open") {
        message = !snap.activeTab || isBlankTab(snap.activeTab) ? "Enter an address or choose a favorite." : "Loading…";
      }
    }
    empty.textContent = message;
    empty.hidden = message === "";
  }

  // ---- favorites panel
  function renderFavorites() {
    favoritesToggle.setAttribute("aria-pressed", String(favoritesOpen));
    favoritesPanel.hidden = !favoritesOpen;
    if (!favoritesOpen || disposed) {
      return;
    }
    // Keep a form the user is typing in: rebuild only when no favorites input has focus.
    if (favoritesPanel.contains(document.activeElement) && document.activeElement?.tagName === "INPUT") {
      return;
    }
    const list = el("ul", { class: "browser-favorite-list" });
    favoritesState.list.forEach((entry, index) => {
      list.append(editingId === entry.id ? favoriteEditor(entry) : favoriteRow(entry, index, favoritesState.list.length));
    });
    const status = favoritesState.status === "loading" ? "Loading favorites…" : favoritesState.status === "error" ? favoritesState.message : favoritesState.message;
    const children = [el("div", { class: "browser-favorites-status", role: "status", text: status })];
    if (favoritesState.status === "error") {
      const retry = textButton("Retry", "browser-notice-action");
      retry.addEventListener("click", () => void favorites.load());
      children.push(retry);
    }
    children.push(list);
    if (editingId === null) {
      children.push(favoriteEditor(null));
    }
    favoritesPanel.replaceChildren(...children);
  }

  function favoriteRow(entry, index, count) {
    const open = el("button", { type: "button", class: "browser-favorite-open" }, [el("span", { class: "browser-favorite-name", text: entry.name }), el("span", { class: "browser-favorite-url", text: entry.url })]);
    open.addEventListener("click", () => {
      favoritesOpen = false;
      renderFavorites();
      void session.navigate(entry.url);
    });
    const up = button("arrow-up", `Move ${entry.name} up`);
    up.disabled = index === 0;
    up.addEventListener("click", () => void favorites.move(entry.id, -1));
    const down = button("arrow-down", `Move ${entry.name} down`);
    down.disabled = index === count - 1;
    down.addEventListener("click", () => void favorites.move(entry.id, 1));
    const edit = button("pencil", `Edit ${entry.name}`);
    edit.addEventListener("click", () => {
      editingId = entry.id;
      renderFavorites();
    });
    const remove = button("trash", `Delete ${entry.name}`);
    remove.addEventListener("click", async () => {
      if (await confirmAction({
        title: "Delete Favorite",
        message: `Delete favorite "${entry.name}"?`,
        confirmLabel: "Delete",
        danger: true,
      })) {
        void favorites.remove(entry.id);
      }
    });
    return el("li", { class: "browser-favorite" }, [open, up, down, edit, remove]);
  }

  /** Form for a new favorite (entry null, prefilled from the current page) or an existing one. */
  function favoriteEditor(entry) {
    const tab = session.snapshot().activeTab;
    const current = tab && !isBlankTab(tab) ? tab : null;
    const name = el("input", { type: "text", maxlength: "80", autocomplete: "off", "aria-label": "Favorite name", placeholder: "Name" });
    const url = el("input", { type: "url", inputmode: "url", autocomplete: "off", spellcheck: "false", autocapitalize: "none", "aria-label": "Favorite address", placeholder: "https://" });
    name.value = entry?.name ?? current?.title ?? "";
    url.value = entry?.url ?? current?.url ?? "";
    const save = el("button", { type: "submit", text: entry ? "Save" : "Add favorite" });
    const children = [name, url, save];
    if (entry) {
      const cancel = textButton("Cancel");
      cancel.addEventListener("click", () => {
        editingId = null;
        renderFavorites();
      });
      children.push(cancel);
    }
    const formNode = el("form", { class: "browser-favorite-form" }, children);
    formNode.addEventListener("submit", (event) => {
      event.preventDefault();
      const result = entry ? favorites.update(entry.id, { name: name.value, url: url.value }) : favorites.add(name.value, url.value);
      void result.then((data) => {
        if (data?.ok === true) {
          editingId = null;
        }
        renderFavorites();
      });
    });
    return el("li", { class: "browser-favorite browser-favorite-editor" }, [formNode]);
  }

  // ---- page input
  const pageGeometry = (clientX, clientY) => {
    const frame = session.frames.frameSize();
    return frame === null ? null : mapPointer(canvas.getBoundingClientRect(), frame, clientX, clientY);
  };

  const focusSink = () => raiseKeyboard(sink, document.activeElement);

  canvas.addEventListener("touchstart", (event) => {
    const point = event.changedTouches[0];
    touch.start({ id: point.identifier, x: point.clientX, y: point.clientY, count: event.touches.length });
  }, { passive: true });
  canvas.addEventListener("touchmove", (event) => {
    const point = event.touches[0];
    const delta = touch.move({ x: point.clientX, y: point.clientY, count: event.touches.length });
    const mapped = delta && pageGeometry(point.clientX, point.clientY);
    if (delta && mapped) {
      const shown = containedRect(canvas.getBoundingClientRect(), session.frames.frameSize());
      session.scroll(mapped.x, mapped.y, delta.dx / shown.scale, delta.dy / shown.scale);
    }
  }, { passive: true });
  canvas.addEventListener("touchend", (event) => {
    const point = event.changedTouches[0];
    const result = touch.end({ x: point.clientX, y: point.clientY, remaining: event.touches.length });
    if (result.tap) {
      const mapped = pageGeometry(point.clientX, point.clientY);
      if (mapped?.inside) {
        session.tap(mapped.x, mapped.y);
      }
      // Synchronous inside the tap: iOS raises the keyboard only for focus() in the gesture itself.
      focusSink();
    }
  }, { passive: true });
  canvas.addEventListener("touchcancel", () => touch.cancel(), { passive: true });

  const stopDrag = () => {
    if (dragListeners) {
      window.removeEventListener("mousemove", dragListeners.move);
      window.removeEventListener("mouseup", dragListeners.up);
      dragListeners = null;
    }
  };
  canvas.addEventListener("mousedown", (event) => {
    event.preventDefault();
    if (touch.ignoreMouse()) {
      return;
    }
    focusSink();
    const mapped = pageGeometry(event.clientX, event.clientY);
    if (!mapped?.inside) {
      return;
    }
    const which = MOUSE_BUTTONS[event.button] ?? "left";
    const modifiers = modifierMask(event);
    session.pointer("down", mapped.x, mapped.y, { button: which, clickCount: Math.min(3, Math.max(1, event.detail || 1)), modifiers });
    stopDrag();
    dragListeners = {
      move: (moveEvent) => {
        const point = pageGeometry(moveEvent.clientX, moveEvent.clientY);
        if (point) {
          session.pointer("move", point.x, point.y, { button: which, modifiers: modifierMask(moveEvent) });
        }
      },
      up: (upEvent) => {
        const point = pageGeometry(upEvent.clientX, upEvent.clientY);
        stopDrag();
        if (point) {
          session.pointer("up", point.x, point.y, { button: which, modifiers: modifierMask(upEvent) });
        }
      },
    };
    window.addEventListener("mousemove", dragListeners.move);
    window.addEventListener("mouseup", dragListeners.up);
  });
  canvas.addEventListener("mousemove", (event) => {
    const now = performance.now();
    if (dragListeners || touch.ignoreMouse() || now - hoverAt < HOVER_MOVE_MS) {
      return;
    }
    hoverAt = now;
    const mapped = pageGeometry(event.clientX, event.clientY);
    if (mapped?.inside) {
      session.pointer("move", mapped.x, mapped.y, { modifiers: modifierMask(event) });
    }
  });
  canvas.addEventListener("wheel", (event) => {
    event.preventDefault();
    const frame = session.frames.frameSize();
    const mapped = pageGeometry(event.clientX, event.clientY);
    if (frame && mapped?.inside) {
      const delta = wheelDelta(event, frame);
      session.scroll(mapped.x, mapped.y, delta.dx, delta.dy);
    }
  }, { passive: false });
  canvas.addEventListener("contextmenu", (event) => event.preventDefault());

  sink.addEventListener("keydown", (event) => {
    const action = classifyKey(event);
    if (action.kind === "key") {
      event.preventDefault();
      session.press(action.key, action.code, action.modifiers);
    }
  });
  sink.addEventListener("beforeinput", (event) => {
    const key = text.beforeInput({ inputType: event.inputType, isComposing: event.isComposing });
    if (key !== null) {
      event.preventDefault();
      session.press(key, key === "Enter" ? "Enter" : "Backspace", 0);
    }
  });
  sink.addEventListener("compositionstart", () => text.compositionStart());
  sink.addEventListener("compositionend", (event) => {
    text.compositionEnd(event.data);
    sink.value = "";
  });
  sink.addEventListener("input", (event) => {
    if (text.input({ value: sink.value, isComposing: event.isComposing })) {
      sink.value = "";
    }
  });
  sink.addEventListener("blur", () => session.release());

  // ---- controls
  back.addEventListener("click", () => void session.back());
  forward.addEventListener("click", () => void session.forward());
  reload.addEventListener("click", () => void session.reload());
  cancelButton.addEventListener("click", () => session.cancel());
  retryButton.addEventListener("click", () => session.retry());
  address.addEventListener("input", () => {
    addressDirty = true;
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    addressDirty = false;
    lastAddressKey = "";
    void session.navigate(address.value).then((ok) => {
      if (ok) {
        address.blur();
      }
    });
  });
  findToggle.addEventListener("click", () => {
    if (session.snapshot().find.open) {
      session.findClear();
    } else {
      session.findOpen();
      findInput.focus();
    }
  });
  findBar.addEventListener("submit", (event) => {
    event.preventDefault();
    const snap = session.snapshot();
    if (findInput.value === snap.find.term && snap.find.term !== "") {
      session.findNext();
    } else {
      session.findStart(findInput.value);
    }
  });
  findInput.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      session.findClear();
    } else if (event.key === "Enter" && event.shiftKey) {
      event.preventDefault();
      session.findPrev();
    }
  });
  findPrev.addEventListener("click", () => session.findPrev());
  findNext.addEventListener("click", () => session.findNext());
  findClose.addEventListener("click", () => session.findClear());
  favoritesToggle.addEventListener("click", () => {
    favoritesOpen = !favoritesOpen;
    editingId = null;
    renderFavorites();
    if (favoritesOpen && favoritesState.status === "idle") {
      void favorites.load();
    }
  });

  // ---- size
  const sendViewport = () => {
    resizeTimer = null;
    const rect = stage.getBoundingClientRect();
    if (rect.width >= 1 && rect.height >= 1) {
      session.setViewport(rect.width, rect.height);
    }
  };
  const resizeObserver = new ResizeObserver(() => {
    if (resizeTimer === null) {
      resizeTimer = setTimeout(sendViewport, RESIZE_DEBOUNCE_MS);
    }
  });
  resizeObserver.observe(stage);
  sendViewport();

  // ---- start
  render();
  const start = async () => {
    if (favoriteId === null) {
      session.start();
      void favorites.load();
      return;
    }
    const loaded = await favorites.load();
    if (disposed) {
      return;
    }
    const entry = favorites.find(favoriteId);
    if (entry) {
      session.start(entry.url);
    } else {
      session.start(undefined, loaded?.ok === true ? "That favorite no longer exists." : "Favorites are unavailable, so that favorite was not opened.");
    }
  };
  void start();

  return () => {
    if (disposed) {
      return;
    }
    disposed = true;
    clearTimeout(resizeTimer);
    resizeObserver.disconnect();
    stopDrag();
    session.dispose();
    favorites.dispose();
    container.replaceChildren();
    container.className = "";
  };
}
