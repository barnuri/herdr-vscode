import { test } from "node:test";
import assert from "node:assert/strict";
import {
  FAVORITES_SEED,
  MAX_FAVORITES,
  MAX_FAVORITES_BODY_BYTES,
  applyFavoritesOperation,
  browserHandoffUrl,
  favoritesRevision,
  isFavoriteId,
  makeFavoriteId,
  parseBrowserHandoff,
  parseFavoritesBody,
  parseFavoritesRequest,
  readFavorites,
  resolveHandoffFavorite,
  validateFavoriteName,
  validateWebUrl,
} from "../shared/browser-favorites-core.js";
import {
  ERROR_CODES,
  MAX_CONTROL_BYTES,
  MAX_FIND_TERM,
  MAX_FRAME_BYTES,
  MAX_FRAME_HEADER_BYTES,
  MAX_TEXT_INPUT,
  MAX_VIEWPORT_HEIGHT,
  MAX_VIEWPORT_WIDTH,
  OPERATIONS,
  decodeFrame,
  encodeControlMessage,
  encodeFrame,
  errorReply,
  okReply,
  parseControlMessage,
  parseServerMessage,
  sameFrameKey,
  tabStateEvent,
} from "../shared/browser-stream-core.js";
import { SETTINGS, SECTION_TITLES, findSetting } from "../shared/settings-schema.js";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const HEADER = { v: 1, tabId: "tab_1", epoch: 3, seq: 9, width: 800, height: 600 };

/** @param {unknown} header @param {Uint8Array} [body] */
function rawFrame(header, body = JPEG) {
  const json = new TextEncoder().encode(typeof header === "string" ? header : JSON.stringify(header));
  const out = new Uint8Array(4 + json.length + body.length);
  new DataView(out.buffer).setUint32(0, json.length, false);
  out.set(json, 4);
  out.set(body, 4 + json.length);
  return out;
}

// ---- favorites: URL and name validation

test("validateWebUrl: keeps query and fragment, canonicalizes scheme and host only", () => {
  assert.equal(validateWebUrl("HTTPS://GitHub.com:443/notifications?query=is%3Aunread&b=1#top").value, "https://github.com/notifications?query=is%3Aunread&b=1#top");
  assert.equal(validateWebUrl("https://example.com/a/b/?x=1&x=2#/route?y=3").value, "https://example.com/a/b/?x=1&x=2#/route?y=3");
  assert.equal(validateWebUrl("  https://example.com  ").value, "https://example.com/");
});

test("validateWebUrl: rejects non-strings, schemes, credentials, whitespace and size", () => {
  for (const bad of [null, undefined, 5, {}, [], "", "   ", "not a url", "example.com", "javascript:alert(1)", "file:///etc/passwd", "ftp://x.com/", "data:text/html,hi", "https://user:pw@example.com/", "https://user@example.com/", "https://", "https://exa mple.com/", "https://example.com/\npath", "https://example.com/\tpath", `https://example.com/${"a".repeat(2100)}`]) {
    assert.equal(validateWebUrl(bad).ok, false, String(bad).slice(0, 40));
  }
});

test("validateFavoriteName: trims and bounds the name", () => {
  assert.equal(validateFavoriteName("  My Apps ").value, "My Apps");
  for (const bad of [null, 1, "", "   ", "x".repeat(81), "a\nb", "a\u0000b", "a\u202eb"]) {
    assert.equal(validateFavoriteName(bad).ok, false);
  }
  assert.equal(validateFavoriteName("x".repeat(80)).ok, true);
});

test("isFavoriteId: lower-case slug, 1-64 chars", () => {
  for (const good of ["a", "my-apps", "x1", "a".repeat(64)]) {
    assert.equal(isFavoriteId(good), true, good);
  }
  for (const bad of ["", "-a", "a-", "A", "a b", "a_b", "a".repeat(65), null, 3, "../x"]) {
    assert.equal(isFavoriteId(bad), false, String(bad));
  }
});

// ---- favorites: seed and read

test("seed: three public-safe favorites with stable ids and valid URLs", () => {
  assert.deepEqual(FAVORITES_SEED.map((entry) => entry.id), ["pull-requests", "my-apps", "notifications"]);
  assert.equal(Object.isFrozen(FAVORITES_SEED), true);
  for (const entry of FAVORITES_SEED) {
    assert.equal(validateWebUrl(entry.url).value, entry.url, "seed URLs are canonical");
    assert.equal(isFavoriteId(entry.id), true);
    assert.equal(validateFavoriteName(entry.name).value, entry.name);
  }
  assert.match(FAVORITES_SEED[2].url, /\?query=is%3Aunread$/u);
  assert.doesNotMatch(JSON.stringify(FAVORITES_SEED), /checkpoint|kube1|localhost|ilovetoshare/iu);
});

test("readFavorites: absent and null give the seed, an empty array stays empty", () => {
  for (const absent of [undefined, null]) {
    const state = readFavorites(absent);
    assert.equal(state.source, "default");
    assert.deepEqual(state.list, FAVORITES_SEED);
    assert.deepEqual(state.issues, []);
  }
  const empty = readFavorites([]);
  assert.equal(empty.source, "stored");
  assert.deepEqual(empty.list, []);
  assert.deepEqual(empty.issues, []);
  assert.notEqual(empty.revision, readFavorites(undefined).revision);
});

test("readFavorites: the default list is a copy, not the frozen seed", () => {
  const state = readFavorites(undefined);
  state.list[0].name = "changed";
  assert.equal(FAVORITES_SEED[0].name, "Pull requests");
});

test("readFavorites: malformed values report issues without URLs and never throw", () => {
  for (const bad of ["x", 5, true, {}, { 0: 1 }]) {
    const state = readFavorites(bad);
    assert.equal(state.source, "invalid");
    assert.deepEqual(state.list, []);
    assert.equal(state.issues[0].code, "not-array");
  }
  const mixed = readFavorites([null, 4, "s", [], { name: "a" }, { name: "a", url: "ftp://x.com" }, { id: "BAD", name: "a", url: "https://a.com" }, { id: "ok", name: "Ok", url: "https://ok.com/" }]);
  assert.deepEqual(mixed.list.map((entry) => entry.id), ["ok"]);
  assert.deepEqual(mixed.issues.map((issue) => issue.code), ["entry-type", "entry-type", "entry-type", "entry-type", "url-type", "url-scheme", "id-invalid"]);
  assert.doesNotMatch(JSON.stringify(mixed.issues), /ftp|https/u);
});

test("readFavorites: duplicate ids and duplicate URLs are issues, the first entry wins", () => {
  const state = readFavorites([
    { id: "a", name: "A", url: "https://a.com/" },
    { id: "a", name: "A2", url: "https://a2.com/" },
    { id: "b", name: "B", url: "HTTPS://A.com" },
    { id: "c", name: "C", url: "https://a.com/#frag" },
  ]);
  assert.deepEqual(state.list.map((entry) => entry.id), ["a", "c"]);
  assert.deepEqual(state.issues.map((issue) => issue.code), ["id-duplicate", "url-duplicate"]);
});

test("readFavorites: URLs differing only by query or fragment are distinct", () => {
  const state = readFavorites([
    { id: "a", name: "A", url: "https://a.com/p" },
    { id: "b", name: "B", url: "https://a.com/p?x=1" },
    { id: "c", name: "C", url: "https://a.com/p#x" },
    { id: "d", name: "D", url: "https://a.com/p/" },
  ]);
  assert.equal(state.list.length, 4);
  assert.deepEqual(state.issues, []);
});

test("readFavorites: a hand-written entry without an id gets a deterministic unique id", () => {
  const stored = [{ name: "My Apps", url: "https://a.com/" }, { id: "my-apps", name: "Other", url: "https://b.com/" }, { name: "My Apps", url: "https://c.com/" }];
  const first = readFavorites(stored);
  assert.deepEqual(first.list.map((entry) => entry.id), ["my-apps-2", "my-apps", "my-apps-3"]);
  assert.deepEqual(first.issues, []);
  assert.deepEqual(readFavorites(stored), first);
});

test("readFavorites: more than the cap is an issue and the list is cut", () => {
  const many = Array.from({ length: MAX_FAVORITES + 2 }, (_, i) => ({ id: `f${i}`, name: `F${i}`, url: `https://a.com/${i}` }));
  const state = readFavorites(many);
  assert.equal(state.list.length, MAX_FAVORITES);
  assert.equal(state.issues[0].code, "too-many");
});

test("makeFavoriteId: slug, suffix on collision, fallback for symbols", () => {
  assert.equal(makeFavoriteId("My  Apps!", new Set()), "my-apps");
  assert.equal(makeFavoriteId("My Apps", new Set(["my-apps", "my-apps-2"])), "my-apps-3");
  assert.equal(makeFavoriteId("פרדי", new Set()), "favorite");
  assert.equal(isFavoriteId(makeFavoriteId("x".repeat(200), new Set())), true);
});

test("favoritesRevision: changes with order, name, url and id; same list gives the same revision", () => {
  const list = readFavorites(undefined).list;
  const base = favoritesRevision(list);
  assert.equal(favoritesRevision(structuredClone(list)), base);
  assert.notEqual(favoritesRevision(list.toReversed()), base);
  assert.notEqual(favoritesRevision([{ ...list[0], name: "x" }, ...list.slice(1)]), base);
  assert.notEqual(favoritesRevision([{ ...list[0], url: `${list[0].url}#a` }, ...list.slice(1)]), base);
  assert.notEqual(favoritesRevision([{ ...list[0], id: "other" }, ...list.slice(1)]), base);
  assert.match(base, /^r1-[0-9a-f]{14}$/u);
});

// ---- favorites: requests

test("parseFavoritesRequest: rejects null, malformed shapes, unknown fields and unknown ops", () => {
  for (const bad of [null, undefined, 1, "list", [], {}, { op: "nope" }, { op: 5 }, { op: "list", extra: 1 }, { op: "list", args: [] }, { op: "list", args: { x: 1 } }, { op: "list", revision: 5 }, { op: "toString" }, { op: "__proto__" }]) {
    assert.equal(parseFavoritesRequest(bad).ok, false, JSON.stringify(bad));
  }
});

test("parseFavoritesRequest: mutations need a revision and valid args", () => {
  assert.equal(parseFavoritesRequest({ op: "list" }).ok, true);
  for (const bad of [
    { op: "add", args: { name: "A", url: "https://a.com/" } },
    { op: "add", revision: "", args: { name: "A", url: "https://a.com/" } },
    { op: "add", revision: "r", args: { name: "A" } },
    { op: "add", revision: "r", args: { url: "https://a.com/" } },
    { op: "add", revision: "r", args: { name: "A", url: "javascript:1" } },
    { op: "add", revision: "r", args: { name: "A", url: "https://a.com/", id: "x" } },
    { op: "update", revision: "r", args: { id: "a" } },
    { op: "update", revision: "r", args: { name: "A" } },
    { op: "update", revision: "r", args: { id: "A!", name: "A" } },
    { op: "delete", revision: "r", args: {} },
    { op: "delete", revision: "r", args: { id: 3 } },
    { op: "reorder", revision: "r", args: { ids: "a" } },
    { op: "reorder", revision: "r", args: { ids: ["a", 1] } },
    { op: "reorder", revision: "r", args: { ids: Array.from({ length: MAX_FAVORITES + 1 }, (_, i) => `a${i}`) } },
  ]) {
    assert.equal(parseFavoritesRequest(bad).ok, false, JSON.stringify(bad).slice(0, 80));
  }
});

test("parseFavoritesBody: bounds the size, requires JSON", () => {
  assert.equal(parseFavoritesBody("{oops").code, "bad-request");
  assert.equal(parseFavoritesBody(null).code, "bad-request");
  assert.equal(parseFavoritesBody("x".repeat(MAX_FAVORITES_BODY_BYTES + 1)).code, "too-large");
  assert.equal(parseFavoritesBody("é".repeat(MAX_FAVORITES_BODY_BYTES / 2 + 1)).code, "too-large");
  assert.equal(parseFavoritesBody('{"op":"list"}').ok, true);
});

// ---- favorites: reducers

const seedState = () => readFavorites(undefined);
/** @param {unknown} stored @param {object} request */
const apply = (stored, request) => applyFavoritesOperation(stored, request);

test("list: returns the seed for an absent value without writing", () => {
  const result = apply(undefined, { op: "list" });
  assert.equal(result.ok, true);
  assert.equal(result.changed, false);
  assert.equal(result.source, "default");
  assert.deepEqual(result.list, FAVORITES_SEED);
});

test("add: appends, makes a unique id, preserves query and fragment, materializes the seed", () => {
  const { revision } = seedState();
  const result = apply(undefined, { op: "add", revision, args: { name: "Pull requests", url: "https://example.com/a?x=1&y=%20#frag" } });
  assert.equal(result.ok, true);
  assert.equal(result.id, "pull-requests-2");
  assert.equal(result.list.length, 4);
  assert.equal(result.list[3].url, "https://example.com/a?x=1&y=%20#frag");
  assert.equal(result.revision, favoritesRevision(result.list));
  assert.equal(result.changed, true);
});

test("add: a duplicate URL is refused and names the existing id", () => {
  const { revision } = seedState();
  const result = apply(undefined, { op: "add", revision, args: { name: "Again", url: "HTTPS://github.com/pulls" } });
  assert.equal(result.ok, false);
  assert.equal(result.code, "duplicate-url");
  assert.equal(result.id, "pull-requests");
  assert.equal(result.list.length, 3);
  const withFragment = apply(undefined, { op: "add", revision, args: { name: "Frag", url: "https://github.com/pulls#x" } });
  assert.equal(withFragment.ok, true, "a different fragment is a different favorite");
});

test("add: refuses past the cap", () => {
  const full = Array.from({ length: MAX_FAVORITES }, (_, i) => ({ id: `f${i}`, name: `F${i}`, url: `https://a.com/${i}` }));
  const result = apply(full, { op: "add", revision: readFavorites(full).revision, args: { name: "X", url: "https://x.com/" } });
  assert.equal(result.code, "limit");
});

test("update: changes name or url, keeps the id, refuses duplicates and unknown ids", () => {
  const { revision } = seedState();
  const renamed = apply(undefined, { op: "update", revision, args: { id: "my-apps", name: "Apps" } });
  assert.equal(renamed.ok, true);
  assert.deepEqual(renamed.list.map((entry) => entry.id), ["pull-requests", "my-apps", "notifications"]);
  assert.equal(renamed.list[1].name, "Apps");
  const moved = apply(undefined, { op: "update", revision, args: { id: "my-apps", url: "https://example.com/?a=1#b" } });
  assert.equal(moved.list[1].url, "https://example.com/?a=1#b");
  const dup = apply(undefined, { op: "update", revision, args: { id: "my-apps", url: "https://github.com/pulls" } });
  assert.equal(dup.code, "duplicate-url");
  assert.equal(dup.id, "pull-requests");
  assert.equal(apply(undefined, { op: "update", revision, args: { id: "nope", name: "x" } }).code, "not-found");
});

test("update: setting the same values is ok and reports no change", () => {
  const { revision } = seedState();
  const result = apply(undefined, { op: "update", revision, args: { id: "my-apps", name: "My Apps", url: "https://myapps.microsoft.com" } });
  assert.equal(result.ok, true);
  assert.equal(result.changed, false);
  assert.equal(result.revision, revision);
});

test("delete: removes by id; deleting everything stores [] that is never seeded again", () => {
  let stored = undefined;
  for (const id of ["pull-requests", "my-apps", "notifications"]) {
    const result = apply(stored, { op: "delete", revision: readFavorites(stored).revision, args: { id } });
    assert.equal(result.ok, true);
    stored = result.list;
  }
  assert.deepEqual(stored, []);
  assert.deepEqual(readFavorites(stored).list, []);
  assert.equal(apply(stored, { op: "list" }).list.length, 0);
  assert.equal(apply(stored, { op: "delete", revision: readFavorites(stored).revision, args: { id: "my-apps" } }).code, "not-found");
});

test("reorder: accepts only a permutation of the current ids", () => {
  const { revision } = seedState();
  const ok = apply(undefined, { op: "reorder", revision, args: { ids: ["notifications", "pull-requests", "my-apps"] } });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.list.map((entry) => entry.id), ["notifications", "pull-requests", "my-apps"]);
  assert.deepEqual(ok.list[0], FAVORITES_SEED[2], "entries keep their content");
  for (const ids of [[], ["my-apps"], ["pull-requests", "my-apps"], ["pull-requests", "my-apps", "my-apps"], ["pull-requests", "my-apps", "notifications", "x"], ["pull-requests", "my-apps", "nope"]]) {
    assert.equal(apply(undefined, { op: "reorder", revision, args: { ids } }).code, "bad-reorder", JSON.stringify(ids));
  }
});

test("reorder: the identity order reports no change", () => {
  const { revision } = seedState();
  const result = apply(undefined, { op: "reorder", revision, args: { ids: FAVORITES_SEED.map((entry) => entry.id) } });
  assert.equal(result.ok, true);
  assert.equal(result.changed, false);
});

test("mutation with a stale revision conflicts and returns the latest list and revision", () => {
  const first = apply(undefined, { op: "add", revision: seedState().revision, args: { name: "A", url: "https://a.com/" } });
  const stale = apply(first.list, { op: "delete", revision: seedState().revision, args: { id: "my-apps" } });
  assert.equal(stale.ok, false);
  assert.equal(stale.code, "conflict");
  assert.equal(stale.revision, first.revision);
  assert.deepEqual(stale.list, first.list);
});

test("mutations are refused while the stored list has issues; list still works", () => {
  const stored = [{ id: "a", name: "A", url: "https://a.com/" }, { id: "b", name: "B", url: "ftp://bad" }];
  const state = readFavorites(stored);
  const refused = apply(stored, { op: "add", revision: state.revision, args: { name: "C", url: "https://c.com/" } });
  assert.equal(refused.code, "stored-invalid");
  assert.equal(refused.issues.length, 1);
  assert.equal(apply(stored, { op: "list" }).list.length, 1);
  assert.equal(apply("garbage", { op: "delete", revision: "r", args: { id: "a" } }).code, "stored-invalid");
});

test("reducers do not mutate the stored value or the seed", () => {
  const stored = [{ id: "a", name: "A", url: "https://a.com/" }];
  const snapshot = structuredClone(stored);
  apply(stored, { op: "add", revision: readFavorites(stored).revision, args: { name: "B", url: "https://b.com/" } });
  apply(stored, { op: "update", revision: readFavorites(stored).revision, args: { id: "a", name: "Z" } });
  apply(stored, { op: "delete", revision: readFavorites(stored).revision, args: { id: "a" } });
  assert.deepEqual(stored, snapshot);
  const before = structuredClone(FAVORITES_SEED);
  apply(undefined, { op: "delete", revision: seedState().revision, args: { id: "my-apps" } });
  assert.deepEqual(FAVORITES_SEED, before);
});

test("applyFavoritesOperation: null and malformed requests return an error result, never throw", () => {
  for (const bad of [null, undefined, 3, "x", [], {}, { op: "add" }]) {
    const result = apply(undefined, /** @type {any} */ (bad));
    assert.equal(result.ok, false);
    assert.equal(result.code, "bad-request");
  }
});

// ---- handoff fragment

test("parseBrowserHandoff: accepts view=browser with an optional favorite id", () => {
  assert.deepEqual(parseBrowserHandoff("#view=browser"), { ok: true, favoriteId: null });
  assert.deepEqual(parseBrowserHandoff("view=browser"), { ok: true, favoriteId: null });
  assert.deepEqual(parseBrowserHandoff("#view=browser&favorite=my-apps"), { ok: true, favoriteId: "my-apps" });
  assert.deepEqual(parseBrowserHandoff("#favorite=my-apps&view=browser"), { ok: true, favoriteId: "my-apps" });
  assert.deepEqual(parseBrowserHandoff("#view=browser&favorite=my%2Dapps"), { ok: true, favoriteId: "my-apps" });
});

test("parseBrowserHandoff: rejects other views, extra fields, tokens, URLs, bad ids and malformed input", () => {
  const cases = {
    "handoff-type": [null, undefined, 3, {}, `#view=browser&favorite=${"a".repeat(300)}`],
    "handoff-malformed": ["", "#", "#view", "#=browser", "#view=browser&", "#view=%E0%A4%A"],
    "handoff-view": ["#view=files", "#favorite=my-apps", "#view=Browser"],
    "handoff-field": ["#view=browser&token=abc", "#view=browser&url=https%3A%2F%2Fa.com", "#view=browser&favorite=my-apps&x=1"],
    "handoff-duplicate": ["#view=browser&view=browser", "#view=browser&favorite=a&favorite=b"],
    "handoff-id": ["#view=browser&favorite=", "#view=browser&favorite=My%20Apps", "#view=browser&favorite=https%3A%2F%2Fa.com", "#view=browser&favorite=..%2Fx"],
  };
  for (const [code, inputs] of Object.entries(cases)) {
    for (const input of inputs) {
      assert.deepEqual(parseBrowserHandoff(input), { ok: false, code }, String(input).slice(0, 50));
    }
  }
});

test("browserHandoffUrl: builds only the view and the id, and rejects credentials or bad ids", () => {
  assert.equal(browserHandoffUrl("http://127.0.0.1:3333"), "http://127.0.0.1:3333/#view=browser");
  assert.equal(browserHandoffUrl("http://127.0.0.1:3333/ignored/path?x=1", "my-apps"), "http://127.0.0.1:3333/#view=browser&favorite=my-apps");
  assert.throws(() => browserHandoffUrl("http://u:p@127.0.0.1:3333"));
  assert.throws(() => browserHandoffUrl("ftp://127.0.0.1"));
  assert.throws(() => browserHandoffUrl("http://127.0.0.1:3333", "https://a.com"));
  const url = new URL(browserHandoffUrl("http://127.0.0.1:3333", "notifications"));
  assert.deepEqual(parseBrowserHandoff(url.hash), { ok: true, favoriteId: "notifications" });
});

test("resolveHandoffFavorite: finds the favorite, a missing id never navigates", () => {
  assert.equal(resolveHandoffFavorite(FAVORITES_SEED, "my-apps").favorite.url, "https://myapps.microsoft.com/");
  assert.deepEqual(resolveHandoffFavorite(FAVORITES_SEED, null), { ok: true, favorite: null, notice: null });
  const missing = resolveHandoffFavorite(FAVORITES_SEED, "gone");
  assert.equal(missing.ok, false);
  assert.equal(missing.favorite, null);
  assert.ok(missing.notice);
  assert.equal(resolveHandoffFavorite([], "my-apps").ok, false);
});

// ---- settings schema

test("schema: browser.enabled defaults to true, favPages defaults to the seed and stays out of the form", () => {
  const enabled = findSetting("browser.enabled");
  assert.equal(enabled.default, true);
  assert.equal(enabled.type, "boolean");
  assert.equal(enabled.hidden, undefined);
  const fav = findSetting("browser.favPages");
  assert.equal(fav.type, "array");
  assert.equal(fav.hidden, true);
  assert.deepEqual(fav.default, FAVORITES_SEED);
  assert.equal(fav.default.length, 3);
  assert.ok(SECTION_TITLES.browser);
  assert.equal(SETTINGS.filter((spec) => !spec.hidden && spec.section === "browser").length, 1);
  assert.equal(readFavorites(fav.default).issues.length, 0);
});

// ---- stream: control messages

const control = (overrides = {}) => JSON.stringify({ v: 1, id: "r1", op: "nav.reload", tabId: "t1", ...overrides });
const bad = (op, args) => assert.equal(parseControlMessage(control({ op, args })).ok, false, `${op} ${JSON.stringify(args)}`);
const good = (op, args) => assert.equal(parseControlMessage(control({ op, args })).ok, true, `${op} ${JSON.stringify(args)}`);

test("parseControlMessage: accepts every op with valid args", () => {
  const valid = {
    "tab.open": [undefined, { url: "https://a.com/?q=1#f" }],
    "tab.close": [undefined], "tab.select": [undefined], "nav.back": [undefined], "nav.forward": [undefined], "nav.reload": [undefined],
    "nav.goto": [{ url: "https://a.com/" }],
    "view.resize": [{ width: 390, height: 700 }],
    "input.pointer": [{ epoch: 1, type: "down", x: 10.5, y: 20, button: "right", clickCount: 2, modifiers: 3 }, { epoch: 0, type: "move", x: 0, y: 0 }],
    "input.wheel": [{ epoch: 1, x: 1, y: 2, dx: 0, dy: -120 }],
    "input.key": [{ type: "down", key: "Enter", code: "Enter", modifiers: 8 }, { type: "up", key: "a" }],
    "input.text": [{ text: "héllo 😀" }],
    "input.release": [undefined],
    "find.start": [{ term: "needle" }], "find.next": [undefined], "find.prev": [undefined], "find.clear": [undefined],
    "frame.ack": [{ tabId: "t1", epoch: 2, seq: 7 }],
  };
  assert.deepEqual(Object.keys(valid).toSorted(), Object.keys(OPERATIONS).toSorted(), "the test covers every op");
  for (const [op, argsList] of Object.entries(valid)) {
    for (const args of argsList) {
      const message = { v: 1, id: "r1", op, ...(OPERATIONS[op].tabId === "required" ? { tabId: "t1" } : {}), ...(args === undefined ? {} : { args }) };
      const parsed = parseControlMessage(JSON.stringify(message));
      assert.equal(parsed.ok, true, `${op} ${JSON.stringify(args)} ${parsed.message}`);
      assert.deepEqual(Object.keys(parsed.message).toSorted(), OPERATIONS[op].tabId === "required" ? ["args", "id", "op", "tabId", "v"] : ["args", "id", "op", "v"]);
    }
  }
});

test("parseControlMessage: fills pointer defaults", () => {
  const parsed = parseControlMessage(control({ op: "input.pointer", args: { epoch: 1, type: "down", x: 1, y: 2 } }));
  assert.deepEqual(parsed.message.args, { epoch: 1, type: "down", x: 1, y: 2, button: "left", clickCount: 1, modifiers: 0 });
});

test("parseControlMessage: rejects null, non-JSON, wrong shapes and wrong types", () => {
  for (const invalid of [null, undefined, 5, {}, [], "", "null", "[]", "{oops", "5", '"x"', new Uint8Array([0xff, 0xfe]), JSON.stringify([{ v: 1 }])]) {
    const parsed = parseControlMessage(invalid);
    assert.equal(parsed.ok, false, String(invalid));
    assert.ok(ERROR_CODES.includes(parsed.code));
  }
});

test("parseControlMessage: version, id, op, tabId and unknown fields", () => {
  assert.equal(parseControlMessage(control({ v: 2 })).code, "unsupported");
  assert.equal(parseControlMessage(control({ v: undefined })).code, "unsupported");
  assert.equal(parseControlMessage(control({ id: undefined })).code, "bad-request");
  assert.equal(parseControlMessage(control({ id: "a b" })).code, "bad-request");
  assert.equal(parseControlMessage(control({ id: "x".repeat(65) })).code, "bad-request");
  assert.equal(parseControlMessage(control({ op: "eval" })).code, "unsupported");
  assert.equal(parseControlMessage(control({ op: "constructor" })).code, "unsupported");
  assert.equal(parseControlMessage(control({ op: 5 })).code, "unsupported");
  assert.equal(parseControlMessage(control({ tabId: undefined })).code, "bad-request");
  assert.equal(parseControlMessage(control({ tabId: "../x" })).code, "bad-request");
  assert.equal(parseControlMessage(control({ op: "tab.open", tabId: "t1" })).code, "bad-request");
  assert.equal(parseControlMessage(control({ extra: 1 })).code, "bad-request");
  assert.equal(parseControlMessage(control({ args: [] })).code, "bad-request");
  assert.equal(parseControlMessage(control({ args: { x: 1 } })).code, "bad-request");
  assert.equal(parseControlMessage(control({ id: "x y" })).id, null);
  assert.equal(parseControlMessage(control({ op: "eval" })).id, "r1", "a rejected message still reports its id");
});

test("parseControlMessage: size cap counts bytes, for text and for bytes", () => {
  const ok = control() + " ".repeat(MAX_CONTROL_BYTES - control().length);
  assert.equal(new TextEncoder().encode(ok).length, MAX_CONTROL_BYTES);
  assert.equal(parseControlMessage(ok).ok, true);
  assert.equal(parseControlMessage(ok + " ".repeat(200)).code, "bad-request");
  assert.equal(parseControlMessage(new TextEncoder().encode(ok + " ".repeat(200))).code, "bad-request");
  const multibyte = control({ id: "r1" }) + "é".repeat(MAX_CONTROL_BYTES / 2);
  assert.equal(parseControlMessage(multibyte).code, "bad-request", "2-byte characters count as 2 bytes");
  assert.equal(parseControlMessage(new TextEncoder().encode(control())).ok, true, "bytes input works");
});

test("parseControlMessage: command bounds", () => {
  good("view.resize", { width: MAX_VIEWPORT_WIDTH, height: MAX_VIEWPORT_HEIGHT });
  for (const args of [{ width: MAX_VIEWPORT_WIDTH + 1, height: 100 }, { width: 100, height: MAX_VIEWPORT_HEIGHT + 1 }, { width: 0, height: 10 }, { width: -1, height: 10 }, { width: 10.5, height: 10 }, { width: "10", height: 10 }, { width: 10 }, { width: null, height: 10 }, { width: Number.NaN, height: 10 }]) {
    bad("view.resize", args);
  }
  good("input.pointer", { epoch: 1, type: "up", x: MAX_VIEWPORT_WIDTH, y: MAX_VIEWPORT_HEIGHT });
  for (const args of [
    { epoch: 1, type: "up", x: MAX_VIEWPORT_WIDTH + 1, y: 0 }, { epoch: 1, type: "up", x: -1, y: 0 }, { epoch: 1, type: "up", x: 0, y: MAX_VIEWPORT_HEIGHT + 1 },
    { epoch: 1, type: "up", x: null, y: 0 }, { epoch: 1, type: "tap", x: 0, y: 0 }, { epoch: -1, type: "up", x: 0, y: 0 }, { epoch: 1.5, type: "up", x: 0, y: 0 },
    { type: "up", x: 0, y: 0 }, { epoch: 1, type: "up", x: 0, y: 0, button: "back" }, { epoch: 1, type: "up", x: 0, y: 0, clickCount: 4 },
    { epoch: 1, type: "up", x: 0, y: 0, modifiers: 16 }, { epoch: 1, type: "up", x: 0, y: 0, extra: 1 },
  ]) {
    bad("input.pointer", args);
  }
  good("input.wheel", { epoch: 1, x: 1, y: 1, dx: 10000, dy: -10000 });
  bad("input.wheel", { epoch: 1, x: 1, y: 1, dx: 10001, dy: 0 });
  bad("input.wheel", { epoch: 1, x: 1, y: 1, dx: 0, dy: Number.POSITIVE_INFINITY });
  bad("input.wheel", { epoch: 1, x: 1, y: 1, dx: 0 });
  good("input.text", { text: "a".repeat(MAX_TEXT_INPUT) });
  for (const text of ["", "a".repeat(MAX_TEXT_INPUT + 1), "a\u0000b", 5, null]) {
    bad("input.text", { text });
  }
  good("find.start", { term: "a".repeat(MAX_FIND_TERM) });
  for (const term of ["", "a".repeat(MAX_FIND_TERM + 1), "a\nb", "a\u0000", 1, null]) {
    bad("find.start", { term });
  }
  for (const args of [{ type: "press", key: "a" }, { type: "down" }, { type: "down", key: "" }, { type: "down", key: "x".repeat(33) }, { type: "down", key: "a\n" }, { type: "down", key: "a", code: "c".repeat(33) }, { type: "down", key: "a", modifiers: 99 }]) {
    bad("input.key", args);
  }
  for (const url of ["javascript:alert(1)", "file:///etc/passwd", "https://u:p@a.com/", "a.com", "", null, 5, `https://a.com/${"a".repeat(2100)}`]) {
    bad("nav.goto", { url });
    bad("tab.open", { url });
  }
  bad("nav.goto", {});
  bad("nav.reload", { url: "https://a.com/" });
  for (const args of [{ tabId: "t1", epoch: 1 }, { tabId: "t1", seq: 1 }, { tabId: "", epoch: 1, seq: 1 }, { tabId: "t1", epoch: -1, seq: 1 }, { tabId: "t1", epoch: 1, seq: 1.5 }, { tabId: "t1", epoch: 1, seq: 1, x: 1 }]) {
    assert.equal(parseControlMessage(JSON.stringify({ v: 1, id: "a1", op: "frame.ack", args })).ok, false, JSON.stringify(args));
  }
});

test("parseControlMessage: the 16 KiB cap holds the largest legal message", () => {
  const largest = JSON.stringify({ v: 1, id: "x".repeat(64), op: "input.text", tabId: "t".repeat(64), args: { text: "😀".repeat(MAX_TEXT_INPUT / 2) } });
  assert.ok(new TextEncoder().encode(largest).length <= MAX_CONTROL_BYTES, "legal input.text stays under the cap");
});

test("encodeControlMessage: round-trips and refuses what the server would refuse", () => {
  const text = encodeControlMessage({ id: "r9", op: "nav.goto", tabId: "t1", args: { url: "https://a.com/?x=1#y" } });
  assert.equal(parseControlMessage(text).message.args.url, "https://a.com/?x=1#y");
  assert.throws(() => encodeControlMessage({ id: "r9", op: "nav.goto", tabId: "t1", args: { url: "javascript:1" } }));
  assert.throws(() => encodeControlMessage({ id: "r9", op: "nope" }));
});

// ---- stream: server messages

test("server messages: replies and events round-trip through parseServerMessage", () => {
  const ok = parseServerMessage(okReply("r1", { tabId: "t1" }));
  assert.deepEqual(ok, { ok: true, kind: "reply", id: "r1", success: true, result: { tabId: "t1" }, error: null });
  assert.equal(parseServerMessage(okReply("r1")).result, null);
  const err = parseServerMessage(errorReply("r1", "blocked-url", "no"));
  assert.deepEqual(err, { ok: true, kind: "reply", id: "r1", success: false, result: null, error: { code: "blocked-url", message: "no" } });
  assert.equal(parseServerMessage(errorReply("r1", "made-up", "x")).error.code, "internal");
  assert.equal(parseServerMessage(errorReply(null, "bad-request", "x")).id, null);
  assert.equal(errorReply("r1", "internal", "x".repeat(500)).length < 300, true);
  const state = { tabId: "t1", url: "https://a.com/", title: "A", loading: false, canGoBack: true, canGoForward: false };
  assert.deepEqual(parseServerMessage(tabStateEvent(state)), { ok: true, kind: "event", ev: "tab.state", data: state });
  assert.deepEqual(parseServerMessage(JSON.stringify({ v: 1, ev: "tab.closed", tabId: "t1" })).data, { tabId: "t1" });
  assert.deepEqual(parseServerMessage(JSON.stringify({ v: 1, ev: "find.result", tabId: "t1", count: 4, active: 1 })).data, { tabId: "t1", count: 4, active: 1 });
  assert.deepEqual(parseServerMessage(JSON.stringify({ v: 1, ev: "status", code: "unavailable", message: "Chromium is not installed" })).data.code, "unavailable");
  assert.throws(() => tabStateEvent({ tabId: "t1" }));
  assert.throws(() => tabStateEvent(/** @type {any} */ (null)));
});

test("parseServerMessage: rejects malformed input without throwing", () => {
  const invalid = [null, undefined, 5, {}, "", "{oops", "[]", "null", JSON.stringify({ v: 2, ok: true, id: "r1" }), JSON.stringify({ v: 1, ok: "yes", id: "r1" }), JSON.stringify({ v: 1, ok: true, id: "a b" }), JSON.stringify({ v: 1, ok: true, id: "r1", result: [] }), JSON.stringify({ v: 1, ok: false, id: "r1" }), JSON.stringify({ v: 1, ok: false, id: "r1", error: { code: "nope", message: "x" } }), JSON.stringify({ v: 1, ev: "tab.state", tabId: "t1" }), JSON.stringify({ v: 1, ev: "tab.state", tabId: "t1", url: 1, title: "", loading: false, canGoBack: false, canGoForward: false }), JSON.stringify({ v: 1, ev: "find.result", tabId: "t1", count: -1, active: 0 }), JSON.stringify({ v: 1, ev: "mystery" }), "x".repeat(MAX_CONTROL_BYTES + 1)];
  for (const input of invalid) {
    assert.equal(parseServerMessage(input).ok, false, String(input).slice(0, 60));
  }
});

// ---- stream: binary frames

test("frame: encode then decode round-trips the header and image bytes", () => {
  const decoded = decodeFrame(encodeFrame(HEADER, JPEG));
  assert.equal(decoded.ok, true);
  assert.deepEqual(decoded.header, HEADER);
  assert.deepEqual([...decoded.jpeg], [...JPEG]);
  const buffer = encodeFrame(HEADER, JPEG);
  const copy = decodeFrame(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength));
  assert.equal(copy.ok, true, "ArrayBuffer input works");
  assert.equal(decodeFrame(buffer.subarray(0)).ok, true);
});

test("frame: decode works for a view with a byte offset", () => {
  const frame = encodeFrame(HEADER, JPEG);
  const padded = new Uint8Array(frame.length + 9);
  padded.set(frame, 5);
  assert.equal(decodeFrame(padded.subarray(5, 5 + frame.length)).ok, true);
});

test("frame: malformed binary headers are rejected with a code and never throw", () => {
  const cases = {
    "frame-type": [null, undefined, "text", 5, {}, [1, 2, 3]],
    "frame-short": [new Uint8Array(), new Uint8Array([0, 0, 0])],
    "frame-header-size": [new Uint8Array([0, 0, 0, 0, 1, 2, 3, 4]), rawFrame("x".repeat(MAX_FRAME_HEADER_BYTES + 1)), new Uint8Array([0xff, 0xff, 0xff, 0xff, 1, 2, 3])],
    "frame-truncated": [new Uint8Array([0, 0, 0, 10, 1, 2]), (() => { const f = rawFrame(HEADER, new Uint8Array()); return f; })()],
    "frame-header-json": [rawFrame("{oops"), rawFrame("x"), (() => { const f = rawFrame(HEADER); f[4] = 0xff; return f; })()],
    "frame-header-fields": [
      rawFrame("[]"), rawFrame("null"), rawFrame("5"),
      rawFrame({ ...HEADER, v: 2 }), rawFrame({ ...HEADER, tabId: "a b" }), rawFrame({ ...HEADER, tabId: 5 }), rawFrame({ ...HEADER, epoch: -1 }), rawFrame({ ...HEADER, epoch: 1.5 }), rawFrame({ ...HEADER, seq: "1" }),
      rawFrame({ ...HEADER, width: 0 }), rawFrame({ ...HEADER, width: MAX_VIEWPORT_WIDTH + 1 }), rawFrame({ ...HEADER, height: MAX_VIEWPORT_HEIGHT + 1 }),
      rawFrame({ ...HEADER, extra: 1 }), rawFrame({ v: 1, tabId: "t", epoch: 1, seq: 1, width: 1 }),
    ],
    "frame-not-jpeg": [rawFrame(HEADER, new Uint8Array([1, 2, 3, 4, 5])), rawFrame(HEADER, new Uint8Array([0xff, 0xd8]))],
  };
  for (const [code, inputs] of Object.entries(cases)) {
    for (const input of inputs) {
      const result = decodeFrame(/** @type {any} */ (input));
      assert.deepEqual(result, { ok: false, code }, `${code} ${String(input).slice(0, 20)}`);
    }
  }
});

test("frame: the 2 MiB image cap holds on both sides", () => {
  const atCap = new Uint8Array(MAX_FRAME_BYTES);
  atCap.set(JPEG);
  assert.equal(decodeFrame(encodeFrame(HEADER, atCap)).ok, true);
  const over = new Uint8Array(MAX_FRAME_BYTES + 1);
  over.set(JPEG);
  assert.throws(() => encodeFrame(HEADER, over));
  assert.equal(decodeFrame(rawFrame(HEADER, over)).code, "frame-too-large");
  assert.equal(decodeFrame(new Uint8Array(4 + MAX_FRAME_HEADER_BYTES + MAX_FRAME_BYTES + 1)).code, "frame-too-large");
});

test("frame: encodeFrame refuses an invalid header or image", () => {
  assert.throws(() => encodeFrame({ ...HEADER, width: 0 }, JPEG));
  assert.throws(() => encodeFrame({ ...HEADER, extra: 1 }, JPEG));
  assert.throws(() => encodeFrame(/** @type {any} */ (null), JPEG));
  assert.throws(() => encodeFrame(HEADER, new Uint8Array([1, 2, 3, 4])));
  assert.throws(() => encodeFrame(HEADER, /** @type {any} */ ("jpeg")));
});

test("sameFrameKey: matches only the same tab, epoch and seq", () => {
  const key = { tabId: "t1", epoch: 2, seq: 5 };
  assert.equal(sameFrameKey(key, { ...key }), true);
  assert.equal(sameFrameKey(key, { ...key, seq: 4 }), false);
  assert.equal(sameFrameKey(key, { ...key, epoch: 1 }), false);
  assert.equal(sameFrameKey(key, { ...key, tabId: "t2" }), false);
  assert.equal(sameFrameKey(key, null), false);
  assert.equal(sameFrameKey(undefined, key), false);
});
