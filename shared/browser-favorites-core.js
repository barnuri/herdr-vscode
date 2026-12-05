// Browser favorites contract, shared by the web service (the single writer), the native launcher
// and the web client. Pure: no DOM, no herdr, no I/O.
//
// Stored shape: settings.json `browser.favPages` is an array of `{ id, name, url }`.
//   - absent or null value  -> the starter list (FAVORITES_SEED)
//   - `[]`                  -> an empty list (the user deleted everything; never seeded again)
//   - anything else invalid -> read as far as possible, `issues` is not empty, mutations are refused
// Every mutation carries the revision of the list it was based on and returns the committed list.
// Issues and errors never contain a URL: favorites can hold private links.

export const FAVORITES_SECTION = "browser";
export const FAVORITES_KEY = "favPages";

export const MAX_FAVORITES = 100;
export const MAX_FAVORITE_NAME = 80;
export const MAX_FAVORITE_URL = 2048;
export const MAX_FAVORITE_ID = 64;
export const MAX_FAVORITES_BODY_BYTES = 64 * 1024;

// The mod runtime's type lib declares neither URL nor TextEncoder: read them from globalThis, as encoding-core.js does.
const { URL, TextEncoder } = /** @type {any} */ (globalThis);

const ID_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/u;
const CONTROL_CHARACTERS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

/** Public-safe starter list. IDs are part of the contract: the native handoff refers to them. */
export const FAVORITES_SEED = Object.freeze([
  Object.freeze({ id: "pull-requests", name: "Pull requests", url: "https://github.com/pulls" }),
  Object.freeze({ id: "my-apps", name: "My Apps", url: "https://myapps.microsoft.com/" }),
  Object.freeze({ id: "notifications", name: "Notifications", url: "https://github.com/notifications?query=is%3Aunread" }),
]);

/** @typedef {{ id: string, name: string, url: string }} Favorite */
/** @typedef {{ index: number, code: string }} FavoriteIssue */
/** @typedef {{ ok: boolean, value?: string, code?: string }} Checked */

/** @param {unknown} value */
const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** @param {unknown} id */
export const isFavoriteId = (id) => typeof id === "string" && id.length <= MAX_FAVORITE_ID && ID_PATTERN.test(id);

/**
 * Validate a top-level web URL and return its canonical href. Query and fragment stay as given.
 * Canonical means what `new URL` writes: lower-case scheme and host, no default port, `/` for an empty path.
 * @param {unknown} input
 * @returns {Checked}
 */
export function validateWebUrl(input) {
  if (typeof input !== "string") {
    return { ok: false, code: "url-type" };
  }
  const raw = input.trim();
  if (raw === "") {
    return { ok: false, code: "url-empty" };
  }
  if (raw.length > MAX_FAVORITE_URL) {
    return { ok: false, code: "url-too-long" };
  }
  // `new URL` silently drops tabs and newlines, so a URL that holds any is rejected here.
  if (CONTROL_CHARACTERS.test(raw) || /\s/u.test(raw)) {
    return { ok: false, code: "url-characters" };
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, code: "url-invalid" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, code: "url-scheme" };
  }
  if (parsed.username !== "" || parsed.password !== "") {
    return { ok: false, code: "url-credentials" };
  }
  if (parsed.hostname === "") {
    return { ok: false, code: "url-invalid" };
  }
  if (parsed.href.length > MAX_FAVORITE_URL) {
    return { ok: false, code: "url-too-long" };
  }
  return { ok: true, value: parsed.href };
}

/** @param {unknown} input @returns {Checked} */
export function validateFavoriteName(input) {
  if (typeof input !== "string") {
    return { ok: false, code: "name-type" };
  }
  const name = input.trim();
  if (name === "") {
    return { ok: false, code: "name-empty" };
  }
  if (name.length > MAX_FAVORITE_NAME) {
    return { ok: false, code: "name-too-long" };
  }
  if (CONTROL_CHARACTERS.test(name)) {
    return { ok: false, code: "name-characters" };
  }
  return { ok: true, value: name };
}

/** @param {string} name */
function slugify(name) {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 40)
    .replace(/-+$/u, "");
  return slug === "" ? "favorite" : slug;
}

/** @param {string} name @param {ReadonlySet<string>} taken */
export function makeFavoriteId(name, taken) {
  const base = slugify(name);
  if (!taken.has(base)) {
    return base;
  }
  for (let n = 2; ; n += 1) {
    const candidate = `${base}-${n}`;
    if (!taken.has(candidate)) {
      return candidate;
    }
  }
}

/** Fast non-cryptographic 53-bit hash (cyrb53). The revision detects concurrent edits, it is not a secret. */
/** @param {string} text */
function hash53(text) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/** Revision of a list: changes with any id, name, url or order change. @param {ReadonlyArray<Favorite>} list */
export function favoritesRevision(list) {
  const canonical = JSON.stringify(list.map((entry) => [entry.id, entry.name, entry.url]));
  return `r1-${hash53(canonical).toString(16).padStart(14, "0")}`;
}

/**
 * Read a stored `browser.favPages` value.
 * @param {unknown} stored
 * @returns {{ list: Favorite[], source: "default" | "stored" | "invalid", issues: FavoriteIssue[], revision: string }}
 */
export function readFavorites(stored) {
  if (stored === undefined || stored === null) {
    const list = FAVORITES_SEED.map((entry) => ({ ...entry }));
    return { list, source: "default", issues: [], revision: favoritesRevision(list) };
  }
  if (!Array.isArray(stored)) {
    return { list: [], source: "invalid", issues: [{ index: -1, code: "not-array" }], revision: favoritesRevision([]) };
  }
  /** @type {FavoriteIssue[]} */
  const issues = [];
  /** @type {Array<{ id: string | null, name: string, url: string }>} */
  const accepted = [];
  const urls = new Set();
  const ids = new Set();
  if (stored.length > MAX_FAVORITES) {
    issues.push({ index: MAX_FAVORITES, code: "too-many" });
  }
  stored.slice(0, MAX_FAVORITES).forEach((entry, index) => {
    if (!isPlainObject(entry)) {
      issues.push({ index, code: "entry-type" });
      return;
    }
    const name = validateFavoriteName(entry.name);
    if (!name.ok) {
      issues.push({ index, code: name.code });
      return;
    }
    const url = validateWebUrl(entry.url);
    if (!url.ok) {
      issues.push({ index, code: url.code });
      return;
    }
    let id = null;
    if (entry.id !== undefined) {
      if (!isFavoriteId(entry.id)) {
        issues.push({ index, code: "id-invalid" });
        return;
      }
      if (ids.has(entry.id)) {
        issues.push({ index, code: "id-duplicate" });
        return;
      }
      id = entry.id;
      ids.add(id);
    }
    if (urls.has(url.value)) {
      issues.push({ index, code: "url-duplicate" });
      if (id !== null) {
        ids.delete(id);
      }
      return;
    }
    urls.add(url.value);
    accepted.push({ id, name: name.value, url: url.value });
  });
  // An entry written by hand without an id gets a deterministic one, in list order.
  const list = accepted.map((entry) => {
    if (entry.id !== null) {
      return /** @type {Favorite} */ (entry);
    }
    const id = makeFavoriteId(entry.name, ids);
    ids.add(id);
    return { id, name: entry.name, url: entry.url };
  });
  return { list, source: "stored", issues, revision: favoritesRevision(list) };
}

/**
 * Parse a Browser favorites HTTP body (the JSON text of one POST).
 * @param {string} text
 */
export function parseFavoritesBody(text) {
  if (typeof text !== "string") {
    return { ok: false, code: "bad-request", message: "body must be text" };
  }
  if (text.length > MAX_FAVORITES_BODY_BYTES || new TextEncoder().encode(text).length > MAX_FAVORITES_BODY_BYTES) {
    return { ok: false, code: "too-large", message: "body is too large" };
  }
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, code: "bad-request", message: "body is not JSON" };
  }
  return parseFavoritesRequest(value);
}

const OPERATIONS = Object.freeze({
  list: { args: [], mutates: false },
  add: { args: ["name", "url"], mutates: true },
  update: { args: ["id", "name", "url"], mutates: true },
  delete: { args: ["id"], mutates: true },
  reorder: { args: ["ids"], mutates: true },
});

/** @param {string} code @param {string} message */
const fail = (code, message) => ({ ok: false, code, message });

/**
 * Validate a request `{ op, revision?, args? }`. Unknown fields are rejected.
 * @param {unknown} value
 * @returns {{ ok: boolean, code?: string, message?: string, request?: { op: string, revision?: string, args: Record<string, any> } }}
 */
export function parseFavoritesRequest(value) {
  if (!isPlainObject(value)) {
    return fail("bad-request", "request must be an object");
  }
  const request = /** @type {Record<string, unknown>} */ (value);
  for (const key of Object.keys(request)) {
    if (key !== "op" && key !== "revision" && key !== "args") {
      return fail("bad-request", `unknown field ${key}`);
    }
  }
  const op = request.op;
  if (typeof op !== "string" || !Object.hasOwn(OPERATIONS, op)) {
    return fail("bad-request", "unknown op");
  }
  const spec = OPERATIONS[/** @type {keyof typeof OPERATIONS} */ (op)];
  if (spec.mutates && (typeof request.revision !== "string" || request.revision === "" || request.revision.length > 64)) {
    return fail("bad-request", "revision is required");
  }
  if (request.revision !== undefined && typeof request.revision !== "string") {
    return fail("bad-request", "revision must be a string");
  }
  const rawArgs = request.args ?? {};
  if (!isPlainObject(rawArgs)) {
    return fail("bad-request", "args must be an object");
  }
  const args = /** @type {Record<string, unknown>} */ (rawArgs);
  for (const key of Object.keys(args)) {
    if (!spec.args.includes(key)) {
      return fail("bad-request", `unknown arg ${key}`);
    }
  }
  /** @type {Record<string, unknown>} */
  const clean = {};
  if (op === "add" || op === "update") {
    if (op === "update") {
      if (!isFavoriteId(args.id)) {
        return fail("bad-request", "id is invalid");
      }
      clean.id = args.id;
      if (args.name === undefined && args.url === undefined) {
        return fail("bad-request", "update needs a name or a url");
      }
    }
    if (op === "add" || args.name !== undefined) {
      const name = validateFavoriteName(args.name);
      if (!name.ok) {
        return fail("bad-request", name.code);
      }
      clean.name = name.value;
    }
    if (op === "add" || args.url !== undefined) {
      const url = validateWebUrl(args.url);
      if (!url.ok) {
        return fail("bad-request", url.code);
      }
      clean.url = url.value;
    }
  } else if (op === "delete") {
    if (!isFavoriteId(args.id)) {
      return fail("bad-request", "id is invalid");
    }
    clean.id = args.id;
  } else if (op === "reorder") {
    if (!Array.isArray(args.ids) || args.ids.length > MAX_FAVORITES || !args.ids.every(isFavoriteId)) {
      return fail("bad-request", "ids must be a list of favorite ids");
    }
    clean.ids = [...args.ids];
  }
  return { ok: true, request: { op: /** @type {keyof typeof OPERATIONS} */ (op), revision: /** @type {string | undefined} */ (request.revision), args: clean } };
}

/**
 * Apply one operation to a stored value. The result is the list to write (when `changed`) and to return.
 * Errors carry the latest `list` and `revision` once the stored value was read.
 * @param {unknown} stored
 * @param {unknown} rawRequest
 */
export function applyFavoritesOperation(stored, rawRequest) {
  const parsed = parseFavoritesRequest(rawRequest);
  if (!parsed.ok) {
    return parsed;
  }
  const { op, revision, args } = parsed.request;
  const state = readFavorites(stored);
  const latest = { list: state.list, revision: state.revision, source: state.source };
  if (op === "list") {
    return { ok: true, op, changed: false, issues: state.issues, ...latest };
  }
  if (state.issues.length > 0) {
    return { ok: false, code: "stored-invalid", message: "stored favorites are invalid; fix settings.json", issues: state.issues, ...latest };
  }
  if (revision !== state.revision) {
    return { ok: false, code: "conflict", message: "favorites changed; reload and retry", ...latest };
  }
  const list = state.list.map((entry) => ({ ...entry }));
  const findIndex = (/** @type {unknown} */ id) => list.findIndex((entry) => entry.id === id);
  /** @param {Favorite[]} next @param {string} [id] */
  const done = (next, id) => ({
    ok: true,
    op,
    changed: favoritesRevision(next) !== state.revision,
    list: next,
    revision: favoritesRevision(next),
    source: /** @type {"stored"} */ ("stored"),
    issues: /** @type {FavoriteIssue[]} */ ([]),
    ...(id === undefined ? {} : { id }),
  });
  /** @param {string} code @param {string} message */
  const refuse = (code, message) => ({ ok: false, code, message, ...latest });

  if (op === "add") {
    if (list.length >= MAX_FAVORITES) {
      return refuse("limit", "too many favorites");
    }
    const duplicate = list.find((entry) => entry.url === args.url);
    if (duplicate) {
      return { ...refuse("duplicate-url", "a favorite with this URL exists"), id: duplicate.id };
    }
    const id = makeFavoriteId(/** @type {string} */ (args.name), new Set(list.map((entry) => entry.id)));
    list.push({ id, name: /** @type {string} */ (args.name), url: /** @type {string} */ (args.url) });
    return done(list, id);
  }
  if (op === "update") {
    const index = findIndex(args.id);
    if (index < 0) {
      return refuse("not-found", "no favorite with this id");
    }
    const next = { ...list[index] };
    if (args.name !== undefined) {
      next.name = /** @type {string} */ (args.name);
    }
    if (args.url !== undefined) {
      next.url = /** @type {string} */ (args.url);
    }
    const duplicate = list.find((entry, i) => i !== index && entry.url === next.url);
    if (duplicate) {
      return { ...refuse("duplicate-url", "a favorite with this URL exists"), id: duplicate.id };
    }
    list[index] = next;
    return done(list, next.id);
  }
  if (op === "delete") {
    const index = findIndex(args.id);
    if (index < 0) {
      return refuse("not-found", "no favorite with this id");
    }
    list.splice(index, 1);
    return done(list, /** @type {string} */ (args.id));
  }
  // reorder: must be a permutation of the current ids
  const ids = /** @type {string[]} */ (args.ids);
  const known = new Set(list.map((entry) => entry.id));
  if (ids.length !== list.length || new Set(ids).size !== ids.length || !ids.every((id) => known.has(id))) {
    return refuse("bad-reorder", "ids must list every favorite exactly once");
  }
  const byId = new Map(list.map((entry) => [entry.id, entry]));
  return done(ids.map((id) => /** @type {Favorite} */ (byId.get(id))));
}

// Native-to-web handoff: `#view=browser` or `#view=browser&favorite=<id>`. The fragment carries
// only the favorite id: never a token and never a destination URL.
export const HANDOFF_VIEW = "browser";

/**
 * @param {unknown} hash a location hash, with or without the leading `#`
 * @returns {{ ok: true, favoriteId: string | null } | { ok: false, code: string }}
 */
export function parseBrowserHandoff(hash) {
  if (typeof hash !== "string" || hash.length > 256) {
    return { ok: false, code: "handoff-type" };
  }
  const text = hash.startsWith("#") ? hash.slice(1) : hash;
  /** @type {Map<string, string>} */
  const fields = new Map();
  for (const part of text.split("&")) {
    const equals = part.indexOf("=");
    if (equals <= 0) {
      return { ok: false, code: "handoff-malformed" };
    }
    let key;
    let value;
    try {
      key = decodeURIComponent(part.slice(0, equals));
      value = decodeURIComponent(part.slice(equals + 1));
    } catch {
      return { ok: false, code: "handoff-malformed" };
    }
    if (fields.has(key)) {
      return { ok: false, code: "handoff-duplicate" };
    }
    fields.set(key, value);
  }
  if (fields.get("view") !== HANDOFF_VIEW) {
    return { ok: false, code: "handoff-view" };
  }
  for (const key of fields.keys()) {
    if (key !== "view" && key !== "favorite") {
      return { ok: false, code: "handoff-field" };
    }
  }
  if (!fields.has("favorite")) {
    return { ok: true, favoriteId: null };
  }
  const favoriteId = fields.get("favorite");
  if (!isFavoriteId(favoriteId)) {
    return { ok: false, code: "handoff-id" };
  }
  return { ok: true, favoriteId: /** @type {string} */ (favoriteId) };
}

/**
 * The URL a native launcher opens. `base` is an origin such as `http://127.0.0.1:3333`.
 * @param {string} base @param {string | null} [favoriteId]
 */
export function browserHandoffUrl(base, favoriteId = null) {
  const origin = new URL(base);
  if ((origin.protocol !== "http:" && origin.protocol !== "https:") || origin.username !== "" || origin.password !== "") {
    throw new Error("browser handoff: base must be an http(s) origin without credentials");
  }
  if (favoriteId !== null && !isFavoriteId(favoriteId)) {
    throw new Error("browser handoff: invalid favorite id");
  }
  const fragment = favoriteId === null ? `view=${HANDOFF_VIEW}` : `view=${HANDOFF_VIEW}&favorite=${encodeURIComponent(favoriteId)}`;
  return `${origin.origin}/#${fragment}`;
}

/**
 * Resolve a handoff against the current admitted list. The id is consumed by the caller once.
 * An unknown id never navigates: the caller shows a blank tab and the notice.
 * @param {ReadonlyArray<Favorite>} list @param {string | null} favoriteId
 */
export function resolveHandoffFavorite(list, favoriteId) {
  if (favoriteId === null) {
    return { ok: true, favorite: null, notice: null };
  }
  const favorite = list.find((entry) => entry.id === favoriteId);
  if (!favorite) {
    return { ok: false, favorite: /** @type {Favorite | null} */ (null), notice: "That favorite no longer exists. Pick one from the list." };
  }
  return { ok: true, favorite, notice: null };
}
