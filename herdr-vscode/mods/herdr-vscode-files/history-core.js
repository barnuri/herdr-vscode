// GH-04 / GH-05: VS Code's local history. Every save keeps a copy of the file under
// ~/.config/herdr-vscode/history/<key>/ (key = hash of the file path):
//   index.json = { path, entries: [{ id, at, source, hash, size }] }  newest first
//   <id>.txt   = the file text after that save
// The Timeline shows the entries next to the git commits; Restore writes a copy back.
// Pure helpers only (no herdr imports).

export const HISTORY_LIMIT = 50;
// VS Code's workbench.localHistory.maxFileSize default (256 KB).
export const HISTORY_MAX_BYTES = 256 * 1024;
export const HISTORY_INDEX = "index.json";
const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;
const HEX = 16;
const KEY_WIDTH = 8;
const ID_RADIX = 36;

/** FNV-1a 32-bit hash as 8 hex digits. @param {string} text */
export function hashText(text) {
  let hash = FNV_OFFSET;
  const value = String(text ?? "");
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, FNV_PRIME) >>> 0;
  }
  return hash.toString(HEX).padStart(KEY_WIDTH, "0");
}

/** The folder of one file's history. @param {string} home @param {string} path absolute file path */
export function historyDir(home, path) {
  return `${String(home).replace(/\/+$/, "")}/.config/herdr-vscode/history/${hashText(path)}`;
}

/** @param {string} dir @param {string} id */
export const entryFile = (dir, id) => `${dir}/${id}.txt`;

/** A new entry id from the save time; a clash in the same millisecond gets a suffix. @param {number} at @param {{ id: string }[]} entries */
export function newEntryId(at, entries) {
  const base = Math.max(0, Math.floor(at)).toString(ID_RADIX);
  const taken = new Set((entries ?? []).map((entry) => entry.id));
  let id = base;
  for (let n = 1; taken.has(id); n++) {
    id = `${base}-${n}`;
  }
  return id;
}

/**
 * index.json text to entries, newest first. Missing or bad JSON gives [].
 * @param {string|null|undefined} text
 * @returns {{ id: string, at: number, source: string, hash: string, size: number }[]}
 */
export function parseHistoryIndex(text) {
  let data;
  try {
    data = JSON.parse(text || "null");
  } catch {
    return [];
  }
  /** @type {any[]} */
  const entries = Array.isArray(data?.entries) ? data.entries : [];
  return entries
    .filter((entry) => entry && typeof entry.id === "string" && /^[\w-]+$/.test(entry.id) && Number.isFinite(entry.at))
    .map((entry) => ({ id: entry.id, at: entry.at, source: String(entry.source ?? "save"), hash: String(entry.hash ?? ""), size: Number(entry.size ?? 0) }))
    .sort((/** @type {{ at: number }} */ a, /** @type {{ at: number }} */ b) => b.at - a.at);
}

/** @param {string} path @param {{ id: string }[]} entries */
export const stringifyHistoryIndex = (path, entries) => `${JSON.stringify({ path, entries }, null, 2)}\n`;

/**
 * Adds a save. Returns null when nothing should be kept: the text is too big, or it equals the newest
 * entry. Otherwise the new entry, the entries to keep and the ids to delete (over the limit).
 * @param {{ id: string, at: number, source: string, hash: string, size: number }[]} entries newest first
 * @param {string} text
 * @param {number} at
 * @param {{ source?: string, limit?: number, maxBytes?: number }} [options]
 */
export function addHistoryEntry(entries, text, at, { source = "save", limit = HISTORY_LIMIT, maxBytes = HISTORY_MAX_BYTES } = {}) {
  const size = utf8Length(text);
  if (size > maxBytes) {
    return null;
  }
  const hash = hashText(text);
  if (entries[0]?.hash === hash) {
    return null;
  }
  const entry = { id: newEntryId(at, entries), at, source, hash, size };
  const all = [entry, ...entries];
  return { entry, entries: all.slice(0, limit), dropped: all.slice(limit).map((old) => old.id) };
}

/** @param {string} text */
function utf8Length(text) {
  let bytes = 0;
  for (const char of String(text ?? "")) {
    const code = char.codePointAt(0) ?? 0;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/**
 * The Timeline rows: git commits and local saves, newest first. Commit `at` is in seconds, entry `at` in ms.
 * @param {{ hash: string, at: number }[]} commits
 * @param {{ id: string, at: number }[]} entries
 */
export function mergeTimeline(commits, entries) {
  const MS = 1000;
  const rows = [
    ...(commits ?? []).map((commit) => ({ type: "commit", at: commit.at * MS, commit })),
    ...(entries ?? []).map((entry) => ({ type: "local", at: entry.at, entry })),
  ];
  return rows.sort((a, b) => b.at - a.at);
}

// The Timeline source filter: every row, git commits only, or local saves only.
/** @param {any[]} rows @param {string} source */
export function filterTimeline(rows, source) {
  return source === "commit" || source === "local" ? rows.filter((row) => row.type === source) : rows;
}

/** @param {string} source */
export const sourceLabel = (source) => ({ save: "File Saved", autosave: "File Auto Saved", restore: "Before Restore" })[source] ?? "File Saved";
