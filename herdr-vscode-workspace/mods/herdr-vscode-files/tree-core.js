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

/** @param {string} root @param {string} rel */
export function treeTransferPath(root, rel) {
  if (!root.startsWith("/") || !rel || rel.startsWith("/")) {
    return null;
  }
  const path = `${root.replace(/\/+$/, "")}/${rel}`;
  return safeTransferPath(path) ? path : null;
}

/** @param {string} path */
const safeTransferPath = (path) => path.startsWith("/") && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(path);

/** @param {string[]} paths @param {string|null} [on] */
export function treePathDrag(paths, on = null) {
  return paths.length && paths.every(safeTransferPath) ? { paths, options: { on } } : null;
}

/** @param {string} root @param {string} rel @param {(path: string) => string} quote */
export function treeFileReferenceItem(root, rel, quote) {
  const path = treeTransferPath(root, rel);
  if (!path) {
    return null;
  }
  const reference = `@${quote(path)} `;
  return {
    id: "copy-reference",
    icon: "copy",
    label: "Copy @file reference",
    run: (/** @type {{write_to_clipboard: (text: string) => void}} */ cx) => cx.write_to_clipboard(reference),
  };
}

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

/** @type {WeakMap<Set<string>, { prefixes: Set<string>, roots: Set<string> }>} */
const ignoredPrefixes = new WeakMap();

/** @param {Set<string>} ignored @param {string} rel */
export function ignoredPath(ignored, rel) {
  if (!ignored.size) {
    return false;
  }
  if (ignored.has(rel)) {
    return true;
  }
  let prefixes = ignoredPrefixes.get(ignored);
  if (!prefixes) {
    const builtPrefixes = new Set();
    const roots = new Set();
    for (const path of ignored) {
      builtPrefixes.add(path);
      const root = path.split("/", 1)[0];
      if (root) roots.add(root);
      for (let cut = path.indexOf("/"); cut > 0; cut = path.indexOf("/", cut + 1)) {
        builtPrefixes.add(path.slice(0, cut));
      }
    }
    prefixes = { prefixes: builtPrefixes, roots };
    ignoredPrefixes.set(ignored, prefixes);
  }
  const root = rel.split("/", 1)[0];
  if (!prefixes.roots.has(root)) return false;
  for (let i = rel.indexOf("/"); i > 0; i = rel.indexOf("/", i + 1)) {
    if (prefixes.prefixes.has(rel.slice(0, i))) {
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
// "?", "[a-z]", "{a,b}". A pattern without "/" matches the name at any depth (VS Code needs "**/" for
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
    } else if (char === "[" && glob.indexOf("]", i + 2) !== -1 && glob[i + 1] !== "]") {
      const end = glob.indexOf("]", i + 2);
      const body = glob.slice(i + 1, end).replace(/^!/, "^").replace(/[\\[]/g, "\\$&");
      out += `(?!/)[${body}]`;
      i = end;
    } else if (char === "{") {
      const end = glob.indexOf("}", i);
      if (end < 0) {
        out += "\\{";
        continue;
      }
      out += `(?:${glob.slice(i + 1, end).split(",").map((part) => globToRegExp(part).source.slice(1, -1)).join("|")})`;
      i = end;
    } else {
      out += char.replace(/[.+^$()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${out}$`);
}

/** @param {string} glob */
export function anchoredExcludeGlob(glob) {
  const clean = glob.replace(/^\.\//, "").replace(/\/+$/, "");
  const bare = clean.endsWith("/**") ? clean.slice(0, -3) : clean;
  if (!clean || !bare || bare === "**") {
    return clean;
  }
  return glob.startsWith("./") || bare.includes("/") ? clean.replace(/^\//, "") : `**/${clean}`;
}

/** @param {string[]} paths */
export function indexedSiblings(paths) {
  const entries = new Set(paths);
  for (const path of paths) {
    for (let slash = path.lastIndexOf("/"); slash > 0; slash = path.lastIndexOf("/", slash - 1)) {
      const dir = path.slice(0, slash);
      if (entries.has(dir)) {
        break;
      }
      entries.add(dir);
    }
  }
  return (/** @type {string} */ path) => entries.has(path);
}

/** @param {unknown} map */
export function excludeMatcher(map) {
  const entries = map && typeof map === "object" ? Object.entries(/** @type {Record<string, unknown>} */ (map)) : [];
  const rules = entries.flatMap(([glob, value]) => {
    const when = value && typeof value === "object" && "when" in value && typeof value.when === "string" ? value.when : "";
    const pattern = anchoredExcludeGlob(glob);
    if (!pattern || (value !== true && !when)) {
      return [];
    }
    try {
      return [{ regex: globToRegExp(pattern), directory: pattern.endsWith("/**") ? globToRegExp(pattern.slice(0, -3)) : null, when }];
    } catch {
      return []; // Ignore an invalid character range, not the rest of the settings.
    }
  });
  return (/** @type {string} */ rel, dir = false, /** @type {(path: string) => boolean} */ hasSibling = () => false) => {
    for (const rule of rules) {
      if (!rule.regex.test(rel) && !(dir && rule.directory?.test(rel))) {
        continue;
      }
      if (!rule.when) {
        return true;
      }
      const slash = rel.lastIndexOf("/") + 1;
      const name = rel.slice(slash);
      const dot = name.lastIndexOf(".");
      const sibling = rule.when.replaceAll("$(basename)", () => dot > 0 ? name.slice(0, dot) : name);
      if (sibling !== name && sibling !== "." && sibling !== ".." && !sibling.includes("/") && hasSibling(rel.slice(0, slash) + sibling)) {
        return true;
      }
    }
    return false;
  };
}

/** @param {unknown} map */
export function cachedExcludeMatcher(map) {
  const signature = JSON.stringify(map);
  let matches = excludeMatchers.get(signature);
  if (!matches) {
    matches = excludeMatcher(map);
    if (excludeMatchers.size === MAX_EXCLUSION_MATCHERS) {
      const oldest = excludeMatchers.keys().next();
      if (!oldest.done) {
        excludeMatchers.delete(oldest.value);
      }
    }
    excludeMatchers.set(signature, matches);
  }
  return matches;
}

/** @type {Map<string, ReturnType<typeof excludeMatcher>>} */
const excludeMatchers = new Map();
const MAX_EXCLUSION_MATCHERS = 32;

/** @param {unknown} map */
export function hasSiblingExcludes(map) {
  return Boolean(map && typeof map === "object" && Object.values(map).some((entry) => typeof entry?.when === "string" && entry.when));
}

// Ask the matcher for the sibling paths it needs, then check those names on the root's machine.
// Listings omit ignored files, and a sibling need not contain a Search match.
/** @param {ReturnType<typeof excludeMatcher>} matches @param {Iterable<string>} paths */
export function requiredSiblings(matches, paths) {
  /** @type {Set<string>} */
  const needed = new Set();
  for (const rel of paths) {
    excludedPath(matches, rel, true, (path) => { needed.add(path); return false; });
  }
  return [...needed];
}

export const CHECK_SIBLINGS_SCRIPT = 'for p do [ -e "$p" ] || [ -L "$p" ] || continue; printf "%s\\0" "$p"; done; exit 0';

/** @param {Iterable<string>} paths @param {(paths: string[]) => Promise<string>} check */
export async function probeSiblings(paths, check) {
  const maxBatchChars = 16000;
  const batches = [];
  let batch = [];
  let size = 0;
  for (const path of paths) {
    if (size + path.length > maxBatchChars && batch.length) {
      batches.push(batch);
      batch = [];
      size = 0;
    }
    batch.push(path);
    size += path.length + 1;
  }
  if (batch.length) {
    batches.push(batch);
  }
  /** @type {Set<string>} */
  const present = new Set();
  for (const batch of batches) {
    for (const path of (await check(batch)).split("\0")) {
      if (path) {
        present.add(path);
      }
    }
  }
  return (/** @type {string} */ path) => present.has(path);
}

/** @param {ReturnType<typeof excludeMatcher>} matches @param {string} rel @param {boolean} showHidden @param {(path: string) => boolean} hasSibling */
export function excludedPath(matches, rel, showHidden, hasSibling) {
  if (!showHidden && rel.split("/").some((name) => name.startsWith("."))) {
    return true;
  }
  if (matches(rel, false, hasSibling)) {
    return true;
  }
  for (let slash = rel.lastIndexOf("/"); slash > 0; slash = rel.lastIndexOf("/", slash - 1)) {
    if (matches(rel.slice(0, slash), true, hasSibling)) {
      return true;
    }
  }
  return false;
}

/** @param {ReturnType<typeof excludeMatcher>} matches @param {string} parent @param {{name: string, dir: boolean}[]} entries @param {boolean} showHidden @param {((rel: string) => boolean)|null} [ignored] git-ignored check; ignored rows are dropped when given */
export function visibleTreeEntries(matches, parent, entries, showHidden, ignored = null) {
  const prefix = parent ? `${parent}/` : "";
  const names = new Set(entries.map((entry) => entry.name));
  return entries.filter(({ name, dir }) => (showHidden || !name.startsWith("."))
    && !matches(prefix + name, dir, (path) => names.has(path.slice(prefix.length)))
    && !(ignored?.(prefix + name)));
}

const naturalName = (left, right) => left.localeCompare(right, undefined, { numeric: true, sensitivity: "base" });

// explorer.sortOrder: "default" lists folders first, "mixed" sorts folders and files together by
// name, "filesFirst" lists files first. Any other value behaves as "default".
/** @param {{name: string, dir: boolean}[]} entries @param {string} order @returns {{name: string, dir: boolean}[]} */
export function sortTreeEntries(entries, order) {
  const group = (dir) => {
    if (order === "mixed") {
      return 0;
    }
    return dir === (order !== "filesFirst") ? 0 : 1;
  };
  return [...entries].sort((a, b) => group(a.dir) - group(b.dir) || naturalName(a.name, b.name));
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
