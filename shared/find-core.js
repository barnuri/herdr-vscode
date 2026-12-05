// Find and replace over plain text, for the file viewer's find bar and the Search view.
// Offsets are UTF-16 code units, the same as the editor's selected_range().
import { preserveCase as casePreserved, expandCaseTemplate } from "./text-core.js";

const MAX_MATCHES = 20000;
const ESCAPE = /[.*+?^${}()|[\]\\]/g;

/** @param {string} text */
export const escapeRegex = (text) => text.replace(ESCAPE, "\\$&");

// A global RegExp for the query and options, or { error } for an invalid regular expression.
/**
 * @param {string} query
 * @param {{caseSensitive?: boolean, word?: boolean, regex?: boolean}} options
 * @returns {{pattern: RegExp|null, error: string|null}}
 */
export function buildPattern(query, { caseSensitive = false, word = false, regex = false } = {}) {
  if (!query) {
    return { pattern: null, error: null };
  }
  const source = regex ? query : escapeRegex(query);
  try {
    return { pattern: new RegExp(word ? `\\b(?:${source})\\b` : source, `gm${caseSensitive ? "" : "i"}`), error: null };
  } catch (error) {
    return { pattern: null, error: String(/** @type {{message?: unknown}} */ (error)?.message ?? error) };
  }
}

// Every match as { start, end }, in order. A zero-length match is skipped.
// `range` (Find in Selection) keeps only the matches that lie inside [start, end); the text outside it
// still counts as context for \b, lookbehind and ^.
/** @param {string} text @param {RegExp|null} pattern @param {number} [limit] @param {{start: number, end: number}|null} [range] */
export function findMatches(text, pattern, limit = MAX_MATCHES, range = null) {
  /** @type {{start: number, end: number}[]} */
  const matches = [];
  if (!pattern) {
    return matches;
  }
  const search = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`);
  const from = range ? Math.max(0, range.start) : 0;
  const to = range ? Math.min(text.length, range.end) : text.length;
  search.lastIndex = from;
  for (let found = search.exec(text); found && matches.length < limit; found = search.exec(text)) {
    if (found[0].length === 0) {
      search.lastIndex++;
      continue;
    }
    if (found.index + found[0].length > to) {
      break;
    }
    matches.push({ start: found.index, end: found.index + found[0].length });
  }
  return matches;
}

// The match to select next: the first at or after `from` (or the last at or before it going back), wrapping.
/** @param {{start: number, end: number}[]} matches @param {number} from @param {boolean} [backward] */
export function nextMatchIndex(matches, from, backward = false) {
  if (!matches.length) {
    return -1;
  }
  if (backward) {
    for (let index = matches.length - 1; index >= 0; index--) {
      if (matches[index].end <= from) {
        return index;
      }
    }
    return matches.length - 1;
  }
  const index = matches.findIndex((match) => match.start >= from);
  return index === -1 ? 0 : index;
}

// The match covering exactly [start, end), or -1.
/** @param {{start: number, end: number}[]} matches @param {number} start @param {number} end */
export const matchIndexAt = (matches, start, end) => matches.findIndex((match) => match.start === start && match.end === end);

// The ranges to paint in rendered text (UTF-16 offsets into its Markdown source); `active` is the match index that stands out.
/** @param {{start: number, end: number}[]} matches @param {number} active */
export const findHighlights = (matches, active) => matches.map((match, index) => ({ start: match.start, end: match.end, current: index === active }));

// $1, $&, $$, $`, $' and $<name> in a regular-expression replacement, with the rules of JS
// String.prototype.replace: $nn only when group nn exists (else $n then the digit), $0 and a
// missing $n stay literal, $<name> stays literal when the pattern has no named groups.
/** @param {string} template @param {RegExpExecArray} found */
export function expandTemplate(template, found) {
  const groupCount = found.length - 1;
  const input = found.input ?? "";
  return template.replace(/\$(\$|&|`|'|(\d)(\d)?|<([^>]*)>)/g, (all, token, first, second, name) => {
    if (token === "$") {
      return "$";
    }
    if (token === "&") {
      return found[0];
    }
    if (token === "`") {
      return input.slice(0, found.index);
    }
    if (token === "'") {
      return input.slice(found.index + found[0].length);
    }
    if (name !== undefined) {
      return found.groups ? found.groups[name] ?? "" : all;
    }
    const two = second === undefined ? 0 : Number(first + second);
    if (two >= 1 && two <= groupCount) {
      return found[two] ?? "";
    }
    const one = Number(first);
    if (one >= 1 && one <= groupCount) {
      return (found[one] ?? "") + (second ?? "");
    }
    return all;
  });
}

// The replacement for the match starting at `start`: a literal, or the template expanded in regex mode
// (with VS Code's \\u \\l \\U \\L case operators). `preserveCase` (ED-20) gives it the matched text's case.
/**
 * @param {string} text @param {RegExp} pattern @param {number} start
 * @param {string} replacement @param {boolean} regex @param {{ preserveCase?: boolean }} [options]
 */
export function replacementAt(text, pattern, start, replacement, regex, { preserveCase = false } = {}) {
  const sticky = new RegExp(pattern.source, pattern.flags.replace("g", "") + "y");
  sticky.lastIndex = start;
  const found = sticky.exec(text);
  if (!found) {
    return replacement;
  }
  const value = regex ? expandCaseTemplate(replacement, found) : replacement;
  return preserveCase ? casePreserved(found[0], value) : value;
}

// The text with every match replaced (no MAX_MATCHES cap), and how many were.
// `options.range` limits it to a selection; `range` in the result is that selection after the edit.
/** @param {string} text @param {RegExp|null} pattern @param {string} replacement @param {boolean} regex @param {{ preserveCase?: boolean, range?: {start: number, end: number}|null }} [options] */
export function replaceAll(text, pattern, replacement, regex, options = {}) {
  const range = options.range ?? null;
  const matches = findMatches(text, pattern, Infinity, range);
  if (!matches.length) {
    return range ? { text, count: 0, range } : { text, count: 0 };
  }
  let out = "";
  let last = 0;
  for (const match of matches) {
    out += text.slice(last, match.start) + replacementAt(text, pattern, match.start, replacement, regex, options);
    last = match.end;
  }
  const next = out + text.slice(last);
  const count = matches.length;
  return range ? { text: next, count, range: { start: range.start, end: range.end + next.length - text.length } } : { text: next, count };
}

// The text with only the match starting at `start` replaced.
/**
 * @param {string} text @param {RegExp} pattern @param {number} start @param {number} end
 * @param {string} replacement @param {boolean} regex @param {{ preserveCase?: boolean }} [options]
 */
export function replaceOne(text, pattern, start, end, replacement, regex, options = {}) {
  return text.slice(0, start) + replacementAt(text, pattern, start, replacement, regex, options) + text.slice(end);
}
