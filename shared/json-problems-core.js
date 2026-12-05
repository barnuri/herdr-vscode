// JSON problems for the Problems panel: the parse error of an open .json, .jsonc or VS Code file, as one
// Problems item with its line and column. Pure: no herdr or DOM imports.

const JSON_FILE = /\.(json|jsonc|code-workspace)$/i;
const JSONC_FILE = /\.(jsonc|code-workspace)$/i;
const PUNCTUATION = "{}[]:,";
const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const LITERAL = /true|false|null/y;
const ESCAPE = /\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4})/y;

class JsonSyntaxError extends Error {
  /** @param {number} offset @param {string} message */
  constructor(offset, message) {
    super(message);
    this.offset = offset;
  }
}

/** @param {unknown} rel */
export const isJsonFile = (rel) => JSON_FILE.test(String(rel ?? ""));

// .jsonc, .code-workspace and every file under .vscode/ (settings, tasks, launch) allow comments and trailing commas.
/** @param {string} rel */
export const allowsJsonc = (rel) => JSONC_FILE.test(rel) || /(^|\/)\.vscode\//.test(rel);

/** @param {RegExp} pattern @param {string} text @param {number} index @returns {string | null} */
function matchAt(pattern, text, index) {
  pattern.lastIndex = index;
  const match = pattern.exec(text);
  return match ? match[0] : null;
}

/** @param {string} text @param {number} start @returns {number} */
function commentEnd(text, start) {
  if (text[start + 1] === "/") {
    const eol = text.indexOf("\n", start);
    return eol < 0 ? text.length : eol;
  }
  const close = text.indexOf("*/", start + 2);
  if (close < 0) {
    throw new JsonSyntaxError(start, "Unterminated block comment");
  }
  return close + 2;
}

/** @param {string} text @param {number} start @returns {number} index after the closing quote */
function stringEnd(text, start) {
  let index = start + 1;
  while (index < text.length) {
    const char = text[index];
    if (char === '"') {
      return index + 1;
    }
    if (char === "\\") {
      const escape = matchAt(ESCAPE, text, index);
      if (!escape) {
        throw new JsonSyntaxError(index, "Invalid escape character");
      }
      index += escape.length;
    } else if (char < " ") {
      throw new JsonSyntaxError(index, "Invalid character in string");
    } else {
      index++;
    }
  }
  throw new JsonSyntaxError(start, "Unterminated string");
}

// Splits the text into { type: "punct" | "string" | "scalar", value, start } tokens.
/** @param {string} text @param {boolean} jsonc */
function tokenize(text, jsonc) {
  /** @type {{ type: string, value: string, start: number }[]} */
  const tokens = [];
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (/\s/.test(char)) {
      index++;
    } else if (char === "/" && (text[index + 1] === "/" || text[index + 1] === "*")) {
      if (!jsonc) {
        throw new JsonSyntaxError(index, "Comments are not allowed in JSON");
      }
      index = commentEnd(text, index);
    } else if (PUNCTUATION.includes(char)) {
      tokens.push({ type: "punct", value: char, start: index });
      index++;
    } else if (char === '"') {
      const end = stringEnd(text, index);
      tokens.push({ type: "string", value: text.slice(index, end), start: index });
      index = end;
    } else {
      const scalar = matchAt(NUMBER, text, index) ?? matchAt(LITERAL, text, index);
      if (!scalar) {
        throw new JsonSyntaxError(index, "Value expected");
      }
      tokens.push({ type: "scalar", value: scalar, start: index });
      index += scalar.length;
    }
  }
  return tokens;
}

// Recursive descent over the tokens. Throws JsonSyntaxError at the first token that breaks the grammar.
/** @param {{ type: string, value: string, start: number }[]} tokens @param {string} text @param {boolean} jsonc */
function parseTokens(tokens, text, jsonc) {
  let at = 0;
  const fail = (/** @type {string} */ message) => {
    throw new JsonSyntaxError(tokens[at]?.start ?? text.length, message);
  };
  const isPunct = (/** @type {string} */ value) => tokens[at]?.type === "punct" && tokens[at].value === value;
  const expect = (/** @type {string} */ value, /** @type {string} */ message) => {
    if (!isPunct(value)) {
      fail(message);
    }
    at++;
  };

  const value = () => {
    const token = tokens[at];
    if (!token) {
      fail("Value expected");
    }
    if (isPunct("{")) {
      objectValue();
    } else if (isPunct("[")) {
      arrayValue();
    } else if (token.type === "punct") {
      fail("Value expected");
    } else {
      at++;
    }
  };

  const objectValue = () => {
    at++;
    if (isPunct("}")) {
      at++;
      return;
    }
    for (;;) {
      if (tokens[at]?.type !== "string") {
        fail("Property name expected");
      }
      at++;
      expect(":", "':' expected");
      value();
      if (!isPunct(",")) {
        expect("}", "',' or '}' expected");
        return;
      }
      at++;
      if (jsonc && isPunct("}")) {
        at++;
        return;
      }
    }
  };

  const arrayValue = () => {
    at++;
    if (isPunct("]")) {
      at++;
      return;
    }
    for (;;) {
      value();
      if (!isPunct(",")) {
        expect("]", "',' or ']' expected");
        return;
      }
      at++;
      if (jsonc && isPunct("]")) {
        at++;
        return;
      }
    }
  };

  value();
  if (at < tokens.length) {
    fail("Unexpected content after the JSON value");
  }
}

// The first syntax error as { offset, message }, or null when the text parses. Whitespace-only text is no error.
/** @param {unknown} text @param {{ jsonc?: boolean }} [options] @returns {{ offset: number, message: string } | null} */
export function jsonSyntaxError(text, { jsonc = false } = {}) {
  const source = String(text ?? "");
  try {
    const tokens = tokenize(source, jsonc);
    if (tokens.length) {
      parseTokens(tokens, source, jsonc);
    }
    return null;
  } catch (error) {
    if (error instanceof JsonSyntaxError) {
      return { offset: error.offset, message: error.message };
    }
    throw error;
  }
}

// 1-based line and column of an offset in the text.
/** @param {string} text @param {number} offset @returns {{ line: number, col: number }} */
export function lineColumn(text, offset) {
  const before = text.slice(0, offset);
  return { line: before.split("\n").length, col: offset - before.lastIndexOf("\n") };
}

// The Problems items for one file: one error with its line and column, or [] when the file parses.
/** @param {unknown} text @param {string} rel */
export function jsonProblems(text, rel) {
  const source = String(text ?? "");
  const error = jsonSyntaxError(source, { jsonc: allowsJsonc(rel) });
  if (!error) {
    return [];
  }
  const { line, col } = lineColumn(source, error.offset);
  return [{ rel, line, col, endLine: line, endCol: col + 1, level: "error", message: error.message, rule: "json" }];
}

// Parse errors of the open files: [{ root, rel, text }] -> { [root]: { [rel]: items } }, only for files with an error.
/** @param {{ root: string, rel: string, text: unknown }[]} files */
export function jsonDiagnostics(files) {
  /** @type {Record<string, Record<string, any[]>>} */
  const diagnostics = {};
  for (const { root, rel, text } of files) {
    const items = isJsonFile(rel) ? jsonProblems(text, rel) : [];
    if (items.length) {
      diagnostics[root] = { ...diagnostics[root], [rel]: items };
    }
  }
  return diagnostics;
}

// Diagnostics from several sources, same shape ({ [root]: { [rel]: items } }), joined per file.
/** @param {...(Record<string, Record<string, any[]>> | null | undefined)} sources */
export function mergeDiagnostics(...sources) {
  /** @type {Record<string, Record<string, any[]>>} */
  const merged = {};
  for (const source of sources) {
    for (const [root, files] of Object.entries(source ?? {})) {
      merged[root] = { ...merged[root] };
      for (const [rel, items] of Object.entries(files ?? {})) {
        merged[root][rel] = [...(merged[root][rel] ?? []), ...(items ?? [])];
      }
    }
  }
  return merged;
}
