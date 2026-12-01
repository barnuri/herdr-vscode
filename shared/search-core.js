// The Search view (herdr-vscode-search): git grep arguments for a query, and its output parsed into files
// and matches.

const BASE_GREP_ARGS = ["grep", "-n", "-I", "--column", "--no-color", "--untracked", "--full-name"];
const GREP_LINE = /^(.*?):(\d+):(\d+):(.*)$/;
const DEFAULT_MAX_MATCHES = 2000;
const DEFAULT_SNIPPET_BEFORE = 30;
const DEFAULT_SNIPPET_WIDTH = 160;
const ELLIPSIS = "…";

/** @param {boolean} regex @param {boolean} perl */
function patternFlag(regex, perl) {
  if (!regex) {
    return "-F";
  }
  return perl ? "-P" : "-E";
}

// One comma-separated pattern as pathspecs: a glob, or a folder or file name (matched at any depth
// unless it names a path), like VS Code's "files to include" and "files to exclude".
/** @param {string} pattern @param {string} magic */
function patternSpecs(pattern, magic) {
  const clean = pattern.replace(/^\.\//, "").replace(/\/+$/, "");
  if (!clean) {
    return [];
  }
  const anchored = clean.startsWith("**/") || clean.startsWith("/") ? clean.replace(/^\//, "") : clean.includes("/") ? clean : `**/${clean}`;
  return [`:(${magic})${anchored}`, `:(${magic})${anchored}/**`];
}

/** @param {unknown} text */
export const splitPatterns = (text) => String(text ?? "").split(",").map((part) => part.trim()).filter(Boolean);

// The UTF-16 index of a UTF-8 byte offset into the text (git grep columns count bytes).
/** @param {string} text @param {number} byteOffset */
export function byteToIndex(text, byteOffset) {
  let bytes = 0;
  let index = 0;
  while (index < text.length && bytes < byteOffset) {
    const code = /** @type {number} */ (text.codePointAt(index));
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    index += code > 0xffff ? 2 : 1;
  }
  return index;
}

// Regular expressions use -P (Perl-compatible, like JavaScript's) unless perl is false (a git
// built without PCRE), then -E.
/**
 * @param {string} query
 * @param {{caseSensitive?: boolean, word?: boolean, regex?: boolean, include?: string, exclude?: string, ignoreFiles?: boolean, perl?: boolean}} options
 */
export function grepArgs(query, { caseSensitive = false, word = false, regex = false, include = "", exclude = "", ignoreFiles = true, perl = true } = {}) {
  const args = [...BASE_GREP_ARGS];
  if (!ignoreFiles) {
    args.push("--no-exclude-standard");
  }
  if (!caseSensitive) {
    args.push("-i");
  }
  if (word) {
    args.push("-w");
  }
  args.push(patternFlag(regex, perl), "-e", query, "--");
  const included = splitPatterns(include).flatMap((pattern) => patternSpecs(pattern, "glob"));
  const excluded = splitPatterns(exclude).flatMap((pattern) => patternSpecs(pattern, "exclude,glob"));
  return [...args, ...included, ...excluded];
}

// "path:line:col:text" lines -> [{ rel, matches: [{ line, col, text }] }] in output order.
// git counts `col` in UTF-8 bytes; the result's `col` is the 1-based UTF-16 index into `text`.
/**
 * @param {unknown} stdout @param {{maxMatches?: number}} options
 * @returns {{files: {rel: string, matches: {line: number, col: number, text: string}[]}[], total: number, truncated: boolean}}
 */
export function parseGrep(stdout, { maxMatches = DEFAULT_MAX_MATCHES } = {}) {
  /** @type {Map<string, {rel: string, matches: {line: number, col: number, text: string}[]}>} */
  const files = new Map();
  let total = 0;
  for (const row of String(stdout ?? "").split("\n")) {
    const match = GREP_LINE.exec(row);
    if (!match) {
      continue;
    }
    if (total >= maxMatches) {
      return { files: [...files.values()], total, truncated: true };
    }
    const [, rel, line, col, text] = match;
    const file = files.get(rel) ?? { rel, matches: [] };
    file.matches.push({ line: Number(line), col: byteToIndex(text, Number(col) - 1) + 1, text });
    files.set(rel, file);
    total++;
  }
  return { files: [...files.values()], total, truncated: false };
}

// The text before, in, and after the match, trimmed around it so long lines stay readable.
/**
 * @param {string} text @param {number} col @param {number} length
 * @param {{before?: number, width?: number}} options
 */
export function matchSnippet(text, col, length, { before = DEFAULT_SNIPPET_BEFORE, width = DEFAULT_SNIPPET_WIDTH } = {}) {
  const start = Math.max(0, col - 1);
  const from = Math.max(0, start - before);
  const lead = /** @type {RegExpMatchArray} */ (text.slice(from, start).match(/^\s*/))[0].length;
  const head = (from > 0 ? ELLIPSIS : "") + text.slice(from + lead, start);
  const hit = text.slice(start, start + length);
  const tail = text.slice(start + length, start + length + width);
  // Text offsets of the parts, to colour them with the line's syntax runs.
  return { head, hit, tail, ellipsis: from > 0, headFrom: from + lead, start, end: start + length, tailEnd: start + length + width };
}

// SR-08 multiline search: git grep matches one line at a time, so a query with a newline (or a
// regex with \n) runs through ripgrep with -U instead.
/** @param {string} query @param {boolean} regex */
export const isMultiline = (query, regex) => query.includes("\n") || (regex && /\\n/.test(query));

/** @param {string} pattern @param {boolean} exclude */
function rgGlobs(pattern, exclude) {
  const clean = pattern.replace(/^\.\//, "").replace(/\/+$/, "");
  if (!clean) {
    return [];
  }
  const anchored = clean.startsWith("**/") || clean.startsWith("/") ? clean.replace(/^\//, "") : clean.includes("/") ? clean : `**/${clean}`;
  const bang = exclude ? "!" : "";
  return ["-g", `${bang}${anchored}`, "-g", `${bang}${anchored}/**`];
}

// ripgrep arguments for the same options as grepArgs; it searches "." in the repo folder.
/**
 * @param {string} query
 * @param {{caseSensitive?: boolean, word?: boolean, regex?: boolean, include?: string, exclude?: string, ignoreFiles?: boolean, paths?: string[]}} options
 */
export function rgArgs(query, { caseSensitive = false, word = false, regex = false, include = "", exclude = "", ignoreFiles = true, paths = [] } = {}) {
  const args = ["--json", "-U", "--hidden", "-g", "!.git", caseSensitive ? "-s" : "-i"];
  if (word) {
    args.push("-w");
  }
  if (!regex) {
    args.push("-F");
  }
  if (!ignoreFiles) {
    args.push("--no-ignore");
  }
  args.push(...splitPatterns(include).flatMap((pattern) => rgGlobs(pattern, false)));
  args.push(...splitPatterns(exclude).flatMap((pattern) => rgGlobs(pattern, true)));
  const targets = paths?.length ? paths : ["."];
  return [...args, "-e", query, "--", ...targets];
}

// `rg --json` output -> the same shape as parseGrep. A match that spans lines is listed at its
// first line; `len` is the part of it on that line.
/**
 * @param {unknown} stdout @param {{maxMatches?: number}} options
 * @returns {{files: {rel: string, matches: {line: number, col: number, text: string, len: number}[]}[], total: number, truncated: boolean}}
 */
export function parseRgJson(stdout, { maxMatches = DEFAULT_MAX_MATCHES } = {}) {
  /** @type {Map<string, {rel: string, matches: {line: number, col: number, text: string, len: number}[]}>} */
  const files = new Map();
  let total = 0;
  for (const row of String(stdout ?? "").split("\n")) {
    let event;
    try {
      event = JSON.parse(row);
    } catch {
      continue;
    }
    const data = event?.type === "match" ? event.data : null;
    const lines = data?.lines?.text;
    const path = data?.path?.text;
    if (typeof lines !== "string" || typeof path !== "string") {
      continue;
    }
    const rel = path.replace(/^\.\//, "");
    const file = files.get(rel) ?? { rel, matches: [] };
    for (const sub of data.submatches ?? []) {
      if (total >= maxMatches) {
        files.set(rel, file);
        return { files: [...files.values()], total, truncated: true };
      }
      const start = byteToIndex(lines, sub.start);
      const end = byteToIndex(lines, sub.end);
      const lineStart = lines.lastIndexOf("\n", start - 1) + 1;
      const newline = lines.indexOf("\n", start);
      const lineEnd = newline < 0 ? lines.length : newline;
      const before = lines.slice(0, start).split("\n").length - 1;
      file.matches.push({ line: data.line_number + before, col: start - lineStart + 1, text: lines.slice(lineStart, lineEnd), len: Math.max(1, Math.min(end, lineEnd) - start) });
      total++;
    }
    if (file.matches.length) {
      files.set(rel, file);
    }
  }
  return { files: [...files.values()], total, truncated: false };
}

/** @param {any[]} roots @param {{ root: string, rel: string }[]} editors */
export function openEditorPaths(roots, editors) {
  const rootsByPath = new Map(roots.map((root) => [root.path.replace(/\/$/, ""), root]));
  /** @type {Map<string, string[]>} */
  const byRoot = new Map();
  for (const editor of editors ?? []) {
    const rootPath = String(editor.root ?? "").replace(/\/$/, "");
    if (!rootsByPath.has(rootPath) || !editor.rel) {
      continue;
    }
    const paths = byRoot.get(rootPath) ?? [];
    if (!paths.includes(editor.rel)) {
      paths.push(editor.rel);
      byRoot.set(rootPath, paths);
    }
  }
  return roots.map((root) => ({ root, paths: byRoot.get(root.path.replace(/\/$/, "")) ?? [] }));
}

/** @param {string[]} paths */
export function filePathspecs(paths) {
  return paths.map((path) => `:(literal)${path}`);
}

/**
 * @param {{groups: Array<{root: {path: string, name: string, on?: string | null}, files: Array<{rel: string, matches: Array<{line: number, col: number, text: string, len?: number}>}>, total: number, truncated: boolean}>, total: number, files: number, truncated: boolean, q: string, opts: any, [key: string]: any} | null} result
 * @param {string} groupPath @param {string} rel @param {number | null} line @param {number | null} col
 */
export function dismissSearchResult(result, groupPath, rel, line = null, col = null) {
  if (!result) {
    return result;
  }
  /** @type {typeof result.groups} */
  const groups = result.groups.flatMap((group) => {
    if (group.root.path !== groupPath) {
      return [group];
    }
    /** @type {typeof group.files} */
    const files = group.files.flatMap((file) => {
      if (file.rel !== rel) {
        return [file];
      }
      if (line === null || col === null) {
        return [];
      }
      /** @type {typeof file.matches} */
      const matches = file.matches.filter((match) => match.line !== line || match.col !== col);
      return matches.length ? [{ ...file, matches }] : [];
    });
    return files.length ? [{ ...group, files, total: files.reduce((sum, file) => sum + file.matches.length, 0) }] : [];
  });
  return {
    ...result,
    groups,
    files: groups.reduce((sum, group) => sum + group.files.length, 0),
    total: groups.reduce((sum, group) => sum + group.files.reduce((count, file) => count + file.matches.length, 0), 0),
  };
}

/** @param {any} result */
export function searchEditorText(result) {
  if (!result) {
    return "";
  }
  const lines = [`Search: ${result.q}`, "", `${result.total} ${result.total === 1 ? "result" : "results"} in ${result.files} ${result.files === 1 ? "file" : "files"}`, ""];
  for (const group of result.groups) {
    for (const file of group.files) {
      lines.push(`${file.rel}:`);
      for (const match of file.matches) {
        lines.push(`  ${match.line}:${match.col}  ${match.text}`);
      }
      lines.push("");
    }
  }
  return `${lines.join("\n").trimEnd()}\n`;
}
