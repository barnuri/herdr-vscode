// JSON with comments and trailing commas (VS Code's .code-workspace, settings.json).

/** @param {string} text @param {number} openQuote @returns {number} */
function stringEnd(text, openQuote) {
  let index = openQuote + 1;
  while (index < text.length && text[index] !== '"') {
    index += text[index] === "\\" ? 2 : 1;
  }
  return index;
}

/** @param {string} src @returns {string} */
function stripComments(src) {
  let out = "";
  let i = 0;
  while (i < src.length) {
    const char = src[i];
    const next = src[i + 1];
    if (char === '"') {
      const end = stringEnd(src, i);
      out += src.slice(i, end + 1);
      i = end + 1;
    } else if (char === "/" && next === "/") {
      while (i < src.length && src[i] !== "\n") {
        i++;
      }
    } else if (char === "/" && next === "*") {
      const end = src.indexOf("*/", i + 2);
      if (end < 0) {
        throw new SyntaxError("Unterminated block comment");
      }
      out += " ";
      i = end + 2;
    } else {
      out += char;
      i++;
    }
  }
  return out;
}

/** @param {string} text @param {number} commaAt @returns {boolean} */
function closesContainer(text, commaAt) {
  let index = commaAt + 1;
  while (index < text.length && /\s/.test(text[index])) {
    index++;
  }
  return text[index] === "}" || text[index] === "]";
}

/** @param {string} text @returns {string} */
function stripTrailingCommas(text) {
  let clean = "";
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') {
      const end = stringEnd(text, i);
      clean += text.slice(i, end + 1);
      i = end;
      continue;
    }
    if (char === "," && closesContainer(text, i) && /[^\s{[,]/.test(clean.trimEnd().slice(-1))) {
      continue;
    }
    clean += char;
  }
  return clean;
}

/** @param {unknown} text @returns {string} */
export function stripJsonc(text) {
  return stripTrailingCommas(stripComments(String(text ?? "").replace(/^\uFEFF/, "")));
}

/** @param {unknown} text @returns {unknown} */
export function parseJsonc(text) {
  return JSON.parse(stripJsonc(text));
}
