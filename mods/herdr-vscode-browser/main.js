import { View, div } from "gpui-kit";
import { v_flex, h_flex, Input, InputState } from "gpui-base";
import { theme, checking, nextCommand, exec } from "herdr";
import { TEXT, Icon, IconButton, Button, Message, SectionHead, viewRoot } from "./ui.js";
import { whenSettings, getSetting } from "./settings.js";
import { FAVORITES_SECTION, FAVORITES_KEY, MAX_FAVORITES, readFavorites, validateFavoriteName, validateWebUrl, browserHandoffUrl } from "./browser-favorites-core.js";

// Native launcher and editor for the Browser favorites. Chromium itself runs in the web workbench:
// this view lists the favorites, edits them through the web service's Browser API, and opens the
// workbench Browser view in the system browser. It never writes `browser.favPages` itself.
class HerdrVscodeBrowser extends View {
  static MOD = "herdr-vscode-browser";
  // The service is a fixed loopback address. The Origin header must name it exactly (the server guard compares it with Host).
  static ORIGIN = "http://127.0.0.1:3333";
  static API_URL = `${HerdrVscodeBrowser.ORIGIN}/browser/favorites`;
  static REFRESH_MS = 5000;
  static EXEC_TIMEOUT_MS = 8000;
  static ROW_HEIGHT = 44;
  static FIELD_HEIGHT = 26;
  // argv only (no shell). `-q` skips ~/.curlrc, `--noproxy *` ignores proxy variables, no `-L` and `--max-redirs 0` follow no redirect,
  // `--proto =http` allows plain http only. The status code follows the body after a newline.
  static CURL_ARGS = Object.freeze([
    "-q", "-sS", "--noproxy", "*", "--proto", "=http", "--max-redirs", "0",
    "--connect-timeout", "2", "--max-time", "6", "--max-filesize", "1048576",
    "-X", "POST", "-H", `Origin: ${HerdrVscodeBrowser.ORIGIN}`, "-H", "Content-Type: application/json",
    "-w", "\n%{http_code}",
  ]);
  // curl exit codes for "nothing is listening" and "timed out".
  static DOWN_CODES = Object.freeze([7, 28]);
  static ERROR_TEXT = Object.freeze(/** @type {Record<string, string>} */ ({
    "bad-request": "The service rejected the request.",
    "bad-reorder": "The order no longer matches the list. It was reloaded.",
    "not-found": "That favorite no longer exists. The list was reloaded.",
    conflict: "Favorites changed elsewhere. The list was reloaded: retry.",
    "duplicate-url": "A favorite with this URL already exists.",
    limit: `At most ${MAX_FAVORITES} favorites.`,
    "stored-invalid": "settings.json holds invalid favorites. Fix the file by hand.",
    "settings-unreadable": "settings.json cannot be read.",
    "write-failed": "settings.json cannot be written.",
    "too-large": "The request is too large.",
  }));
  static INPUT_TEXT = Object.freeze(/** @type {Record<string, string>} */ ({
    "name-empty": "Enter a name.",
    "name-too-long": "The name is too long.",
    "name-characters": "The name holds control characters.",
    "name-type": "Enter a name.",
    "url-empty": "Enter a URL.",
    "url-too-long": "The URL is too long.",
    "url-characters": "The URL holds spaces or control characters.",
    "url-invalid": "Enter a full URL such as https://example.com/.",
    "url-scheme": "Only http and https URLs work.",
    "url-credentials": "A URL with a user name or password is not allowed.",
    "url-type": "Enter a URL.",
  }));

  /** @param {any} _props @param {any} cx @returns {void} */
  init(_props, cx) {
    /** @type {{kind: "loading"|"ok"|"disabled"|"down"|"error", list: Array<{id: string, name: string, url: string}>, revision: string|null, message: string}} */
    this.state = { kind: "loading", list: [], revision: null, message: "" };
    /** Why the last action failed or what to do next; cleared by the next action. */
    this.notice = "";
    /** @type {string|null} */
    this.editId = null;
    /** @type {string|null} */
    this.confirmId = null;
    this.busy = false;
    this.seq = 0;
    this.applied = 0;
    this.nameInput = InputState.new({ placeholder: "Name" });
    this.urlInput = InputState.new({ placeholder: "https://example.com/" });
    this.nameInput.on("submit", (_event, cx) => this.save(cx));
    this.urlInput.on("submit", (_event, cx) => this.save(cx));
    if (checking()) {
      return;
    }
    whenSettings(cx);
    this.refresh(cx);
    cx.timer.every(HerdrVscodeBrowser.REFRESH_MS, (/** @type {any} */ cx) => {
      if (!this.busy) {
        this.refresh(cx);
      }
    });
    cx.spawn(async (/** @type {any} */ cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "open") {
          this.openBrowser(cx, null);
        } else if (command === "refresh") {
          this.refresh(cx);
        }
        cx.notify();
      }
    });
  }

  /**
   * One POST to the Browser API. Never throws. Replies are classified; a reply is never trusted past its JSON fields.
   * @param {Record<string, unknown>} request
   * @returns {Promise<{kind: "ok"|"disabled"|"down"|"error"|"conflict", list?: any[], revision?: string, message: string}>}
   */
  static async call(request) {
    let result;
    try {
      result = await exec("curl", [...HerdrVscodeBrowser.CURL_ARGS, "--data-binary", JSON.stringify(request), HerdrVscodeBrowser.API_URL], { timeout: HerdrVscodeBrowser.EXEC_TIMEOUT_MS });
    } catch {
      return { kind: "down", message: "curl could not run." };
    }
    if (result.code !== 0) {
      return HerdrVscodeBrowser.DOWN_CODES.includes(result.code)
        ? { kind: "down", message: "The web service is not running." }
        : { kind: "error", message: `The request failed (curl exit ${result.code}).` };
    }
    const cut = result.stdout.lastIndexOf("\n");
    const status = Number(result.stdout.slice(cut + 1));
    /** @type {any} */
    let body = null;
    try {
      body = JSON.parse(result.stdout.slice(0, cut));
    } catch {
      body = null;
    }
    if (status === 200 && body?.ok === true && Array.isArray(body.list) && typeof body.revision === "string") {
      return { kind: "ok", list: body.list, revision: body.revision, message: "" };
    }
    if (body?.code === "browser-disabled") {
      return { kind: "disabled", message: "The Web Browser is turned off (browser.enabled)." };
    }
    if (body && typeof body.code === "string") {
      const known = HerdrVscodeBrowser.ERROR_TEXT[body.code];
      return {
        kind: body.code === "conflict" || body.code === "not-found" || body.code === "bad-reorder" ? "conflict" : "error",
        list: Array.isArray(body.list) ? body.list : undefined,
        revision: typeof body.revision === "string" ? body.revision : undefined,
        message: known ?? "The service refused the request.",
      };
    }
    return { kind: "error", message: status === 403 || status === 404 ? "The web service refused this request (access guard or an older service)." : `Unexpected reply (HTTP ${status || "none"}).` };
  }

  /** Apply a reply. A reply older than one already applied is dropped. @param {number} id @param {Awaited<ReturnType<typeof HerdrVscodeBrowser.call>>} reply @returns {boolean} */
  apply(id, reply) {
    if (id < this.applied) {
      return false;
    }
    this.applied = id;
    if (reply.kind === "ok" || (reply.kind === "conflict" && reply.list && reply.revision)) {
      this.state = { kind: "ok", list: /** @type {any[]} */ (reply.list), revision: /** @type {string} */ (reply.revision), message: "" };
      return true;
    }
    if (reply.kind === "disabled" || reply.kind === "down") {
      this.state = { kind: reply.kind, list: [], revision: null, message: reply.message };
    } else if (this.state.kind !== "ok") {
      this.state = { kind: "error", list: [], revision: null, message: reply.message };
    }
    return true;
  }

  /** @param {any} cx @returns {void} */
  refresh(cx) {
    const id = ++this.seq;
    cx.spawn(async (/** @type {any} */ cx) => {
      const reply = await HerdrVscodeBrowser.call({ op: "list" });
      if (this.apply(id, reply)) {
        this.notice = reply.kind === "error" && this.state.kind === "ok" ? reply.message : reply.kind === "ok" ? "" : this.notice;
      }
      cx.notify();
    });
  }

  /** One mutation, based on the revision shown. @param {any} cx @param {string} op @param {Record<string, unknown>} args @param {() => void} [onDone] @returns {void} */
  mutate(cx, op, args, onDone) {
    if (this.busy || this.state.kind !== "ok" || !this.state.revision) {
      return;
    }
    this.busy = true;
    this.notice = "";
    this.confirmId = null;
    const id = ++this.seq;
    const revision = this.state.revision;
    cx.spawn(async (/** @type {any} */ cx) => {
      const reply = await HerdrVscodeBrowser.call({ op, revision, args });
      this.busy = false;
      this.apply(id, reply);
      if (reply.kind === "ok") {
        onDone?.();
      } else {
        this.notice = reply.message;
      }
      cx.notify();
    });
    cx.notify();
  }

  /** @param {any} cx @param {string|null} favoriteId @returns {void} */
  openBrowser(cx, favoriteId) {
    if (this.state.kind !== "ok") {
      this.notice = this.state.kind === "disabled" ? this.state.message : "The web service is not available.";
      return;
    }
    cx.open_url(browserHandoffUrl(HerdrVscodeBrowser.ORIGIN, favoriteId));
  }

  /** @returns {void} */
  clearForm() {
    this.editId = null;
    this.nameInput.set_value("");
    this.urlInput.set_value("");
  }

  /** @param {{id: string, name: string, url: string}} favorite @param {any} cx @returns {void} */
  startEdit(favorite, cx) {
    this.editId = favorite.id;
    this.confirmId = null;
    this.notice = "";
    this.nameInput.set_value(favorite.name);
    this.urlInput.set_value(favorite.url);
    this.nameInput.focus();
    cx.notify();
  }

  /** @param {any} cx @returns {void} */
  save(cx) {
    const name = validateFavoriteName(this.nameInput.value());
    const url = validateWebUrl(this.urlInput.value());
    const bad = name.ok ? (url.ok ? null : url.code) : name.code;
    if (bad) {
      this.notice = HerdrVscodeBrowser.INPUT_TEXT[/** @type {string} */ (bad)] ?? "Check the name and the URL.";
      cx.notify();
      return;
    }
    const editing = this.editId;
    this.mutate(cx, editing ? "update" : "add", editing ? { id: editing, name: name.value, url: url.value } : { name: name.value, url: url.value }, () => this.clearForm());
  }

  /** @param {string} favoriteId @param {number} delta @param {any} cx @returns {void} */
  move(favoriteId, delta, cx) {
    const ids = this.state.list.map((entry) => entry.id);
    const from = ids.indexOf(favoriteId);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= ids.length) {
      return;
    }
    ids.splice(to, 0, ...ids.splice(from, 1));
    this.mutate(cx, "reorder", { ids });
  }

  /** @param {string} favoriteId @param {any} cx @returns {void} */
  remove(favoriteId, cx) {
    this.mutate(cx, "delete", { id: favoriteId }, () => {
      if (this.editId === favoriteId) {
        this.clearForm();
      }
    });
  }

  /** The favorites saved in settings.json, for when the service cannot answer. @returns {{list: Array<{id: string, name: string, url: string}>, enabled: boolean}} */
  savedFavorites() {
    return {
      list: readFavorites(getSetting(FAVORITES_SECTION, FAVORITES_KEY, undefined)).list,
      enabled: getSetting(FAVORITES_SECTION, "enabled", true) !== false,
    };
  }

  /** @param {Record<string, `#${string}`>} t @param {{id: string, name: string, url: string}} favorite @param {number} index @param {number} count @param {boolean} live @returns {any} */
  row(t, favorite, index, count, live) {
    const armed = this.confirmId === favorite.id;
    const editing = this.editId === favorite.id;
    const idle = live && !this.busy;
    return h_flex().id(`fav-${favorite.id}`).h(HerdrVscodeBrowser.ROW_HEIGHT).flex_none().px(12).gap(8).items_center()
      .when(editing, (/** @type {any} */ el) => el.bg(t.selected))
      .when(idle, (/** @type {any} */ el) => el.cursor_pointer().hover((/** @type {any} */ style) => style.bg(t.hover)).on_click((/** @type {any} */ _event, /** @type {any} */ cx) => this.openBrowser(cx, favorite.id)))
      .child(Icon("globe", 14).text_color(t.dim))
      .child(v_flex().flex_1().min_w(0)
        .child(div().truncate().text_size(TEXT.small).text_color(t.foreground).child(favorite.name))
        .child(div().truncate().text_size(TEXT.caption).text_color(t.dim).child(favorite.url)))
      .when(live && !armed, (/** @type {any} */ el) => el
        .child(IconButton({ id: `up-${favorite.id}`, icon: "arrow-up", label: "Move up", disabled: !idle || index === 0, onClick: (/** @type {any} */ cx) => this.move(favorite.id, -1, cx) }))
        .child(IconButton({ id: `down-${favorite.id}`, icon: "arrow-down", label: "Move down", disabled: !idle || index === count - 1, onClick: (/** @type {any} */ cx) => this.move(favorite.id, 1, cx) }))
        .child(IconButton({ id: `edit-${favorite.id}`, icon: "pencil", label: "Edit", disabled: !idle, onClick: (/** @type {any} */ cx) => this.startEdit(favorite, cx) }))
        .child(IconButton({ id: `del-${favorite.id}`, icon: "trash", label: "Delete", disabled: !idle, onClick: (/** @type {any} */ cx) => { this.confirmId = favorite.id; cx.notify(); } })))
      .when(live && armed, (/** @type {any} */ el) => el
        .child(div().text_size(TEXT.caption).text_color(t.ansi1).child("Delete?"))
        .child(IconButton({ id: `del-yes-${favorite.id}`, icon: "check", label: "Confirm delete", disabled: !idle, onClick: (/** @type {any} */ cx) => this.remove(favorite.id, cx) }))
        .child(IconButton({ id: `del-no-${favorite.id}`, icon: "x", label: "Cancel delete", onClick: (/** @type {any} */ cx) => { this.confirmId = null; cx.notify(); } })));
  }

  /** @param {Record<string, `#${string}`>} t @param {any} state @returns {any} */
  field(t, state) {
    return h_flex().flex_1().min_w(0).h(HerdrVscodeBrowser.FIELD_HEIGHT).pl(6).pr(3).items_center().rounded(5).border_1().border_color(t.border).bg(t.background)
      .child(Input.new(state).flex_1().h(HerdrVscodeBrowser.FIELD_HEIGHT - 2).text_size(TEXT.small));
  }

  /** @param {Record<string, `#${string}`>} t @returns {any} */
  form(t) {
    const editing = this.editId !== null;
    return v_flex().flex_none().gap(6).px(12).pb(8)
      .child(this.field(t, this.nameInput))
      .child(this.field(t, this.urlInput))
      .child(h_flex().gap(6).flex_wrap()
        .child(Button({ id: "save", label: editing ? "Save" : "Add", icon: editing ? "check" : "plus", primary: true, disabled: this.busy, onClick: (/** @type {any} */ cx) => this.save(cx) }))
        .when(editing, (/** @type {any} */ el) => el.child(Button({ id: "cancel", label: "Cancel", onClick: (/** @type {any} */ cx) => { this.clearForm(); this.notice = ""; cx.notify(); } }))));
  }

  /** @returns {any} */
  render() {
    const t = /** @type {Record<string, `#${string}`>} */ (theme());
    const { kind, message } = this.state;
    const saved = this.savedFavorites();
    const live = kind === "ok";
    const list = live ? this.state.list : saved.list;
    // `disabled` can also come from the settings file while the service is down.
    const off = kind === "disabled" || (kind === "down" && !saved.enabled);
    const head = IconButton({ id: "refresh", icon: "refresh", label: "Refresh favorites", spinning: this.busy, onClick: (/** @type {any} */ cx) => this.refresh(cx) });
    const open = IconButton({ id: "open", icon: "external", label: "Open in Web Browser", disabled: !live, onClick: (/** @type {any} */ cx) => this.openBrowser(cx, null) });
    return viewRoot(HerdrVscodeBrowser.MOD, "Browser").size_full().bg(t.chrome).text_size(TEXT.small).text_color(t.foreground).overflow_y_scrollbar()
      .child(SectionHead("Favorites", list.length, h_flex().gap(2).child(open).child(head)))
      .when(kind === "loading", (/** @type {any} */ el) => el.child(Message("Loading favorites…")))
      .when(off, (/** @type {any} */ el) => el.child(Message("The Web Browser is turned off (browser.enabled). Saved favorites are shown. Turn it on in Settings to open or edit them.")))
      .when(kind === "down" && !off, (/** @type {any} */ el) => el.child(Message("The web service is not running at 127.0.0.1:3333. Saved favorites are shown. Opening and editing need the service.", true)))
      .when(kind === "error", (/** @type {any} */ el) => el.child(Message(message, true)))
      .when(Boolean(this.notice), (/** @type {any} */ el) => el.child(Message(this.notice, true)))
      .when(kind !== "loading" && list.length === 0, (/** @type {any} */ el) => el.child(Message("No favorites yet.")))
      .children(list.map((favorite, index) => this.row(t, favorite, index, list.length, live)))
      .child(SectionHead(this.editId ? "Edit favorite" : "Add favorite"))
      .when(live, (/** @type {any} */ el) => el.child(this.form(t)))
      .when(!live, (/** @type {any} */ el) => el.child(Message("Editing needs the web service.")))
      .child(div().px(12).py(4).text_size(TEXT.caption).text_color(t.dim).whitespace_normal()
        .child("Chromium runs in the web workbench. Opening a favorite starts the system browser at 127.0.0.1:3333."));
  }
}

export default HerdrVscodeBrowser;
