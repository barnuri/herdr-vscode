// VS Code's tree layout (abstractTree): an 8px start, `indent` px per level, a 16px twistie
// (reserved for files too), then the icon and the label. Indent guides are 1px lines centred
// under each ancestor's twistie.
export const TREE_START_PX = 8;
export const TWISTIE_PX = 16;
export const TWISTIE_GAP_PX = 2;
export const DEFAULT_INDENT = 16;
export const MIN_INDENT = 0;
export const MAX_INDENT = 40;
export const GUIDES_ALWAYS = "always";
export const GUIDES_ON_HOVER = "onHover";
export const GUIDES_NONE = "none";
const GUIDE_MODES = [GUIDES_ALWAYS, GUIDES_ON_HOVER, GUIDES_NONE];

/** @param {unknown} value */
export function clampIndent(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return DEFAULT_INDENT;
  }
  return Math.min(MAX_INDENT, Math.max(MIN_INDENT, Math.round(number)));
}

/** @param {unknown} value */
export const guideMode = (value) => (GUIDE_MODES.includes(/** @type {string} */ (value)) ? /** @type {string} */ (value) : GUIDES_ALWAYS);

/** @param {Set<string>} ignored @param {string} rel */
export function ignoredPath(ignored, rel) {
  if (!ignored.size) {
    return false;
  }
  if (ignored.has(rel)) {
    return true;
  }
  for (let i = rel.indexOf("/"); i > 0; i = rel.indexOf("/", i + 1)) {
    if (ignored.has(rel.slice(0, i))) {
      return true;
    }
  }
  return false;
}

// Left padding of a row at `depth` (0 = top level).
/** @param {number} depth @param {number} indent */
export const rowPadding = (depth, indent) => TREE_START_PX + depth * indent;

// x of the guide for ancestor `level` (0-based): the centre of that ancestor's twistie.
/** @param {number} level @param {number} indent */
export const guideX = (level, indent) => TREE_START_PX + level * indent + TWISTIE_PX / 2;

// The levels that draw a guide in a row at `depth`, from `firstLevel` on.
/** @param {number} depth @param {number} [firstLevel] */
export function guideLevels(depth, firstLevel = 0) {
  const levels = [];
  for (let level = Math.max(0, firstLevel); level < depth; level++) {
    levels.push(level);
  }
  return levels;
}

// VS Code's list keys (listFocusNext, list.expand, list.collapse ...) on a tree's visible rows.
// `rows`: the visible rows in order, each {key, dir, open, parent} (parent: the key of the row's
// folder row, or null). Returns {select} (the row to select), {toggle} (the folder to open or
// close), {open} (the file to open), or null for a key the tree does not handle.
/**
 * @param {{key: string, dir: boolean, open: boolean, parent: string|null}[]} rows
 * @param {string|null} selected @param {string} keystroke
 * @returns {{select: string}|{toggle: string}|{open: string}|null}
 */
export function treeKeyAction(rows, selected, keystroke) {
  if (!rows.length) {
    return null;
  }
  const index = rows.findIndex((row) => row.key === selected);
  const row = index >= 0 ? rows[index] : null;
  const at = (/** @type {number} */ i) => ({ select: rows[Math.max(0, Math.min(rows.length - 1, i))].key });
  switch (keystroke) {
    case "down":
      return at(index + 1);
    case "up":
      return at(index < 0 ? rows.length - 1 : index - 1);
    case "home":
      return at(0);
    case "end":
      return at(rows.length - 1);
    case "right":
      if (!row?.dir) {
        return row ? null : at(0);
      }
      return row.open ? (rows[index + 1]?.parent === row.key ? at(index + 1) : null) : { toggle: row.key };
    case "left":
      if (row?.dir && row.open) {
        return { toggle: row.key };
      }
      return row?.parent && rows.some((candidate) => candidate.key === row.parent) ? { select: row.parent } : null;
    case "enter":
    case "space":
      if (!row) {
        return null;
      }
      return row.dir ? { toggle: row.key } : { open: row.key };
    default:
      return null;
  }
}

// VS Code's explorer.compactFolders: a chain of folders that each hold only one folder shows as
// one row "a/b/c". `listing(rel)` returns a folder's loaded entries or undefined. Returns the
// rel of the last folder in the chain (rel itself when there is nothing to compact).
/**
 * @param {string} rel @param {(rel: string) => {name: string, dir: boolean}[]|undefined} listing
 * @param {number} [maxDepth]
 */
export function compactChain(rel, listing, maxDepth = 32) {
  let current = rel;
  for (let depth = 0; depth < maxDepth; depth++) {
    const children = listing(current);
    if (!children || children.length !== 1 || !children[0].dir) {
      return current;
    }
    current = current ? `${current}/${children[0].name}` : children[0].name;
  }
  return current;
}

// VS Code's files.exclude: {"**/node_modules": true, "*.log": false}. Glob syntax: "*", "**",
// "?", "{a,b}". A pattern without "/" matches the name at any depth (VS Code needs "**/" for
// that, but its defaults all start with it, so the result is the same).
/** @param {string} glob */
export function globToRegExp(glob) {
  let out = "";
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i];
    if (char === "*" && glob[i + 1] === "*") {
      const slash = glob[i + 2] === "/";
      out += slash ? "(?:.*/)?" : ".*";
      i += slash ? 2 : 1;
    } else if (char === "*") {
      out += "[^/]*";
    } else if (char === "?") {
      out += "[^/]";
    } else if (char === "{") {
      const end = glob.indexOf("}", i);
      if (end < 0) {
        out += "\\{";
        continue;
      }
      out += `(?:${glob.slice(i + 1, end).split(",").map((part) => part.replace(/[.+^$()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*")).join("|")})`;
      i = end;
    } else {
      out += char.replace(/[.+^$()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${out}$`);
}

// A matcher for a files.exclude map: (rel) => true when the path is excluded.
/** @param {unknown} map */
export function excludeMatcher(map) {
  const patterns = map && typeof map === "object" ? Object.entries(/** @type {Record<string, unknown>} */ (map)).filter(([, on]) => on === true).map(([glob]) => glob.replace(/^\.\//, "").replace(/\/+$/, "")) : [];
  const regexes = patterns.filter(Boolean).map((glob) => (glob.includes("/") ? globToRegExp(glob) : globToRegExp(`**/${glob}`)));
  return (/** @type {string} */ rel) => regexes.some((regex) => regex.test(rel));
}

// VS Code's problem decorations: shared("herdr-vscode.checks") ({ [repoTop]: { items: [{ rel,
// level }] } }) as a map of absolute path -> { level, count }. A file gets its own count; each
// folder above it gets the worst level and the sum. "error" beats "warning".
/** @param {unknown} checks @returns {Map<string, {level: string, count: number}>} */
export function problemMarks(checks) {
  /** @type {Map<string, {level: string, count: number}>} */
  const marks = new Map();
  /** @param {string} path @param {string} level */
  const add = (path, level) => {
    const mark = marks.get(path);
    marks.set(path, { level: mark?.level === "error" || level === "error" ? "error" : "warning", count: (mark?.count ?? 0) + 1 });
  };
  for (const [top, check] of Object.entries(checks && typeof checks === "object" ? /** @type {Record<string, any>} */ (checks) : {})) {
    for (const item of Array.isArray(check?.items) ? check.items : []) {
      if (typeof item?.rel !== "string" || !item.rel) {
        continue;
      }
      const level = item.level === "error" ? "error" : "warning";
      const abs = item.rel.startsWith("/") ? item.rel : `${top.replace(/\/+$/, "")}/${item.rel}`;
      for (let path = abs; path && path !== "/"; path = path.slice(0, path.lastIndexOf("/"))) {
        add(path, level);
      }
    }
  }
  return marks;
}

// The guide level that is bright for a row: the level of the selected folder when the row is
// inside it, else null.
/** @param {unknown} rowPath @param {string|null} selectedDir @param {number} selectedDepth */
export function activeGuideLevel(rowPath, selectedDir, selectedDepth) {
  if (!selectedDir || typeof rowPath !== "string" || !rowPath.startsWith(`${selectedDir}/`)) {
    return null;
  }
  return selectedDepth;
}

// Keyboard reach in a tree (AC-01, VS Code list navigation): what a key does to the row `selected`.
// order: the shown row keys, top to bottom; isDir / isOpen describe a key; parentOf gives its folder
// key (null at the top). -> { select?: key, toggle?: key, open?: key } or null for keys it ignores.
/**
 * @param {{ key: string, order: string[], selected: string | null | undefined,
 *   isDir: (key: string) => boolean, isOpen: (key: string) => boolean, parentOf: (key: string) => string | null }} args
 * @returns {{ select?: string, toggle?: string, open?: string } | null}
 */
export function treeKey({ key, order, selected, isDir, isOpen, parentOf }) {
  if (!order.length) {
    return null;
  }
  const at = selected ? order.indexOf(selected) : -1;
  const current = at >= 0 ? order[at] : null;
  const moves = { down: at + 1, up: at - 1, home: 0, end: order.length - 1, pagedown: at + 10, pageup: at - 10 };
  if (key in moves) {
    const index = current === null ? 0 : Math.max(0, Math.min(order.length - 1, moves[/** @type {keyof typeof moves} */ (key)]));
    return order[index] === current ? null : { select: order[index] };
  }
  if (current === null) {
    return null;
  }
  if (key === "right") {
    if (!isDir(current)) {
      return null;
    }
    return isOpen(current) ? (order[at + 1] && parentOf(order[at + 1]) === current ? { select: order[at + 1] } : null) : { toggle: current };
  }
  if (key === "left") {
    if (isDir(current) && isOpen(current)) {
      return { toggle: current };
    }
    const parent = parentOf(current);
    return parent && order.includes(parent) ? { select: parent } : null;
  }
  if (key === "enter" || key === "space") {
    return isDir(current) ? { toggle: current } : { open: current };
  }
  return null;
}
