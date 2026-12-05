// Browser favorites on the web service: the single writer of `browser.favPages` in settings.json.
// Every operation is one serialized settings transaction on the node host (host-node.js `settings.update`):
// read the file again, apply the operation against that fresh list, replace the file atomically. A stale
// revision gets a conflict with the latest list. No other settings file exists, and unrelated settings stay.
//
// The handlers return `{ status, body }` for a route to send. They do not read headers: the route must run
// the Browser access guard (browser-access.js) first. Responses never hold a settings.json error text,
// which can quote a favorite's URL.
import { FAVORITES_KEY, FAVORITES_SECTION, MAX_FAVORITES, applyFavoritesOperation, parseFavoritesBody, validateFavoriteName, validateWebUrl } from "../../shared/browser-favorites-core.js";

/** @typedef {ReturnType<typeof import("./host-node.js").createNodeHost>} NodeHost */
/** @typedef {{ status: number, body: Record<string, any> }} FavoritesResponse */

const STATUS_BY_CODE = Object.freeze(/** @type {Record<string, number>} */ ({
  "bad-request": 400,
  "bad-reorder": 400,
  "too-large": 413,
  "not-found": 404,
  conflict: 409,
  "duplicate-url": 409,
  limit: 409,
  "stored-invalid": 409,
  "browser-disabled": 403,
  "settings-unreadable": 503,
  "write-failed": 500,
}));

/** @param {string} code @param {string} message @param {Record<string, any>} [extra] @returns {FavoritesResponse} */
const failure = (code, message, extra = {}) => ({ status: STATUS_BY_CODE[code] ?? 400, body: { ok: false, code, message, ...extra } });

/** @param {any} result an applyFavoritesOperation result @returns {FavoritesResponse} */
function toResponse(result) {
  if (result.ok) {
    const { list, revision, source, issues, changed, op, id } = result;
    return { status: 200, body: { ok: true, op, changed, list, revision, source, issues, ...(id === undefined ? {} : { id }) } };
  }
  const { code, message, ...rest } = result;
  return failure(code, message, rest);
}

/** Browser is on when `browser.enabled` is not false. An unreadable settings file means off (fail closed). @param {Record<string, any>} settings */
const enabledIn = (settings) => settings?.[FAVORITES_SECTION]?.enabled !== false;

/** Whether the Browser may run now, from the settings the host last read. @param {NodeHost} host */
export function isBrowserEnabled(host) {
  return host.settings.status().error === null && enabledIn(host.settingsSnapshot());
}

/**
 * Runs one favorites request (`{ op, revision?, args? }`, already parsed JSON or not) as one settings transaction.
 * @param {NodeHost} host @param {unknown} request
 * @returns {Promise<FavoritesResponse>}
 */
export async function handleFavoritesRequest(host, request) {
  try {
    return await host.settings.update(FAVORITES_SECTION, FAVORITES_KEY, (stored, all) => {
      if (!enabledIn(all)) {
        return { write: false, result: failure("browser-disabled", "the browser is disabled") };
      }
      const result = applyFavoritesOperation(stored, request);
      return result.ok && result.changed ? { write: true, value: result.list, result: toResponse(result) } : { write: false, result: toResponse(result) };
    });
  } catch (error) {
    return /** @type {Error} */ (error)?.message?.includes("keeps changing")
      ? failure("conflict", "settings.json keeps changing; try again")
      : failure(host.settings.status().error ? "settings-unreadable" : "write-failed", host.settings.status().error ? "settings.json cannot be read" : "settings.json cannot be written");
  }
}

/** @param {NodeHost} host @param {string} text the JSON body of one POST @returns {Promise<FavoritesResponse>} */
export async function handleFavoritesBody(host, text) {
  const parsed = parseFavoritesBody(text);
  if (!parsed.ok) {
    return failure(/** @type {string} */ (parsed.code), /** @type {string} */ (parsed.message));
  }
  return handleFavoritesRequest(host, parsed.request);
}

// ---- Local seed import -------------------------------------------------------------------------------------

const SECRET_KEY_LONG = /(?:token|password|passwd|secret|api[_-]?key|autologin|authorization|sessionid|signature|jwt|bearer)$/iu;
const SECRET_KEY_SHORT = /(?:^|[_.-])(?:auth|key|code|sid|sig|session|pwd)$/iu;
const AUTOLOGIN_PATH = /auto[-_]?login/iu;
const INTERNAL_SUFFIXES = [".local", ".localhost", ".internal", ".lan", ".home", ".intranet", ".corp", ".localdomain"];

/** @param {string} hostname a `URL` hostname (IPv6 in brackets, IPv4 normalized) */
function isInternalHost(hostname) {
  const host = hostname.toLowerCase().replace(/\.$/u, "");
  if (host === "localhost" || INTERNAL_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    return true;
  }
  if (host.startsWith("[")) {
    const inner = host.slice(1, -1);
    return inner === "::" || inner === "::1" || /^f[cd]/u.test(inner) || /^fe[89ab]/u.test(inner) || inner.startsWith("::ffff:");
  }
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/u.exec(host);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  // A name without a dot is a search-domain host inside some network.
  return !host.includes(".");
}

/** @param {URLSearchParams} params */
const hasSecretParam = (params) => [...params.keys()].some((key) => SECRET_KEY_LONG.test(key) || SECRET_KEY_SHORT.test(key));

/**
 * Why an import source URL must not be imported without review, or null. `credentials` is never imported;
 * `internal` only when the operator reviews the list and passes `includeInternal`.
 * @param {string} href a canonical http(s) URL
 * @returns {"credentials" | "internal" | null}
 */
export function classifyImportUrl(href) {
  const url = new URL(href);
  const fragment = url.hash.slice(1);
  if (url.username || url.password || AUTOLOGIN_PATH.test(url.pathname) || hasSecretParam(url.searchParams) || (fragment.includes("=") && hasSecretParam(new URLSearchParams(fragment)))) {
    return "credentials";
  }
  return isInternalHost(url.hostname) ? "internal" : null;
}

/**
 * Merge the two local source lists into the entries to import. Pure: it reads nothing and reports counts only.
 * Source order is kept (config entries, then standalone entries that are new). An equal canonical URL keeps the config
 * position and takes the standalone title. Entries with credentials or an autologin link are always dropped.
 * @param {{ config: unknown, standalone: unknown, includeInternal?: boolean }} input
 *   `config`: the parsed config.json (only `browser.favPages` `{name,url}` is read). `standalone`: the parsed `[{title,url}]` file.
 */
export function planFavoritesImport({ config, standalone, includeInternal = false }) {
  const counts = { configRead: 0, standaloneRead: 0, invalid: 0, duplicates: 0, skippedCredentials: 0, skippedInternal: 0, importable: 0 };
  /** @type {Map<string, { name: string, url: string }>} */
  const byUrl = new Map();
  /** @param {unknown} entries @param {"name" | "title"} nameField @param {boolean} replace */
  const take = (entries, nameField, replace) => {
    if (!Array.isArray(entries)) {
      return 0;
    }
    for (const entry of entries) {
      const record = entry !== null && typeof entry === "object" ? /** @type {Record<string, unknown>} */ (entry) : {};
      const name = validateFavoriteName(record[nameField]);
      const url = validateWebUrl(record.url);
      if (!url.ok && url.code === "url-credentials") {
        counts.skippedCredentials += 1;
        continue;
      }
      if (!name.ok || !url.ok) {
        counts.invalid += 1;
        continue;
      }
      const reason = classifyImportUrl(/** @type {string} */ (url.value));
      if (reason === "credentials" || (reason === "internal" && !includeInternal)) {
        counts[reason === "credentials" ? "skippedCredentials" : "skippedInternal"] += 1;
        continue;
      }
      const known = byUrl.get(/** @type {string} */ (url.value));
      if (known) {
        counts.duplicates += 1;
        if (replace) {
          known.name = /** @type {string} */ (name.value);
        }
        continue;
      }
      byUrl.set(/** @type {string} */ (url.value), { name: /** @type {string} */ (name.value), url: /** @type {string} */ (url.value) });
    }
    return entries.length;
  };
  const favPages = config !== null && typeof config === "object" ? /** @type {any} */ (config).browser?.favPages : undefined;
  counts.configRead = take(favPages, "name", false);
  counts.standaloneRead = take(standalone, "title", true);
  const entries = [...byUrl.values()];
  counts.importable = entries.length;
  return { entries, counts };
}

/**
 * Add the entries whose URL is not in the favorites yet, through the Browser API only. It never changes, renames or
 * removes an existing favorite. It retries once on a stale revision.
 * @param {(body: Record<string, unknown>) => Promise<FavoritesResponse>} send one POST /browser/favorites
 * @param {Array<{ name: string, url: string }>} entries
 */
export async function mergeFavoritesViaApi(send, entries) {
  const result = { added: 0, alreadyPresent: 0, failed: 0, stoppedAtLimit: false };
  let state = await send({ op: "list" });
  if (!state.body.ok) {
    return { ...result, failed: entries.length, error: String(state.body.code) };
  }
  for (const entry of entries) {
    const { list, revision } = state.body;
    if (list.some((/** @type {{ url: string }} */ favorite) => favorite.url === entry.url)) {
      result.alreadyPresent += 1;
      continue;
    }
    if (list.length >= MAX_FAVORITES) {
      result.stoppedAtLimit = true;
      result.failed += 1;
      continue;
    }
    let reply = await send({ op: "add", revision, args: { name: entry.name, url: entry.url } });
    if (reply.body.code === "conflict" && Array.isArray(reply.body.list)) {
      if (reply.body.list.some((/** @type {{ url: string }} */ favorite) => favorite.url === entry.url)) {
        result.alreadyPresent += 1;
        state = { status: 200, body: { ...reply.body, ok: true } };
        continue;
      }
      reply = await send({ op: "add", revision: reply.body.revision, args: { name: entry.name, url: entry.url } });
    }
    if (reply.body.ok) {
      result.added += 1;
      state = reply;
    } else if (reply.body.code === "duplicate-url") {
      result.alreadyPresent += 1;
      state = { status: 200, body: { ...reply.body, ok: true } };
    } else {
      result.failed += 1;
      if (Array.isArray(reply.body.list)) {
        state = { status: 200, body: { ...reply.body, ok: true } };
      }
    }
  }
  return result;
}
