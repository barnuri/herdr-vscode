export const DECORATION_KINDS = Object.freeze(["line", "range", "gutter"]);

/** @param {unknown} value */
const cleanText = (value) => (typeof value === "string" ? value : "");

/** @param {string} text */
export function lineRanges(text) {
  const ranges = [];
  let start = 0;
  for (const [index, line] of cleanText(text).split("\n").entries()) {
    ranges.push({ line: index + 1, start, end: start + line.replace(/\r$/, "").length });
    start += line.length + 1;
  }
  return ranges;
}

/** @param {string} text @param {number} from @param {number} to @param {string} [kind] */
export function decorationRange(text, from, to, kind = "range") {
  if (!DECORATION_KINDS.includes(kind)) {
    throw new Error(`unknown decoration kind: ${kind}`);
  }
  const length = cleanText(text).length;
  const start = Math.max(0, Math.min(length, Math.trunc(from)));
  const end = Math.max(start, Math.min(length, Math.trunc(to)));
  return { kind, start, end };
}

/** @param {string} text */
export function conflictDecorations(text) {
  const decorations = [];
  const marker = /^(<<<<<<<|\|\|\|\|\|\|\||=======|>>>>>>>).*$/gm;
  for (const match of cleanText(text).matchAll(marker)) {
    const start = match.index ?? 0;
    decorations.push(decorationRange(text, start, start + match[0].length, "line"));
  }
  return decorations;
}

/** @param {string[]} chunks */
export function concatTerminalOutput(chunks) {
  return chunks.map(cleanText).join("");
}
