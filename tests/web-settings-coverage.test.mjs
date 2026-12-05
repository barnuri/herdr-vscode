// Every setting in the schema is either read by the web (a host.settings.get reader under web/ or the web
// shared modules) or marked in WEB_APP_ONLY. A new setting without web support fails here.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { SETTINGS, settingId } from "../shared/settings-schema.js";
import { WEB_APP_ONLY } from "../shared/web-settings-coverage.js";

const ROOT = path.resolve(import.meta.dirname, "..");

/** @param {string} folder @returns {string[]} */
function jsFiles(folder) {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : jsFiles(file);
    return file.endsWith(".js") ? [file] : [];
  });
}

// web/, the web view models (shared/web-*.js, shared/vm-*.js) and git-settings-core.js, which vm-scm-web.js calls.
const SOURCES = [
  ...jsFiles(path.join(ROOT, "web")),
  ...readdirSync(path.join(ROOT, "shared")).filter((name) => /^(web-|vm-).*\.js$|^git-settings-core\.js$/u.test(name)).map((name) => path.join(ROOT, "shared", name)),
].map((file) => ({ file: path.relative(ROOT, file), text: readFileSync(file, "utf8") }));

// A read is a get(...) call. A set(...) call writes and does not count.
const isWrite = (/** @type {string} */ before) => /\bset\(\s*(?:[\w.]+,\s*)?$/u.test(before);

/** @param {{section: string, key: string}} spec @param {string} text */
function readsInFile({ section, key }, text) {
  const escaped = key.replaceAll(".", "\\.");
  // get("section", "key"), read(get, "section", "key"), ["name", "section", "key", normalizer]
  const literal = new RegExp(`["']${section}["']\\s*,\\s*["']${escaped}["']`, "gu");
  for (const match of text.matchAll(literal)) {
    if (!isWrite(text.slice(Math.max(0, match.index - 40), match.index))) return true;
  }
  // get("section", key) in a helper, with the key as a string literal elsewhere in the file
  return new RegExp(`(?:get|getSetting)\\(\\s*["']${section}["']\\s*,\\s*[A-Za-z]`, "u").test(text) && new RegExp(`["']${escaped}["']`, "u").test(text);
}

const readers = (/** @type {{section: string, key: string}} */ spec) => SOURCES.filter(({ text }) => readsInFile(spec, text)).map(({ file }) => file);

// Settings the web server reads straight from the settings.json snapshot, not through host.settings.get.
const SERVER_READERS = new Map([
  ["browser.enabled", { file: "web/server/browser-favorites.js", pattern: /settings\?\.\[FAVORITES_SECTION\]\?\.enabled/u }],
  ["browser.tailnetPeers", { file: "web/server/server.js", pattern: /settings\?\.\[FAVORITES_SECTION\]\?\.tailnetPeers/u }],
  ["browser.favPages", { file: "web/server/browser-favorites.js", pattern: /host\.settings\.update\(FAVORITES_SECTION, FAVORITES_KEY/u }],
]);

const serverReads = (/** @type {string} */ id) => {
  const proof = SERVER_READERS.get(id);
  return Boolean(proof && proof.pattern.test(readFileSync(path.join(ROOT, proof.file), "utf8")));
};

const IDS = new Set(SETTINGS.map(settingId));

test("every WEB_APP_ONLY id is in the schema", () => {
  for (const id of WEB_APP_ONLY) assert.ok(IDS.has(id), `${id} is not in the schema`);
});

test("every applied setting has a web reader", () => {
  const missing = SETTINGS.filter((spec) => spec.applied !== false && !WEB_APP_ONLY.has(settingId(spec)))
    .filter((spec) => readers(spec).length === 0 && !serverReads(settingId(spec)))
    .map(settingId);
  assert.deepEqual(missing, [], `no host.settings.get reader in web/ or shared/web-*.js, shared/vm-*.js: add the web support or add the id to WEB_APP_ONLY in shared/web-settings-coverage.js`);
});

test("no WEB_APP_ONLY id has a web reader", () => {
  const stale = [...WEB_APP_ONLY].filter((id) => {
    const spec = SETTINGS.find((candidate) => settingId(candidate) === id);
    return spec && (readers(spec).length > 0 || serverReads(id));
  });
  assert.deepEqual(stale, [], "the web reads these: remove them from WEB_APP_ONLY");
});
