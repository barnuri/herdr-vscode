// Editor text helpers: preserve case replace (ED-20), whitespace on save (ED-24), line endings
// (ED-26), diff options and compare files (ED-29, ED-30) and line number modes (ED-34). Pure.

/** @param {unknown} line @param {unknown} [col] */
export function fileLocation(line, col) {
  if (typeof line !== "number" || !Number.isSafeInteger(line) || line < 1) {
    return null;
  }
  return { line, col: typeof col === "number" && Number.isSafeInteger(col) && col >= 1 ? col : null };
}

/** @param {{key: string, generation: number, line: number, col: number|null}|null|undefined} jump @param {string} key @param {number} generation */
export function currentFileJump(jump, key, generation) {
  return jump?.key === key && jump.generation === generation ? jump : null;
}

// Columns count UTF-16 code units, but the caret cannot split a surrogate pair or CRLF.
/** @param {string} text @param {number} line @param {number|null} [col] */
export function editorPosition(text, line, col = null) {
  const location = fileLocation(line, col) ?? { line: 1, col: null };
  let start = 0;
  let actualLine = 1;
  let end = text.indexOf("\n");
  while (actualLine < location.line && end !== -1) {
    start = end + 1;
    actualLine++;
    end = text.indexOf("\n", start);
  }
  const limit = end === -1 ? text.length : end - Number(end > start && text[end - 1] === "\r");
  let offset = Math.min(limit, start + (location.col ?? 1) - 1);
  const unit = text.charCodeAt(offset);
  const before = text.charCodeAt(offset - 1);
  if (unit >= 0xdc00 && unit <= 0xdfff && before >= 0xd800 && before <= 0xdbff) {
    offset--;
  }
  return { line: actualLine, offset };
}

/** @param {string} heading */
export function markdownAnchor(heading) {
  return heading.trim().toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, "").replace(/\s+/g, "-").replace(/-+/g, "-");
}

/** @param {string} text @param {string} oldHeading @param {string} newHeading */
export function renameMarkdownHeading(text, oldHeading, newHeading) {
  const oldAnchor = markdownAnchor(oldHeading);
  const newAnchor = markdownAnchor(newHeading);
  const escaped = oldHeading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const heading = new RegExp(`^(#{1,6}\\s+)${escaped}(\\s*)$`, "gm");
  const renamed = String(text).replace(heading, `$1${newHeading}$2`);
  const link = new RegExp(`(\\[[^\\]]*\\]\\([^)]*#)${oldAnchor.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}((?:\\s+["'][^)]*["'])?\\))`, "g");
  return renamed.replace(link, `$1${newAnchor}$2`);
}

// VS Code's buildReplaceStringWithCasePreserved (src/vs/base/common/search.ts): the replacement
// takes the case shape of the matched text (UPPER, lower, Title, and per part of a-b / a_b).
/** @param {string} matched @param {string} replacement @returns {string} */
export function preserveCase(matched, replacement) {
  if (!matched) {
    return replacement;
  }
  for (const [separator, other] of [["-", "_"], ["_", "-"]]) {
    if (splitsAlike(matched, replacement, separator) && !splitsAlike(matched, replacement, other)) {
      const parts = matched.split(separator);
      return replacement.split(separator).map((part, index) => preserveCase(parts[index], part)).join(separator);
    }
  }
  if (matched.toUpperCase() === matched) {
    return replacement.toUpperCase();
  }
  if (matched.toLowerCase() === matched) {
    return replacement.toLowerCase();
  }
  if (!replacement) {
    return replacement;
  }
  const first = matched[0];
  if (first.toLowerCase() !== first) {
    return replacement[0].toUpperCase() + replacement.slice(1);
  }
  return first.toUpperCase() !== first ? replacement[0].toLowerCase() + replacement.slice(1) : replacement;
}

/** @param {string} a @param {string} b @param {string} separator */
const splitsAlike = (a, b, separator) => a.includes(separator) && b.includes(separator) && a.split(separator).length === b.split(separator).length;

const CASE_OPS = { u: (/** @type {string} */ s) => s.charAt(0).toUpperCase() + s.slice(1), l: (/** @type {string} */ s) => s.charAt(0).toLowerCase() + s.slice(1), U: (/** @type {string} */ s) => s.toUpperCase(), L: (/** @type {string} */ s) => s.toLowerCase() };

// A regex replacement template with VS Code's case operators: \u \l (next character) and \U \L
// (the group) before $1, $& or $<name>, for example "\U$1" or "\u$2". Expands groups too.
/** @param {string} template @param {RegExpExecArray} found @returns {string} */
export function expandCaseTemplate(template, found) {
  return template.replace(/(\\[ulUL])?\$(\d{1,2}|&|\$|<([^>]+)>)/g, (all, op, token, name) => {
    let value = token === "$" ? "$" : token === "&" ? found[0] : name ? (found.groups?.[name] ?? "") : (found[Number(token)] ?? "");
    if (op && token !== "$") {
      value = CASE_OPS[/** @type {keyof typeof CASE_OPS} */ (op[1])](value);
    }
    return value;
  });
}

/** @param {string} text @param {{ trimTrailingWhitespace?: boolean, insertFinalNewline?: boolean, trimFinalNewlines?: boolean, activeLine?: number, defaultEol?: unknown }} options */
export function saveTransform(text, { trimTrailingWhitespace = false, insertFinalNewline = false, trimFinalNewlines = false, activeLine, defaultEol } = {}) {
  const eol = detectEol(text, defaultEol);
  let out = text;
  if (trimTrailingWhitespace) {
    out = out.split("\n").map((line, index) => index + 1 === activeLine ? line : line.replace(/[ \t]+(?=\r?$)/, "")).join("\n");
  }
  const lastLine = out.split("\n").length;
  if (trimFinalNewlines) {
    const trimmed = out.replace(/(\r?\n)(?:\r?\n)+$/, "$1");
    if (activeLine === undefined || activeLine <= trimmed.split("\n").length) {
      out = trimmed;
    }
  }
  if (insertFinalNewline && activeLine !== lastLine && out && !out.endsWith("\n")) {
    out += eol;
  }
  return out;
}

// "CRLF" when CRLF lines outnumber LF-only lines, else "LF" (VS Code's status bar item).
/** @param {string} text @param {unknown} [fallback] @returns {"\n" | "\r\n"} */
export function detectEol(text, fallback) {
  const crlf = (text.match(/\r\n/g) ?? []).length;
  const lf = (text.match(/\n/g) ?? []).length - crlf;
  if (lf + crlf === 0 && (fallback === "\r\n" || fallback === "CRLF")) {
    return "\r\n";
  }
  return crlf > lf ? "\r\n" : "\n";
}

/** @param {string} text @param {unknown} [fallback] @returns {"LF" | "CRLF"} */
export const eolLabel = (text, fallback) => (detectEol(text, fallback) === "\r\n" ? "CRLF" : "LF");

/** @param {string} text @param {string} saved @param {unknown} defaultEol */
export function applyDefaultEol(text, saved, defaultEol) {
  if (saved.includes("\n") || detectEol("", defaultEol) === "\n") {
    return text;
  }
  return convertEol(text, "CRLF");
}

/** @param {string} before @param {string} after @param {{start: number, end: number}} selection */
export function saveSelection(before, after, selection) {
  const lines = before.split("\n");
  const next = after.split("\n");
  const map = (/** @type {number} */ offset) => {
    let start = 0;
    for (let index = 0; index < lines.length; index++) {
      if (index >= next.length) {
        return after.length;
      }
      if (offset <= lines[index].length) {
        return start + Math.min(offset, next[index].length);
      }
      offset -= lines[index].length + 1;
      start += next[index].length + 1;
    }
    return after.length;
  };
  return { text: after, start: map(selection.start), end: map(selection.end) };
}

// Change End of Line Sequence: every line ending to `eol` ("LF" or "CRLF").
/** @param {string} text @param {"LF" | "CRLF"} eol */
export const convertEol = (text, eol) => text.replace(/\r?\n/g, eol === "CRLF" ? "\r\n" : "\n");

// git diff flags for diffEditor.ignoreTrimWhitespace (the default in VS Code) and a full ignore.
/** @param {{ ignoreTrimWhitespace?: boolean, ignoreAllWhitespace?: boolean }} options @returns {string[]} */
export function diffOptionArgs({ ignoreTrimWhitespace = false, ignoreAllWhitespace = false } = {}) {
  if (ignoreAllWhitespace) {
    return ["--ignore-all-space"];
  }
  return ignoreTrimWhitespace ? ["--ignore-space-at-eol", "--ignore-space-change"] : [];
}

// Compare Selected / Compare with Selected: two paths outside the index. git exits 1 when they differ.
/** @param {string} left @param {string} right @param {{ ignoreTrimWhitespace?: boolean, ignoreAllWhitespace?: boolean }} [options] */
export const compareArgs = (left, right, options = {}) => ["git", "diff", "--no-index", "--no-color", "--no-ext-diff", ...diffOptionArgs(options), "--", left, right];

// Explorer "Compare with Selected" (ED-30): the herdr-vscode-changes viewer target for two files,
// the same shape hv --diff opens. Null when there is no selection or it is the same file.
/** @param {string|null|undefined} left @param {string} root @param {string} rel */
export function compareFilesTarget(left, root, rel) {
  if (!left || !root || !rel || left === `${root}/${rel}`) {
    return null;
  }
  return { scope: "files", left, root, path: rel };
}

export const LINE_NUMBER_MODES = ["on", "off", "relative", "interval"];

// editor.lineNumbers -> the editor's boolean line_numbers option. gpui's editor has no relative or
// interval mode, so both show absolute numbers.
/** @param {unknown} mode */
export const lineNumbersOn = (mode) => mode !== "off" && mode !== false;
