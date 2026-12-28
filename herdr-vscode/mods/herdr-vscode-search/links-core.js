// File paths in text, like VS Code's terminal and editor link detection: absolute, ~/, ./ and
// ../, repo-relative (a/b.ts) and bare file names (README.md), with an optional :line[:col],
// #Lline[Ccol], (line,column) or " (line N)". URLs are not paths.

import { resolvePath, parentOf } from "./ws-core.js";
import { fileLocation } from "./text-core.js";

const PATH_CHAR = /[^\s#:"'`()<>[\]{},;|*?]/;
const NAME_CHAR = /[\w.-]/;
const WORD_CHAR = /\w/;
const LETTER = /[A-Za-z]/;
const MAX_EXTENSION = 10;
const MAX_LINK_LINE = 2000;
const LINK_CACHE_LIMIT = 4000;
const POSITION = /^(?::(\d+)(?::(\d+))?|#L(\d+)(?:C(\d+))?|,? \(?line (\d+)(?:, col(?:umn)? (\d+))?\)?|\((\d+),\s*(\d+)\))/;
const TRAILING = /[.,;:!?'")\]}>]+$/;
const URL_SCHEME_BEFORE = /[A-Za-z][\w+.-]*:\/\/\S*$/;
const URL_HOST_BEFORE = /\bwww\.\S*$|[\w-]@\S*$/;
const URL_LOOKBEHIND = 200;
const URL_TARGET = /^(?:[A-Za-z][\w+.-]*:|\/\/|#|mailto:)/;
const BARE_FILE_LOCATION = /^[\w.-]+\.[\w-]+:\d+(?::\d+)?(?:#.*)?$/;
const BEFORE_PATH = /[\w~./@$%-]/;
const HAS_LETTER = /[A-Za-z]/;
/** @type {{line: null, col: null}} */
const NO_LOCATION = { line: null, col: null };

/** @param {string} text @param {number} end */
const position = (text, end) => {
  const match = POSITION.exec(text.slice(end, end + 32));
  if (!match) {
    return { end, line: null, col: null };
  }
  const location = fileLocation(Number(match[1] ?? match[3] ?? match[5] ?? match[7]), Number(match[2] ?? match[4] ?? match[6] ?? match[8]));
  return { end: end + match[0].length, ...(location ?? NO_LOCATION) };
};

/** @param {import('herdr').LinkClick} click */
export function nativeFileTarget({ link, source }) {
  if (source.machine || link.kind !== "file" || !link.path?.startsWith("/")) {
    return null;
  }
  return { path: link.path, space: source.space, ...(fileLocation(link.line, link.column) ?? NO_LOCATION) };
}

// Path candidates in `text`: [{ start, end, path, line, col }], end covering the position too.
// Only the first MAX_LINK_LINE chars are scanned. Results are cached by text: do not mutate them.
/** @param {unknown} text */
export function findPathLinks(text) {
  const source = String(text ?? "");
  if (!source.includes("/") && !source.includes(".") && !source.includes("~") && !source.includes("@")) {
    return [];
  }
  let links = linkCache.get(source);
  if (!links) {
    if (linkCache.size >= LINK_CACHE_LIMIT) {
      linkCache.clear();
    }
    links = scanPathLinks(source);
    linkCache.set(source, links);
  }
  return links;
}

/** @typedef {{start: number, end: number, path: string, line: number|null, col: number|null}} PathLink */
/** @type {Map<string, PathLink[]>} */
const linkCache = new Map();

/** @param {string} source @returns {PathLink[]} */
function scanPathLinks(source) {
  /** @type {PathLink[]} */
  const out = [];
  const scanned = source.slice(0, MAX_LINK_LINE);
  for (const [start, matchEnd] of pathMatches(scanned)) {
    if (matchEnd === scanned.length && scanned.length < source.length) {
      break;
    }
    const match = scanned.slice(start, matchEnd);
    if (start > 0 && BEFORE_PATH.test(source[start - 1])) {
      continue;
    }
    if (inUrl(source, start, matchEnd)) {
      continue;
    }
    const path = match.replace(TRAILING, "");
    if (!path || path === "/" || path === "~" || /^\.+\/?$/.test(path) || !HAS_LETTER.test(path)) {
      continue;
    }
    const at = position(source, start + path.length);
    out.push({ start, end: at.end, path, line: at.line, col: at.col });
  }
  return out;
}

// A match has no ":" or space, so a scheme's "://" starts before it: test the scheme only up
// to start + 2, which keeps the test linear on long paths.
/** @param {string} source @param {number} start @param {number} end */
function inUrl(source, start, end) {
  const from = Math.max(0, start - URL_LOOKBEHIND);
  return URL_SCHEME_BEFORE.test(source.slice(from, Math.min(end, start + 2)))
    || URL_HOST_BEFORE.test(source.slice(from, end));
}

// The [start, end) spans the global regex
//   (?:~|\.{1,2})?\/P+ | P+\/P+ | [\w.-]*\w\.[A-Za-z]\w{0,9}   (P: a path char)
// would match, found in linear time: a backtracking regex is quadratic on long runs.
/** @param {string} text @returns {[number, number][]} */
function pathMatches(text) {
  const length = text.length;
  const isPath = new Uint8Array(length);
  const isName = new Uint8Array(length);
  for (let index = 0; index < length; index++) {
    isPath[index] = PATH_CHAR.test(text[index]) ? 1 : 0;
    isName[index] = NAME_CHAR.test(text[index]) ? 1 : 0;
  }
  const pathRunEnd = new Int32Array(length + 1).fill(length);
  const slashAhead = new Uint8Array(length + 1);
  const lastExtension = new Int32Array(length + 1).fill(-1);
  for (let index = length - 1; index >= 0; index--) {
    if (!isPath[index]) {
      pathRunEnd[index] = index;
      continue;
    }
    const runEnd = isPath[index + 1] ? pathRunEnd[index + 1] : index + 1;
    pathRunEnd[index] = runEnd;
    const next = index + 1;
    slashAhead[index] = next < runEnd && ((text[next] === "/" && next <= runEnd - 2) || slashAhead[next]) ? 1 : 0;
    if (isName[index]) {
      const extensionAt = WORD_CHAR.test(text[index]) && text[index + 1] === "." && LETTER.test(text[index + 2] ?? "");
      lastExtension[index] = isName[next] && lastExtension[next] >= 0 ? lastExtension[next] : extensionAt ? index : -1;
    }
  }
  /** @type {[number, number][]} */
  const spans = [];
  let index = 0;
  while (index < length) {
    const runEnd = pathRunEnd[index];
    const end = isPath[index] && (startsRootedPath(text, index, runEnd) || slashAhead[index])
      ? runEnd
      : lastExtension[index] >= 0 ? extensionEnd(text, lastExtension[index]) : -1;
    if (end < 0) {
      index++;
      continue;
    }
    spans.push([index, end]);
    index = end;
  }
  return spans;
}

// ~/a, ./a, ../a or /a starting at `index`, with at least one path char after the slash.
/** @param {string} text @param {number} index @param {number} runEnd */
function startsRootedPath(text, index, runEnd) {
  const slashAt = [index, index + 1, index + 2].find((at) => text[at] === "/");
  if (slashAt === undefined || slashAt + 1 >= runEnd) {
    return false;
  }
  const prefix = text.slice(index, slashAt);
  return prefix === "" || prefix === "~" || prefix === "." || prefix === "..";
}

// End of `name.ext` whose last name char is at `wordAt`: the letter after the dot and up to
// MAX_EXTENSION - 1 more word chars.
/** @param {string} text @param {number} wordAt */
function extensionEnd(text, wordAt) {
  let end = wordAt + 3;
  while (end < wordAt + 2 + MAX_EXTENSION && WORD_CHAR.test(text[end] ?? "")) {
    end++;
  }
  return end;
}

// A markdown link target to a local file: { path, line, col }, or null for URLs and #anchors.
/** @param {unknown} target */
export function parseLinkTarget(target) {
  const raw = decodeOrKeep(markdownLinkText(target));
  if (!raw || (URL_TARGET.test(raw) && !raw.startsWith("file://") && !BARE_FILE_LOCATION.test(raw))) {
    return null;
  }
  const value = raw.replace(/^file:\/\/(?:localhost(?=\/))?/i, "");
  if (raw.startsWith("file://") && !value.startsWith("/")) {
    return null;
  }
  const hash = /#L(\d+)(?:C(\d+))?$|#.*$/.exec(value);
  const base = hash ? value.slice(0, hash.index) : value;
  const suffix = /:(\d+)(?::(\d+))?$|\((\d+),\s*(\d+)\)$/.exec(base);
  const path = suffix ? base.slice(0, suffix.index) : base;
  const location = hash?.[1] ? fileLocation(Number(hash[1]), Number(hash[2])) : fileLocation(Number(suffix?.[1] ?? suffix?.[3]), Number(suffix?.[2] ?? suffix?.[4]));
  return path ? { path, ...(location ?? NO_LOCATION) } : null;
}

/** @param {unknown} target */
const markdownLinkText = (target) => String(target ?? "").trim().replace(/^<|>$/g, "");

/** @param {unknown} target */
export const isMarkdownFragment = (target) => markdownLinkText(target).startsWith("#");

// `text` URI-decoded, or as is when it has a stray "%".
/** @param {string} text */
function decodeOrKeep(text) {
  try {
    return decodeURI(text);
  } catch {
    return text;
  }
}

// Where `path` may be, most likely first: ~ is home, ./ and ../ the file's folder, a bare
// path the file's folder and then the repo root.
/** @param {string} path @param {{fileDir?: string|null, root?: string|null, home?: string|null}} options */
export function pathCandidates(path, { fileDir = null, root = null, home = null } = {}) {
  if (path.startsWith("/")) {
    return [resolvePath("/", path)];
  }
  if (path === "~" || path.startsWith("~/")) {
    return home ? [resolvePath(home, path.slice(2))] : [];
  }
  const bases = path.startsWith("./") || path.startsWith("../") ? [fileDir ?? root] : [fileDir, root];
  return [...new Set(bases.filter(Boolean).map((base) => resolvePath(base, path)))];
}

// An absolute file as { root, rel } under the longest matching root, else its own folder.
/** @param {string} abs @param {string[]} [roots] */
export function splitRoot(abs, roots = []) {
  const root = roots
    .filter((candidate) => candidate && (abs === candidate || abs.startsWith(`${candidate.replace(/\/$/, "")}/`)))
    .sort((a, b) => b.length - a.length)[0];
  if (root) {
    return { root, rel: abs.slice(root.replace(/\/$/, "").length + 1) };
  }
  return { root: parentOf(abs), rel: abs.slice(parentOf(abs).replace(/\/$/, "").length + 1) };
}

// The folders the Explorer must expand to show `rel`: "a/b/c.ts" -> ["a", "a/b"].
/** @param {unknown} rel */
export function parentDirs(rel) {
  const parts = String(rel ?? "").split("/").slice(0, -1);
  return parts.map((_part, index) => parts.slice(0, index + 1).join("/"));
}

// `runs` ([{text, kind}]) cut at the link edges; link parts carry `link`.
/**
 * @param {{text: string, kind: string}[]} runs
 * @param {{start: number, end: number}[]} links
 */
export function splitRunsAtLinks(runs, links) {
  if (!links.length) {
    return runs;
  }
  /** @type {({text: string, kind: string, link?: {start: number, end: number}})[]} */
  const out = [];
  let at = 0;
  for (const run of runs) {
    let from = 0;
    const end = at + run.text.length;
    for (const link of links) {
      if (link.end <= at + from || link.start >= end) {
        continue;
      }
      const linkFrom = Math.max(link.start - at, from);
      const linkTo = Math.min(link.end - at, run.text.length);
      if (linkFrom > from) {
        out.push({ text: run.text.slice(from, linkFrom), kind: run.kind });
      }
      out.push({ text: run.text.slice(linkFrom, linkTo), kind: run.kind, link });
      from = linkTo;
    }
    if (from < run.text.length) {
      out.push({ text: run.text.slice(from), kind: run.kind });
    }
    at = end;
  }
  return out;
}
