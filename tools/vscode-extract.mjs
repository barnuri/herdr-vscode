#!/usr/bin/env node
// Extracts VS Code commands, keybindings (mac), settings and menus from a sparse clone of
// microsoft/vscode into skills/vscode-parity/data/. Static, best-effort parsing: see SKILL.md.
//   node tools/vscode-extract.mjs              refresh ~/.cache/vscode-src, then extract
//   node tools/vscode-extract.mjs --no-fetch   extract from the existing clone
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(repoRoot, "skills", "vscode-parity", "data");
const sourceRoot = process.env.VSCODE_SRC ?? path.join(os.homedir(), ".cache", "vscode-src");
const VSCODE_REPO_URL = "https://github.com/microsoft/vscode";
const SPARSE_PATHS = ["/src/vs/", "/extensions/git/package.json", "/extensions/git/package.nls.json"];
const MAX_RESOLVE_DEPTH = 25;
const MAX_RAW_LENGTH = 160;
const MAX_GENERIC_CALL_TOKENS = 40;

const git = (...args) => execFileSync("git", args, { cwd: sourceRoot, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();

function refreshSource() {
  if (fs.existsSync(path.join(sourceRoot, ".git"))) {
    // A depth-1 pull can't fast-forward (the old tip is not an ancestor), so move the cache to the new tip.
    git("fetch", "--depth", "1", "origin", "HEAD");
    git("reset", "--hard", "FETCH_HEAD");
    return;
  }
  fs.mkdirSync(path.dirname(sourceRoot), { recursive: true });
  execFileSync("git", ["clone", "--depth", "1", "--filter=blob:none", "--sparse", VSCODE_REPO_URL, sourceRoot], { stdio: "inherit" });
  git("sparse-checkout", "set", "--no-cone", ...SPARSE_PATHS);
}

// ---------- tokenizer ----------

const PUNCTUATORS = [
  ">>>=", "...", "===", "!==", "**=", "<<=", ">>=", ">>>", "&&=", "||=", "??=",
  "=>", "==", "!=", "<=", ">=", "&&", "||", "??", "?.", "++", "--", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "**", "<<", ">>",
];
const KEYWORDS_BEFORE_EXPRESSION = new Set(["return", "typeof", "case", "do", "else", "in", "of", "new", "delete", "void", "throw", "instanceof", "yield", "await"]);
const isIdentStart = (c) => /[A-Za-z_$#]/.test(c);
const isIdentPart = (c) => /[\w$]/.test(c);
const isDigit = (c) => c >= "0" && c <= "9";

function regexAllowed(previous) {
  if (!previous) {
    return true;
  }
  if (previous.k === "i") {
    return KEYWORDS_BEFORE_EXPRESSION.has(previous.v);
  }
  if (previous.k === "p") {
    return ![")", "]", "}"].includes(previous.v);
  }
  return false;
}

const SIMPLE_ESCAPES = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", 0: "\0" };

function readQuoted(src, start, quote) {
  let value = "";
  let i = start + 1;
  while (i < src.length && src[i] !== quote) {
    if (src[i] === "\\") {
      const next = src[i + 1];
      if (next === "u" && src[i + 2] === "{") {
        const close = src.indexOf("}", i);
        value += String.fromCodePoint(parseInt(src.slice(i + 3, close), 16));
        i = close + 1;
      } else if (next === "u") {
        value += String.fromCharCode(parseInt(src.slice(i + 2, i + 6), 16));
        i += 6;
      } else if (next === "x") {
        value += String.fromCharCode(parseInt(src.slice(i + 2, i + 4), 16));
        i += 4;
      } else if (next === "\r" || next === "\n") {
        i += next === "\r" && src[i + 2] === "\n" ? 3 : 2;
      } else {
        value += SIMPLE_ESCAPES[next] ?? next;
        i += 2;
      }
    } else {
      value += src[i++];
    }
  }
  return { value, end: i + 1 };
}

function tokenize(src, start = 0, stopAtUnmatchedBrace = false) {
  const tokens = [];
  let i = start;
  let braceDepth = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\uFEFF") {
      i++;
      continue;
    }
    if (c === "/" && src[i + 1] === "/") {
      const lineEnd = src.indexOf("\n", i);
      i = lineEnd < 0 ? src.length : lineEnd;
      continue;
    }
    if (c === "/" && src[i + 1] === "*") {
      const commentEnd = src.indexOf("*/", i + 2);
      i = commentEnd < 0 ? src.length : commentEnd + 2;
      continue;
    }
    const previous = tokens[tokens.length - 1];
    if (c === "'" || c === '"') {
      const { value, end } = readQuoted(src, i, c);
      tokens.push({ k: "s", v: value, s: i, e: end });
      i = end;
      continue;
    }
    if (c === "`") {
      const quasis = [];
      const expressions = [];
      let text = "";
      let j = i + 1;
      while (j < src.length && src[j] !== "`") {
        if (src[j] === "\\") {
          text += SIMPLE_ESCAPES[src[j + 1]] ?? src[j + 1];
          j += 2;
        } else if (src[j] === "$" && src[j + 1] === "{") {
          quasis.push(text);
          text = "";
          const inner = tokenize(src, j + 2, true);
          expressions.push(inner.tokens);
          j = inner.end;
        } else {
          text += src[j++];
        }
      }
      quasis.push(text);
      tokens.push({ k: "t", quasis, expressions, s: i, e: j + 1 });
      i = j + 1;
      continue;
    }
    if (isDigit(c) || (c === "." && isDigit(src[i + 1] ?? ""))) {
      let j = i + 1;
      while (j < src.length && /[\w.]/.test(src[j])) {
        j++;
      }
      tokens.push({ k: "n", v: src.slice(i, j), s: i, e: j });
      i = j;
      continue;
    }
    if (isIdentStart(c)) {
      let j = i + 1;
      while (j < src.length && isIdentPart(src[j])) {
        j++;
      }
      tokens.push({ k: "i", v: src.slice(i, j), s: i, e: j });
      i = j;
      continue;
    }
    if (c === "/" && regexAllowed(previous)) {
      let j = i + 1;
      let inClass = false;
      while (j < src.length && src[j] !== "\n") {
        if (src[j] === "\\") {
          j += 2;
          continue;
        }
        if (src[j] === "[") {
          inClass = true;
        } else if (src[j] === "]") {
          inClass = false;
        } else if (src[j] === "/" && !inClass) {
          break;
        }
        j++;
      }
      j++;
      while (j < src.length && isIdentPart(src[j])) {
        j++;
      }
      tokens.push({ k: "r", v: src.slice(i, j), s: i, e: j });
      i = j;
      continue;
    }
    if (stopAtUnmatchedBrace) {
      if (c === "{") {
        braceDepth++;
      } else if (c === "}") {
        if (braceDepth === 0) {
          return { tokens, end: i + 1 };
        }
        braceDepth--;
      }
    }
    const punctuator = PUNCTUATORS.find((candidate) => src.startsWith(candidate, i)) ?? c;
    tokens.push({ k: "p", v: punctuator, s: i, e: i + punctuator.length });
    i += punctuator.length;
  }
  return { tokens, end: i };
}

// ---------- expression parser (a JS/TS subset; functions and classes are skipped) ----------

const BINARY_PRECEDENCE = {
  "??": 1, "||": 2, "&&": 3, "|": 4, "^": 5, "&": 6, "==": 7, "!=": 7, "===": 7, "!==": 7,
  "<": 8, ">": 8, "<=": 8, ">=": 8, instanceof: 8, in: 8, "<<": 9, ">>": 9, ">>>": 9,
  "+": 10, "-": 10, "*": 11, "/": 11, "%": 11, "**": 12,
};
const ASSIGNMENT_OPERATORS = new Set(["=", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "&&=", "||=", "??=", "**=", "<<=", ">>=", ">>>="]);
const UNARY_OPERATORS = new Set(["!", "-", "+", "~", "++", "--", "typeof", "void", "delete", "await"]);
const OPENERS = { "(": ")", "[": "]", "{": "}" };
const ANGLE_DELTA = { "<": 1, ">": -1, ">>": -2, ">>>": -3 };

class ParseError extends Error {}

class Parser {
  constructor(tokens, index, fileIndex) {
    this.tokens = tokens;
    this.i = index;
    this.f = fileIndex;
  }

  peek(offset = 0) {
    return this.tokens[this.i + offset];
  }

  is(value, offset = 0) {
    const token = this.tokens[this.i + offset];
    return token !== undefined && (token.k === "p" || token.k === "i") && token.v === value;
  }

  next() {
    const token = this.tokens[this.i++];
    if (!token) {
      throw new ParseError("unexpected end");
    }
    return token;
  }

  expect(value) {
    const token = this.next();
    if (token.v !== value || (token.k !== "p" && token.k !== "i")) {
      throw new ParseError(`expected ${value}, got ${token.v}`);
    }
  }

  matchingClose(index) {
    const open = this.tokens[index].v;
    const close = OPENERS[open];
    let depth = 0;
    for (let j = index; j < this.tokens.length; j++) {
      const token = this.tokens[j];
      if (token.k !== "p") {
        continue;
      }
      if (token.v === open) {
        depth++;
      } else if (token.v === close && --depth === 0) {
        return j;
      }
    }
    throw new ParseError(`unbalanced ${open}`);
  }

  skipBalanced() {
    this.i = this.matchingClose(this.i) + 1;
  }

  angleEnd(index) {
    let depth = 0;
    for (let j = index; j < this.tokens.length; j++) {
      const token = this.tokens[j];
      if (token.k === "p" && OPENERS[token.v]) {
        j = this.matchingClose(j);
        continue;
      }
      if (token.k === "p" && token.v === ";") {
        return -1;
      }
      if (token.k === "p" && ANGLE_DELTA[token.v]) {
        depth += ANGLE_DELTA[token.v];
        if (depth <= 0) {
          return j + 1;
        }
      }
    }
    return -1;
  }

  skipAngle() {
    const end = this.angleEnd(this.i);
    if (end < 0) {
      throw new ParseError("unbalanced <");
    }
    this.i = end;
  }

  skipType() {
    if (this.is("|") || this.is("&")) {
      this.next();
    }
    for (;;) {
      while (["typeof", "keyof", "readonly", "unique", "infer", "new"].includes(this.peek()?.v) && this.peek(1)?.k !== "p") {
        this.next();
      }
      if (this.is("(")) {
        this.skipBalanced();
        if (this.is("=>")) {
          this.next();
          continue;
        }
      } else if (this.is("{") || this.is("[")) {
        this.skipBalanced();
      } else if (this.is("<")) {
        this.skipAngle();
        continue;
      } else {
        this.next();
        while (this.is(".")) {
          this.next();
          this.next();
        }
        if (this.is("<")) {
          this.skipAngle();
        }
      }
      while (this.is("[")) {
        this.skipBalanced();
      }
      if (this.is("|") || this.is("&")) {
        this.next();
        continue;
      }
      if (this.is("extends")) {
        this.next();
        continue;
      }
      return;
    }
  }

  stamp(node, startToken) {
    node.f ??= this.f;
    node.s ??= startToken.s;
    node.e ??= this.tokens[this.i - 1].e;
    return node;
  }

  parseExpression() {
    let node = this.parseAssign();
    while (this.is(",")) {
      this.next();
      node = this.parseAssign();
    }
    return node;
  }

  arrowAhead() {
    const token = this.peek();
    if (token?.k === "i" && this.is("=>", 1)) {
      return true;
    }
    if (!this.is("(")) {
      return false;
    }
    const close = this.matchingClose(this.i);
    const after = this.tokens[close + 1];
    if (after?.k === "p" && after.v === "=>") {
      return true;
    }
    if (after?.k === "p" && after.v === ":") {
      const probe = new Parser(this.tokens, close + 2, this.f);
      try {
        probe.skipType();
        return probe.is("=>");
      } catch {
        return false;
      }
    }
    return false;
  }

  skipArrow() {
    if (this.peek().k === "i") {
      this.next();
    } else {
      this.skipBalanced();
      if (this.is(":")) {
        this.next();
        this.skipType();
      }
    }
    this.expect("=>");
    if (this.is("{")) {
      this.skipBalanced();
    } else {
      this.parseAssign();
    }
    return { t: "fn" };
  }

  parseAssign() {
    const startToken = this.peek();
    if (!startToken) {
      throw new ParseError("unexpected end");
    }
    if (this.is("async") && (this.is("(", 1) || (this.peek(1)?.k === "i" && this.is("=>", 2)))) {
      this.next();
      return this.stamp(this.skipArrow(), startToken);
    }
    if (this.arrowAhead()) {
      return this.stamp(this.skipArrow(), startToken);
    }
    let node = this.parseConditional();
    if (this.peek()?.k === "p" && ASSIGNMENT_OPERATORS.has(this.peek().v)) {
      this.next();
      node = this.parseAssign();
    }
    return this.stamp(node, startToken);
  }

  parseConditional() {
    const startToken = this.peek();
    const test = this.parseBinary(0);
    if (!this.is("?")) {
      return test;
    }
    this.next();
    const consequent = this.parseAssign();
    this.expect(":");
    const alternate = this.parseAssign();
    return this.stamp({ t: "cond", test, consequent, alternate }, startToken);
  }

  parseBinary(minPrecedence) {
    const startToken = this.peek();
    let left = this.parseUnary();
    for (;;) {
      const token = this.peek();
      if (!token) {
        return left;
      }
      if (token.k === "i" && (token.v === "as" || token.v === "satisfies")) {
        this.next();
        if (this.is("const")) {
          this.next();
        } else {
          this.skipType();
        }
        continue;
      }
      const precedence = (token.k === "p" || token.v === "in" || token.v === "instanceof") ? BINARY_PRECEDENCE[token.v] : undefined;
      if (precedence === undefined || precedence < minPrecedence) {
        return left;
      }
      this.next();
      const right = this.parseBinary(precedence + 1);
      left = this.stamp({ t: "bin", op: token.v, left, right }, startToken);
    }
  }

  parseUnary() {
    const token = this.peek();
    if (token && (token.k === "p" || token.k === "i") && UNARY_OPERATORS.has(token.v) && !(token.k === "i" && this.peek(1)?.k === "p" && [")", ",", ":", "}"].includes(this.peek(1).v))) {
      this.next();
      return this.stamp({ t: "un", op: token.v, arg: this.parseUnary() }, token);
    }
    if (this.is("<")) {
      this.skipAngle();
      return this.parseUnary();
    }
    return this.parsePostfix();
  }

  parseArguments() {
    this.expect("(");
    const args = [];
    while (!this.is(")")) {
      if (this.is("...")) {
        const spreadToken = this.next();
        args.push(this.stamp({ t: "spread", arg: this.parseAssign() }, spreadToken));
      } else {
        args.push(this.parseAssign());
      }
      if (this.is(",")) {
        this.next();
      } else if (!this.is(")")) {
        throw new ParseError("expected , or )");
      }
    }
    this.next();
    return args;
  }

  genericCallAhead() {
    const end = this.angleEnd(this.i);
    if (end < 0 || end - this.i > MAX_GENERIC_CALL_TOKENS) {
      return false;
    }
    const after = this.tokens[end];
    return after?.k === "p" && after.v === "(";
  }

  parsePostfix() {
    const startToken = this.peek();
    let node = this.parsePrimary();
    for (;;) {
      if (this.is(".") || this.is("?.")) {
        const optional = this.next().v === "?.";
        if (optional && this.is("(")) {
          node = this.stamp({ t: "call", callee: node, args: this.parseArguments() }, startToken);
        } else if (optional && this.is("[")) {
          continue;
        } else {
          node = this.stamp({ t: "mem", obj: node, prop: this.next().v }, startToken);
        }
      } else if (this.is("[")) {
        this.next();
        const property = this.parseExpression();
        this.expect("]");
        node = this.stamp({ t: "idx", obj: node, prop: property }, startToken);
      } else if (this.is("(")) {
        node = this.stamp({ t: "call", callee: node, args: this.parseArguments() }, startToken);
      } else if (this.is("!")) {
        this.next();
      } else if (this.is("<") && this.genericCallAhead()) {
        this.skipAngle();
      } else if (this.peek()?.k === "t") {
        this.next();
      } else {
        return node;
      }
    }
  }

  parseTemplate(token) {
    const expressions = token.expressions.map((subTokens) => {
      try {
        return new Parser(subTokens, 0, this.f).parseExpression();
      } catch {
        return { t: "raw" };
      }
    });
    return { t: "tpl", quasis: token.quasis, expressions };
  }

  parsePrimary() {
    const token = this.peek();
    if (!token) {
      throw new ParseError("unexpected end");
    }
    if (token.k === "s") {
      this.next();
      return this.stamp({ t: "str", v: token.v }, token);
    }
    if (token.k === "n") {
      this.next();
      return this.stamp({ t: "num", v: Number(token.v.replaceAll("_", "")) }, token);
    }
    if (token.k === "t") {
      this.next();
      return this.stamp(this.parseTemplate(token), token);
    }
    if (token.k === "r") {
      this.next();
      return this.stamp({ t: "regex", v: token.v }, token);
    }
    if (token.k === "i") {
      switch (token.v) {
        case "true":
        case "false":
          this.next();
          return this.stamp({ t: "bool", v: token.v === "true" }, token);
        case "null":
        case "undefined":
          this.next();
          return this.stamp({ t: "null" }, token);
        case "new":
          return this.parseNew();
        case "function":
          return this.skipFunction();
        case "class":
          return this.skipClass();
        default:
          this.next();
          return this.stamp({ t: "id", name: token.v }, token);
      }
    }
    if (token.v === "(") {
      this.next();
      const inner = this.parseExpression();
      this.expect(")");
      return inner;
    }
    if (token.v === "[") {
      return this.parseArray();
    }
    if (token.v === "{") {
      return this.parseObject();
    }
    throw new ParseError(`unexpected ${token.v}`);
  }

  parseNew() {
    const startToken = this.next();
    let callee = this.stamp({ t: "id", name: this.next().v }, this.tokens[this.i - 1]);
    while (this.is(".")) {
      this.next();
      callee = this.stamp({ t: "mem", obj: callee, prop: this.next().v }, startToken);
    }
    if (this.is("<")) {
      this.skipAngle();
    }
    const args = this.is("(") ? this.parseArguments() : [];
    return this.stamp({ t: "new", callee, args }, startToken);
  }

  skipFunction() {
    const startToken = this.next();
    if (this.is("*")) {
      this.next();
    }
    if (this.peek()?.k === "i") {
      this.next();
    }
    if (this.is("<")) {
      this.skipAngle();
    }
    this.skipBalanced();
    if (this.is(":")) {
      this.next();
      this.skipType();
    }
    this.skipBalanced();
    return this.stamp({ t: "fn" }, startToken);
  }

  skipClass() {
    const startToken = this.next();
    while (!this.is("{")) {
      this.next();
    }
    this.skipBalanced();
    return this.stamp({ t: "class" }, startToken);
  }

  parseArray() {
    const startToken = this.next();
    const items = [];
    while (!this.is("]")) {
      if (this.is(",")) {
        this.next();
        continue;
      }
      if (this.is("...")) {
        const spreadToken = this.next();
        items.push(this.stamp({ t: "spread", arg: this.parseAssign() }, spreadToken));
      } else {
        items.push(this.parseAssign());
      }
      if (this.is(",")) {
        this.next();
      } else if (!this.is("]")) {
        throw new ParseError("expected , or ]");
      }
    }
    this.next();
    return this.stamp({ t: "arr", items }, startToken);
  }

  parseObject() {
    const startToken = this.next();
    const props = [];
    while (!this.is("}")) {
      if (this.is("...")) {
        this.next();
        props.push({ spread: this.parseAssign() });
      } else {
        while (this.peek().k === "i" && ["get", "set", "async", "static", "public", "private", "readonly"].includes(this.peek().v)
          && !(this.peek(1).k === "p" && [":", ",", "(", "}", "<", "?"].includes(this.peek(1).v))) {
          this.next();
        }
        if (this.is("*")) {
          this.next();
        }
        let key;
        let computedKey;
        const keyToken = this.peek();
        if (this.is("[")) {
          this.next();
          computedKey = this.parseAssign();
          this.expect("]");
        } else if (keyToken.k === "s" || keyToken.k === "i" || keyToken.k === "n") {
          this.next();
          key = keyToken.v;
        } else {
          throw new ParseError(`bad object key ${keyToken.v}`);
        }
        if (this.is("?")) {
          this.next();
        }
        let value;
        if (this.is(":")) {
          this.next();
          value = this.parseAssign();
        } else if (this.is("(") || this.is("<")) {
          if (this.is("<")) {
            this.skipAngle();
          }
          this.skipBalanced();
          if (this.is(":")) {
            this.next();
            this.skipType();
          }
          this.skipBalanced();
          value = { t: "fn" };
        } else if (this.is("=")) {
          this.next();
          value = this.parseAssign();
        } else {
          value = this.stamp({ t: "id", name: key }, keyToken);
        }
        props.push({ key, computedKey, value });
      }
      if (this.is(",")) {
        this.next();
      } else if (!this.is("}")) {
        throw new ParseError("expected , or }");
      }
    }
    this.next();
    return this.stamp({ t: "obj", props }, startToken);
  }
}

// ---------- per-file definitions and imports ----------

const files = [];

function addDefinition(definitions, name, node, position) {
  if (!definitions.has(name)) {
    definitions.set(name, []);
  }
  definitions.get(name).push({ node, position });
}

function collectImports(tokens, fileIndex) {
  const imports = new Map();
  const filePath = files[fileIndex].path;
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].k !== "i" || tokens[i].v !== "import" || tokens[i + 1]?.v === "(") {
      continue;
    }
    let j = i + 1;
    const names = [];
    if (tokens[j]?.v === "type") {
      j++;
    }
    if (tokens[j]?.v === "*" && tokens[j + 1]?.v === "as") {
      names.push({ local: tokens[j + 2].v, imported: "*" });
      j += 3;
    } else if (tokens[j]?.v === "{") {
      j++;
      while (j < tokens.length && tokens[j].v !== "}") {
        if (tokens[j].v === "type") {
          j++;
        }
        const imported = tokens[j].v;
        let local = imported;
        if (tokens[j + 1]?.v === "as") {
          local = tokens[j + 2].v;
          j += 2;
        }
        names.push({ local, imported });
        j++;
        if (tokens[j]?.v === ",") {
          j++;
        }
      }
      j++;
    } else {
      continue;
    }
    if (tokens[j]?.v !== "from" || tokens[j + 1]?.k !== "s") {
      continue;
    }
    const specifier = tokens[j + 1].v;
    if (!specifier.startsWith(".")) {
      continue;
    }
    const target = path.join(path.dirname(filePath), specifier).replace(/\.js$/, ".ts");
    for (const { local, imported } of names) {
      imports.set(local, { target, imported });
    }
  }
  return imports;
}

function collectDefinitions(tokens, fileIndex) {
  const definitions = new Map();
  const scopes = [];
  let pendingScope = null;
  let depth = 0;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.k === "p") {
      if (token.v === "{") {
        depth++;
        if (pendingScope) {
          scopes.push({ ...pendingScope, depth });
          pendingScope = null;
        }
      } else if (token.v === "}") {
        if (scopes.at(-1)?.depth === depth) {
          scopes.pop();
        }
        depth--;
      } else if (token.v === ";") {
        pendingScope = null;
      }
      continue;
    }
    if (token.k !== "i") {
      continue;
    }
    const scope = scopes.at(-1);
    const atScopeBody = scope?.depth === depth;
    if ((token.v === "namespace" || token.v === "module") && tokens[i + 1]?.k === "i" && tokens[i + 2]?.v === "{") {
      pendingScope = { kind: "namespace", name: tokens[i + 1].v };
    } else if (token.v === "class" && tokens[i + 1]?.k === "i" && tokens[i + 1].v !== "extends") {
      pendingScope = { kind: "class", name: tokens[i + 1].v };
    } else if (token.v === "enum" && tokens[i + 1]?.k === "i" && tokens[i + 2]?.v === "{") {
      i = collectEnum(tokens, i, fileIndex, definitions) - 1;
    } else if (atScopeBody && scope.kind === "class" && token.v === "static") {
      let j = i + 1;
      while (["readonly", "public", "private", "protected"].includes(tokens[j]?.v)) {
        j++;
      }
      const nameToken = tokens[j];
      if (nameToken?.k === "i") {
        i = defineFromInitializer(tokens, j + 1, fileIndex, definitions, [`${scope.name}.${nameToken.v}`], nameToken.s) ?? i;
      }
    } else if ((token.v === "const" || token.v === "let" || token.v === "var") && tokens[i + 1]?.k === "i") {
      const name = tokens[i + 1].v;
      const names = atScopeBody && scope.kind === "namespace" ? [name, `${scope.name}.${name}`] : [name];
      i = defineFromInitializer(tokens, i + 2, fileIndex, definitions, names, token.s) ?? i;
    }
  }
  return definitions;
}

function defineFromInitializer(tokens, index, fileIndex, definitions, names, position) {
  const parser = new Parser(tokens, index, fileIndex);
  try {
    if (parser.is("?") || parser.is("!")) {
      parser.next();
    }
    if (parser.is(":")) {
      parser.next();
      parser.skipType();
    }
    if (!parser.is("=")) {
      return undefined;
    }
    parser.next();
    const node = parser.parseAssign();
    if (node.t !== "fn" && node.t !== "class") {
      for (const name of names) {
        addDefinition(definitions, name, node, position);
      }
    }
    return parser.i - 1;
  } catch {
    return undefined;
  }
}

function collectEnum(tokens, index, fileIndex, definitions) {
  const enumName = tokens[index + 1].v;
  const parser = new Parser(tokens, index + 2, fileIndex);
  try {
    parser.expect("{");
    let autoValue = 0;
    while (!parser.is("}")) {
      const memberToken = parser.next();
      let node = { t: "num", v: autoValue };
      if (parser.is("=")) {
        parser.next();
        node = parser.parseAssign();
      }
      autoValue = node.t === "num" ? node.v + 1 : autoValue + 1;
      addDefinition(definitions, `${enumName}.${memberToken.v}`, node, memberToken.s);
      if (parser.is(",")) {
        parser.next();
      }
    }
    return parser.i + 1;
  } catch {
    return index + 2;
  }
}

// ---------- resolution and evaluation ----------

const fileIndexByPath = new Map();
const globalDefinitions = new Map();

function pickDefinition(entries, position) {
  if (!entries?.length) {
    return undefined;
  }
  if (position === undefined) {
    return entries[0].node;
  }
  let best;
  for (const entry of entries) {
    if (entry.position <= position && (!best || entry.position > best.position)) {
      best = entry;
    }
  }
  return (best ?? entries[0]).node;
}

function lookupName(name, fileIndex, position) {
  const file = files[fileIndex];
  const local = pickDefinition(file.definitions.get(name), position);
  if (local) {
    return local;
  }
  const [head, ...rest] = name.split(".");
  const imported = file.imports.get(head);
  if (imported) {
    const targetIndex = fileIndexByPath.get(imported.target);
    if (targetIndex !== undefined) {
      const targetName = imported.imported === "*" ? rest.join(".") : [imported.imported, ...rest].join(".");
      const found = targetName && pickDefinition(files[targetIndex].definitions.get(targetName));
      if (found) {
        return found;
      }
    }
  }
  const global = globalDefinitions.get(name);
  return global?.length === 1 ? global[0] : undefined;
}

const qualifiedName = (node) => {
  if (node.t === "id") {
    return node.name;
  }
  if (node.t === "mem") {
    const objectName = qualifiedName(node.obj);
    return objectName && `${objectName}.${node.prop}`;
  }
  return undefined;
};

const calleeName = (node) => node.callee?.t === "id" ? node.callee.name : node.callee?.t === "mem" ? node.callee.prop : undefined;

function objectProperty(objectNode, key, depth) {
  let found;
  for (const prop of objectNode.props) {
    if (prop.spread) {
      const spread = deref(prop.spread, depth + 1);
      if (spread?.t === "obj") {
        found = objectProperty(spread, key, depth + 1) ?? found;
      }
    } else if ((prop.key ?? evalString(prop.computedKey, depth + 1)) === key) {
      found = prop.value;
    }
  }
  return found;
}

const MAC_DESKTOP_PLATFORM = { isMacintosh: true, isMac: true, isWeb: false, isFirefox: false, isNative: true, isWindows: false, isLinux: false, isElectron: true };

function platformTest(node) {
  if (node?.t === "un" && node.op === "!") {
    const inner = platformTest(node.arg);
    return inner === undefined ? undefined : !inner;
  }
  const name = node?.t === "id" ? node.name : node?.t === "mem" ? node.prop : undefined;
  return name === undefined ? undefined : MAC_DESKTOP_PLATFORM[name];
}

const CALLS_RETURNING_FIRST_ARGUMENT = new Set(["freeze", "registerViewContainer"]);

function deref(node, depth = 0) {
  if (!node || depth > MAX_RESOLVE_DEPTH) {
    return node;
  }
  if (node.t === "cond") {
    const test = platformTest(node.test);
    return test === undefined ? node : deref(test ? node.consequent : node.alternate, depth + 1);
  }
  if (node.t === "id" || node.t === "mem") {
    const name = qualifiedName(node);
    const definition = name && lookupName(name, node.f, node.s);
    if (definition && definition !== node) {
      return deref(definition, depth + 1);
    }
    if (node.t === "mem") {
      const objectNode = deref(node.obj, depth + 1);
      const container = objectNode?.t === "call" && CALLS_RETURNING_FIRST_ARGUMENT.has(calleeName(objectNode)) ? deref(objectNode.args[0], depth + 1) : objectNode;
      if (container?.t === "obj") {
        const value = objectProperty(container, node.prop, depth);
        return value ? deref(value, depth + 1) : undefined;
      }
    }
    return node;
  }
  if (node.t === "idx") {
    const key = evalString(node.prop, depth + 1);
    const objectNode = deref(node.obj, depth + 1);
    if (key !== undefined && objectNode?.t === "obj") {
      return deref(objectProperty(objectNode, key, depth), depth + 1);
    }
  }
  return node;
}

const LOCALIZE_FUNCTIONS = new Set(["localize", "localize2"]);

function evalString(node, depth = 0) {
  const value = deref(node, depth);
  if (!value || depth > MAX_RESOLVE_DEPTH) {
    return undefined;
  }
  switch (value.t) {
    case "str":
      return value.v;
    case "num":
      return String(value.v);
    case "tpl": {
      const parts = value.expressions.map((expression) => evalString(expression, depth + 1));
      if (parts.includes(undefined)) {
        return undefined;
      }
      return value.quasis.map((quasi, index) => quasi + (parts[index] ?? "")).join("");
    }
    case "bin": {
      if (value.op !== "+") {
        return undefined;
      }
      const left = evalString(value.left, depth + 1);
      const right = evalString(value.right, depth + 1);
      return left === undefined || right === undefined ? undefined : left + right;
    }
    case "call":
      return LOCALIZE_FUNCTIONS.has(calleeName(value)) ? evalString(value.args[1], depth + 1) : undefined;
    case "obj": {
      const original = objectProperty(value, "value", depth) ?? objectProperty(value, "original", depth);
      if (original) {
        return evalString(original, depth + 1);
      }
      const spread = value.props.find((prop) => prop.spread);
      return spread ? evalString(spread.spread, depth + 1) : undefined;
    }
    default:
      return undefined;
  }
}

function rawText(node) {
  if (!node || node.f === undefined || node.s === undefined) {
    return undefined;
  }
  const text = files[node.f].source.slice(node.s, node.e).replaceAll(/\s+/g, " ").trim();
  return text.length > MAX_RAW_LENGTH ? `${text.slice(0, MAX_RAW_LENGTH)}…` : text;
}

function jsonValue(node, depth = 0) {
  const value = deref(node, depth);
  if (!value || depth > MAX_RESOLVE_DEPTH) {
    return undefined;
  }
  switch (value.t) {
    case "str":
    case "num":
    case "bool":
      return value.v;
    case "null":
      return null;
    case "un":
      return value.op === "-" && value.arg.t === "num" ? -value.arg.v : undefined;
    case "arr": {
      const items = value.items.map((item) => jsonValue(item, depth + 1));
      return items.includes(undefined) ? undefined : items;
    }
    case "obj": {
      const result = {};
      for (const prop of value.props) {
        const key = prop.key ?? evalString(prop.computedKey, depth + 1);
        const propValue = prop.spread ? undefined : jsonValue(prop.value, depth + 1);
        if (key === undefined || propValue === undefined) {
          return undefined;
        }
        result[key] = propValue;
      }
      return result;
    }
    default:
      return evalString(value, depth);
  }
}

const isTruthyLiteral = (node) => deref(node)?.t === "bool" && deref(node).v === true;

// ---------- context key expressions ----------

const COMPARISON_OPERATORS = { equals: "==", notEquals: "!=", greater: ">", greaterEquals: ">=", smaller: "<", smallerEquals: "<=", regex: "=~", in: "in", notIn: "not in" };

function literalText(node) {
  const value = jsonValue(node);
  if (typeof value === "string") {
    return `'${value}'`;
  }
  return value === undefined ? rawText(node) : String(value);
}

function contextKeyName(node, depth) {
  const value = deref(node, depth);
  if (value?.t === "new" && calleeName({ callee: value.callee }) === "RawContextKey") {
    return evalString(value.args[0], depth + 1);
  }
  return value?.t === "str" ? value.v : undefined;
}

function comparedKeyText(node, depth) {
  const keyOfContextKey = node.t === "mem" && node.prop === "key" ? contextKeyName(node.obj, depth) : undefined;
  return evalString(node, depth) ?? keyOfContextKey ?? rawText(node);
}

function whenText(node, depth = 0) {
  if (!node || depth > MAX_RESOLVE_DEPTH) {
    return undefined;
  }
  const value = deref(node, depth);
  if (!value || value.t === "null") {
    return undefined;
  }
  const key = contextKeyName(value, depth);
  if (key !== undefined) {
    return key;
  }
  if (value.t === "call" && value.callee.t === "mem") {
    const method = value.callee.prop;
    const target = value.callee.obj;
    const args = value.args;
    if (method === "and" || method === "or") {
      const parts = args.map((arg) => whenText(arg, depth + 1)).filter(Boolean);
      if (parts.length <= 1) {
        return parts[0];
      }
      const joined = parts.join(method === "and" ? " && " : " || ");
      return method === "or" ? `(${joined})` : joined;
    }
    if (method === "not") {
      return `!${whenText(args[0], depth + 1) ?? evalString(args[0], depth + 1)}`;
    }
    if (method === "has") {
      return evalString(args[0], depth + 1);
    }
    if (method === "true" || method === "false") {
      return method;
    }
    if (method === "deserialize") {
      return evalString(args[0], depth + 1);
    }
    if (COMPARISON_OPERATORS[method] && args.length === 2) {
      return `${comparedKeyText(args[0], depth + 1)} ${COMPARISON_OPERATORS[method]} ${literalText(args[1])}`;
    }
    const targetKey = contextKeyName(target, depth + 1);
    if (targetKey !== undefined) {
      if (method === "toNegated") {
        return `!${targetKey}`;
      }
      if (method === "isEqualTo") {
        return `${targetKey} == ${literalText(args[0])}`;
      }
      if (method === "notEqualsTo") {
        return `${targetKey} != ${literalText(args[0])}`;
      }
    }
    if (method === "negate") {
      const inner = whenText(target, depth + 1);
      return inner && (/^[\w.:-]+$/.test(inner) ? `!${inner}` : `!(${inner})`);
    }
  }
  return rawText(node);
}

function andWhen(...parts) {
  const present = parts.filter(Boolean);
  return present.length > 1 ? present.map((part) => (part.includes("||") && !part.startsWith("(") ? `(${part})` : part)).join(" && ") : present[0];
}

// ---------- keys ----------

const KEY_LABELS = {
  Enter: "enter", Escape: "escape", Space: "space", Tab: "tab", Backspace: "backspace", Delete: "delete", Insert: "insert",
  Home: "home", End: "end", PageUp: "pageup", PageDown: "pagedown", LeftArrow: "left", UpArrow: "up", RightArrow: "right", DownArrow: "down",
  Semicolon: ";", Equal: "=", Comma: ",", Minus: "-", Period: ".", Slash: "/", Backquote: "`", BracketLeft: "[", Backslash: "\\",
  BracketRight: "]", Quote: "'", IntlBackslash: "oem_102", NumpadAdd: "numpad_add", NumpadSubtract: "numpad_subtract",
  NumpadMultiply: "numpad_multiply", NumpadDivide: "numpad_divide", NumpadDecimal: "numpad_decimal", ContextMenu: "contextmenu",
  PauseBreak: "pausebreak", CapsLock: "capslock", NumLock: "numlock", ScrollLock: "scrolllock",
};
const MAC_MODIFIERS = { WinCtrl: "ctrl", Shift: "shift", Alt: "alt", CtrlCmd: "cmd" };
const MODIFIER_ORDER = ["ctrl", "shift", "alt", "cmd"];

function keyCodeLabel(name) {
  if (KEY_LABELS[name]) {
    return KEY_LABELS[name];
  }
  const match = name.match(/^(?:Key|Digit)(\w)$/);
  return match ? match[1].toLowerCase() : name.toLowerCase();
}

function keyText(node, depth = 0) {
  if (!node || depth > MAX_RESOLVE_DEPTH) {
    return undefined;
  }
  const modifiers = new Set();
  const keys = [];
  let chord;
  const visit = (current, level) => {
    if (!current || level > MAX_RESOLVE_DEPTH) {
      return;
    }
    if (current.t === "bin" && current.op === "|") {
      visit(current.left, level + 1);
      visit(current.right, level + 1);
      return;
    }
    if (current.t === "mem" && current.obj.t === "id" && current.obj.name === "KeyMod") {
      modifiers.add(MAC_MODIFIERS[current.prop]);
      return;
    }
    if (current.t === "mem" && current.obj.t === "id" && current.obj.name === "KeyCode") {
      keys.push(keyCodeLabel(current.prop));
      return;
    }
    if (current.t === "call" && calleeName(current) === "KeyChord") {
      chord = [keyText(current.args[0], level + 1), keyText(current.args[1], level + 1)];
      return;
    }
    const resolved = deref(current, level + 1);
    if (resolved && resolved !== current) {
      visit(resolved, level + 1);
    }
  };
  visit(node, depth);
  if (chord) {
    return chord.includes(undefined) ? undefined : chord.join(" ");
  }
  if (keys.length !== 1) {
    return undefined;
  }
  return [...MODIFIER_ORDER.filter((modifier) => modifiers.has(modifier)), keys[0]].join("+");
}

function macKeys(keybindingObject) {
  const macObject = deref(objectProperty(keybindingObject, "mac", 0));
  const source = macObject?.t === "obj" ? macObject : keybindingObject;
  const primary = keyText(objectProperty(source, "primary", 0));
  const secondaryNode = deref(objectProperty(source, "secondary", 0));
  const secondary = secondaryNode?.t === "arr" ? secondaryNode.items.map((item) => keyText(item)).filter(Boolean) : [];
  return [primary, ...secondary].filter(Boolean);
}

// ---------- areas ----------

const CONTRIB_AREAS = {
  files: "explorer", search: "search", searchEditor: "search", scm: "scm", terminal: "terminal", terminalContrib: "terminal",
  debug: "debug", markers: "problems", preferences: "settings", quickaccess: "quick-input", codeEditor: "editor", outline: "outline",
  timeline: "timeline", extensions: "extensions", tasks: "tasks", testing: "testing", notebook: "notebook", chat: "chat",
  inlineChat: "chat", mcp: "chat", remote: "remote", welcomeGettingStarted: "welcome", themes: "themes", output: "output",
  bulkEdit: "refactor", multiDiffEditor: "diff", mergeEditor: "merge-editor", comments: "comments", snippets: "snippets",
  format: "editor", folding: "editor", emmet: "editor", userDataSync: "settings-sync", keybindings: "keybindings",
};

function areaOf(relativePath) {
  const parts = relativePath.replace(/^src\//, "").split("/");
  if (parts[0] === "extensions") {
    return parts[1];
  }
  const [, layer, kind, name, partName] = parts;
  if (layer === "workbench" && kind === "contrib") {
    return CONTRIB_AREAS[name] ?? name;
  }
  if (layer === "workbench" && kind === "browser" && name === "parts") {
    return partName === "editor" ? "editor-groups" : partName;
  }
  if (layer === "workbench" && kind === "services") {
    return name;
  }
  if (layer === "workbench") {
    return name === "actions" ? `workbench-${partName.replace(/(Actions?|Commands)?\.ts$/, "")}` : "workbench";
  }
  if (layer === "editor") {
    return "editor";
  }
  if (layer === "platform") {
    return name === "quickinput" ? "quick-input" : `platform-${name}`;
  }
  return layer;
}

// ---------- extraction ----------

const commands = new Map();
const keybindings = [];
const settings = new Map();
const menus = [];
let parseFailures = 0;

function lineOf(fileIndex, offset) {
  const file = files[fileIndex];
  file.lineStarts ??= [0, ...[...file.source.matchAll(/\n/g)].map((match) => match.index + 1)];
  let low = 0;
  let high = file.lineStarts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (file.lineStarts[middle] <= offset) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return low + 1;
}

const sourceOf = (fileIndex, offset) => `${files[fileIndex].path}:${lineOf(fileIndex, offset)}`;

const commandsSeenOnlyInMenus = new Set();
const isAgentsWindowSource = (source) => source.startsWith("src/vs/sessions/");

function fillMissing(target, source) {
  for (const [key, value] of Object.entries(source ?? {})) {
    if (target[key] === undefined && value !== undefined) {
      target[key] = value;
    }
  }
  return target;
}

function addCommand(entry, { fromMenu = false } = {}) {
  entry.title = entry.title?.replaceAll("&&", "");
  const existing = commands.get(entry.id);
  const outranksExisting = existing && !fromMenu
    && (commandsSeenOnlyInMenus.has(entry.id) || (isAgentsWindowSource(existing.source) && !isAgentsWindowSource(entry.source)));
  if (!existing || outranksExisting) {
    commands.set(entry.id, fillMissing({ ...entry }, existing));
    if (fromMenu && !existing) {
      commandsSeenOnlyInMenus.add(entry.id);
    } else {
      commandsSeenOnlyInMenus.delete(entry.id);
    }
    return;
  }
  fillMissing(existing, entry);
}

function addKeybinding(command, keys, when, source) {
  for (const key of keys) {
    keybindings.push({ command, key, when, source });
  }
}

function menuIdText(node) {
  const value = deref(node);
  if (value?.t === "new" && calleeName({ callee: value.callee }) === "MenuId") {
    return evalString(value.args[0]);
  }
  if (node?.t === "mem" && node.obj.t === "id" && node.obj.name === "MenuId") {
    return node.prop;
  }
  return evalString(node) ?? rawText(node);
}

function asList(node) {
  const value = deref(node);
  if (!value) {
    return [];
  }
  return value.t === "arr" ? value.items.map((item) => deref(item)).filter((item) => item?.t === "obj") : value.t === "obj" ? [value] : [];
}

function addMenuItem(menuId, item, command, extra) {
  const group = evalString(objectProperty(item, "group", 0));
  const order = jsonValue(objectProperty(item, "order", 0));
  const when = andWhen(extra.precondition, whenText(objectProperty(item, "when", 0)));
  const submenuNode = objectProperty(item, "submenu", 0);
  const submenu = submenuNode ? menuIdText(submenuNode) : undefined;
  const title = submenu ? evalString(objectProperty(item, "title", 0)) : undefined;
  menus.push({ menu: menuId, command, submenu, title, group, order, when, source: extra.source });
}

function handleActionObject(node, offsetNode) {
  const objectNode = deref(node);
  if (objectNode?.t !== "obj") {
    return;
  }
  const property = (key) => objectProperty(objectNode, key, 0);
  const id = evalString(property("id"));
  const actionKeys = ["title", "label", "keybinding", "kbOpts", "f1", "menu", "precondition", "primary", "handler", "menuOpts", "contextMenuOpts"];
  if (!id || !actionKeys.some((key) => property(key) !== undefined)) {
    return;
  }
  const fileIndex = offsetNode.f;
  const source = sourceOf(fileIndex, offsetNode.s);
  const label = property("label");
  const titleNode = property("title") ?? label;
  addCommand({
    id,
    title: evalString(titleNode) ?? evalString(property("alias")),
    category: evalString(property("category")),
    f1: isTruthyLiteral(property("f1")) || label !== undefined || undefined,
    area: areaOf(files[fileIndex].path),
    source,
  });
  const precondition = whenText(property("precondition"));
  for (const keybinding of asList(property("keybinding"))) {
    addKeybinding(id, macKeys(keybinding), andWhen(precondition, whenText(objectProperty(keybinding, "when", 0))), source);
  }
  for (const keybinding of asList(property("kbOpts"))) {
    addKeybinding(id, macKeys(keybinding), andWhen(precondition, whenText(objectProperty(keybinding, "kbExpr", 0))), source);
  }
  if (property("primary") !== undefined || property("mac") !== undefined) {
    addKeybinding(id, macKeys(objectNode), whenText(property("when")), source);
  }
  for (const item of asList(property("menu"))) {
    addMenuItem(menuIdText(objectProperty(item, "id", 0)), item, id, { source });
  }
  for (const item of asList(property("menuOpts"))) {
    addMenuItem(menuIdText(objectProperty(item, "menuId", 0)), item, id, { source });
  }
  for (const item of asList(property("contextMenuOpts"))) {
    const menuNode = objectProperty(item, "menuId", 0);
    addMenuItem(menuNode ? menuIdText(menuNode) : "EditorContext", item, id, { source, precondition });
  }
}

function handleViewOpenCommand(descriptor, offsetNode) {
  const openCommand = deref(objectProperty(descriptor, "openCommandActionDescriptor", 0));
  if (openCommand?.t !== "obj") {
    return;
  }
  const id = evalString(objectProperty(openCommand, "id", 0)) ?? evalString(objectProperty(descriptor, "id", 0));
  if (!id) {
    return;
  }
  const source = sourceOf(offsetNode.f, offsetNode.s);
  const titleNode = objectProperty(openCommand, "title", 0) ?? objectProperty(descriptor, "title", 0) ?? objectProperty(openCommand, "mnemonicTitle", 0);
  addCommand({ id, title: evalString(titleNode), f1: true, area: areaOf(files[offsetNode.f].path), source });
  const keybinding = deref(objectProperty(openCommand, "keybindings", 0));
  if (keybinding?.t === "obj") {
    addKeybinding(id, macKeys(keybinding), whenText(objectProperty(keybinding, "when", 0)), source);
  }
}

function handleMenuItem(menuNode, itemNode, offsetNode) {
  const item = deref(itemNode);
  if (item?.t !== "obj") {
    return;
  }
  const source = sourceOf(offsetNode.f, offsetNode.s);
  const commandNode = deref(objectProperty(item, "command", 0));
  let command;
  if (commandNode?.t === "obj") {
    command = evalString(objectProperty(commandNode, "id", 0));
    if (command) {
      addCommand({
        id: command,
        title: evalString(objectProperty(commandNode, "title", 0)),
        category: evalString(objectProperty(commandNode, "category", 0)),
        area: areaOf(files[offsetNode.f].path),
        source,
      }, { fromMenu: true });
    }
  } else if (commandNode) {
    command = evalString(commandNode);
  }
  addMenuItem(menuIdText(menuNode), item, command, { source });
}

const EDITOR_OPTION_TYPES = [["Boolean", "boolean"], ["Int", "integer"], ["Float", "number"], ["StringEnum", "string"], ["String", "string"]];

function settingFromSchema(key, schemaNode, fallback, source, area) {
  const schema = deref(schemaNode);
  if (schema?.t !== "obj") {
    return;
  }
  const property = (name) => objectProperty(schema, name, 0);
  const typeNode = deref(property("type"));
  const type = typeNode?.t === "arr" ? typeNode.items.map((item) => evalString(item)).join("|") : evalString(typeNode) ?? fallback.type;
  const defaultNode = property("default") ?? fallback.defaultNode;
  const defaultValue = jsonValue(defaultNode);
  const enumValues = jsonValue(property("enum"));
  settings.set(key, {
    key,
    type,
    default: defaultValue,
    defaultRaw: defaultValue === undefined && defaultNode ? rawText(defaultNode) : undefined,
    enum: Array.isArray(enumValues) ? enumValues : undefined,
    description: evalString(property("markdownDescription") ?? property("description")),
    deprecated: property("deprecationMessage") || property("markdownDeprecationMessage") ? true : undefined,
    area,
    source,
  });
}

function handleConfiguration(node, offsetNode) {
  const source = sourceOf(offsetNode.f, offsetNode.s);
  const area = areaOf(files[offsetNode.f].path);
  for (const configuration of asList(node)) {
    const properties = deref(objectProperty(configuration, "properties", 0));
    if (properties?.t !== "obj") {
      continue;
    }
    const visit = (objectNode) => {
      for (const prop of objectNode.props) {
        if (prop.spread) {
          const spread = deref(prop.spread);
          if (spread?.t === "obj") {
            visit(spread);
          }
          continue;
        }
        const key = prop.key ?? evalString(prop.computedKey);
        if (key) {
          settingFromSchema(key, prop.value, {}, source, area);
        }
      }
    };
    visit(properties);
  }
}

function handleEditorOption(callNode) {
  const [optionNode, nameNode, defaultNode] = callNode.args;
  if (optionNode?.t !== "mem" || optionNode.obj.t !== "id" || optionNode.obj.name !== "EditorOption" || callNode.args.length < 4) {
    return;
  }
  const name = evalString(nameNode);
  const schema = deref(callNode.args.at(-1));
  if (!name || schema?.t !== "obj") {
    return;
  }
  const source = sourceOf(callNode.f, callNode.s);
  const nestedKeys = schema.props.filter((prop) => prop.key?.startsWith("editor."));
  if (nestedKeys.length) {
    for (const prop of nestedKeys) {
      settingFromSchema(prop.key, prop.value, {}, source, "editor");
    }
    return;
  }
  const className = callNode.t === "new" ? calleeName({ callee: callNode.callee }) ?? "" : "";
  const type = EDITOR_OPTION_TYPES.find(([marker]) => className.includes(marker))?.[1];
  settingFromSchema(`editor.${name}`, schema, { type, defaultNode }, source, "editor");
}

const CALL_SITES = new Set([
  "super", "new", "registerCommand", "registerCommandAndKeybindingRule", "registerKeybindingRule", "appendMenuItem",
  "appendMenuItems", "addCommand", "registerConfiguration", "registerConfigurations", "registerViewContainer", "registerViews",
]);

const REGISTER_ACTION_FUNCTION = /^register\w*Action$/;

function parseAt(tokens, index, fileIndex) {
  try {
    return new Parser(tokens, index, fileIndex).parsePostfix();
  } catch {
    parseFailures++;
    return undefined;
  }
}

function scanCallSites(tokens, fileIndex) {
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    const isCustomActionRegistration = token.k === "i" && REGISTER_ACTION_FUNCTION.test(token.v) && tokens[i + 2]?.v === "{";
    if (token.k !== "i" || (!CALL_SITES.has(token.v) && !isCustomActionRegistration)) {
      continue;
    }
    const opensCall = tokens[i + 1]?.v === "(";
    if (token.v === "new") {
      if (tokens[i + 1]?.k !== "i") {
        continue;
      }
      const node = parseAt(tokens, i, fileIndex);
      if (node?.t === "new") {
        handleActionObject(node.args[0], node);
        handleEditorOption(node);
      }
      continue;
    }
    if (!opensCall && !(tokens[i + 1]?.v === "<")) {
      continue;
    }
    const node = parseAt(tokens, i, fileIndex);
    if (node?.t !== "call") {
      continue;
    }
    const [first, second] = node.args;
    if (isCustomActionRegistration) {
      handleActionObject(first, node);
      continue;
    }
    switch (token.v) {
      case "super":
        handleActionObject(first, node);
        handleEditorOption(node);
        break;
      case "registerCommand": {
        if (tokens[i - 1]?.v !== "." || tokens[i - 2]?.v !== "CommandsRegistry") {
          break;
        }
        const objectNode = deref(first);
        if (objectNode?.t === "obj") {
          const id = evalString(objectProperty(objectNode, "id", 0));
          const metadata = deref(objectProperty(objectNode, "metadata", 0));
          if (id) {
            addCommand({ id, description: metadata?.t === "obj" ? evalString(objectProperty(metadata, "description", 0)) : undefined, area: areaOf(files[fileIndex].path), source: sourceOf(fileIndex, node.s) });
          }
        } else {
          const id = evalString(first);
          if (id) {
            addCommand({ id, area: areaOf(files[fileIndex].path), source: sourceOf(fileIndex, node.s) });
          }
        }
        break;
      }
      case "registerCommandAndKeybindingRule":
        handleActionObject(first, node);
        break;
      case "registerKeybindingRule": {
        const objectNode = deref(first);
        const id = objectNode?.t === "obj" && evalString(objectProperty(objectNode, "id", 0));
        if (id) {
          addKeybinding(id, macKeys(objectNode), whenText(objectProperty(objectNode, "when", 0)), sourceOf(fileIndex, node.s));
        }
        break;
      }
      case "appendMenuItem":
        handleMenuItem(first, second, node);
        break;
      case "appendMenuItems":
        for (const entry of asList(first)) {
          handleMenuItem(objectProperty(entry, "id", 0), objectProperty(entry, "item", 0), node);
        }
        break;
      case "addCommand": {
        const objectNode = deref(first);
        const id = objectNode?.t === "obj" && evalString(objectProperty(objectNode, "id", 0));
        if (id) {
          addCommand({ id, title: evalString(objectProperty(objectNode, "title", 0)), category: evalString(objectProperty(objectNode, "category", 0)), area: areaOf(files[fileIndex].path), source: sourceOf(fileIndex, node.s) });
        }
        break;
      }
      case "registerViewContainer":
      case "registerViews":
        for (const descriptor of asList(first)) {
          handleViewOpenCommand(descriptor, node);
        }
        break;
      default:
        handleConfiguration(first, node);
    }
  }
}

// ---------- git extension (package.json contributions) ----------

function readExtensionMenuIds() {
  const fileIndex = fileIndexByPath.get("src/vs/workbench/services/actions/common/menusExtensionPoint.ts");
  const mapping = new Map();
  if (fileIndex === undefined) {
    return mapping;
  }
  const tokens = tokenize(files[fileIndex].source).tokens;
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].v === "key" && tokens[i + 1]?.v === ":" && tokens[i + 2]?.k === "s" && tokens[i + 4]?.v === "id" && tokens[i + 6]?.v === "MenuId") {
      mapping.set(tokens[i + 2].v, tokens[i + 8].v);
    }
  }
  return mapping;
}

function extractGitExtension() {
  const extensionDir = path.join(sourceRoot, "extensions", "git");
  const manifest = JSON.parse(fs.readFileSync(path.join(extensionDir, "package.json"), "utf8"));
  const messages = JSON.parse(fs.readFileSync(path.join(extensionDir, "package.nls.json"), "utf8"));
  const localized = (text) => {
    if (typeof text !== "string") {
      return text;
    }
    const message = messages[text.match(/^%(.+)%$/)?.[1]];
    return message === undefined ? text : typeof message === "string" ? message : message.message;
  };
  const source = "extensions/git/package.json";
  const contributes = manifest.contributes;
  for (const command of contributes.commands ?? []) {
    addCommand({ id: command.command, title: localized(command.title), category: localized(command.category), f1: true, area: "git", source, enablement: command.enablement });
  }
  for (const keybinding of contributes.keybindings ?? []) {
    addKeybinding(keybinding.command, [keybinding.mac ?? keybinding.key], keybinding.when, source);
  }
  const menuIds = readExtensionMenuIds();
  for (const [menuKey, items] of Object.entries(contributes.menus ?? {})) {
    for (const item of items) {
      menus.push({ menu: menuIds.get(menuKey) ?? menuKey, contributionPoint: menuKey, command: item.command, submenu: item.submenu, group: item.group, when: item.when, source });
    }
  }
  const configurations = Array.isArray(contributes.configuration) ? contributes.configuration : [contributes.configuration];
  for (const configuration of configurations) {
    for (const [key, schema] of Object.entries(configuration?.properties ?? {})) {
      settings.set(key, {
        key,
        type: Array.isArray(schema.type) ? schema.type.join("|") : schema.type,
        default: schema.default,
        enum: schema.enum,
        description: localized(schema.markdownDescription ?? schema.description),
        deprecated: schema.deprecationMessage || schema.markdownDeprecationMessage ? true : undefined,
        area: "git",
        source,
      });
    }
  }
}

// ---------- main ----------

const isIgnoredSourceFile = (relativePath) => /\/test\/|\.test\.ts$|\.d\.ts$|\/fixtures?\//.test(relativePath);
const isInternalCommand = (id) => id.startsWith("_") || id.startsWith("workbench.action.internal") || /\.test\.|^test\./.test(id);

function listSourceFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".ts"))
    .map((entry) => path.relative(sourceRoot, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"))
    .filter((relativePath) => !isIgnoredSourceFile(relativePath))
    .toSorted();
}

function writeJsonLines(name, entries) {
  const text = `[\n${entries.map((entry) => JSON.stringify(entry)).join(",\n")}\n]\n`;
  fs.writeFileSync(path.join(outDir, name), text);
  return text.length;
}

function main() {
  if (!process.argv.includes("--no-fetch")) {
    refreshSource();
  }
  const started = Date.now();
  const tokenLists = [];
  for (const relativePath of listSourceFiles(path.join(sourceRoot, "src", "vs"))) {
    const fileIndex = files.length;
    const source = fs.readFileSync(path.join(sourceRoot, relativePath), "utf8");
    files.push({ path: relativePath, source });
    fileIndexByPath.set(relativePath, fileIndex);
    tokenLists.push(tokenize(source).tokens);
  }
  files.forEach((file, fileIndex) => {
    file.imports = collectImports(tokenLists[fileIndex], fileIndex);
    file.definitions = collectDefinitions(tokenLists[fileIndex], fileIndex);
    for (const [name, entries] of file.definitions) {
      if (!globalDefinitions.has(name)) {
        globalDefinitions.set(name, []);
      }
      globalDefinitions.get(name).push(...entries.map((entry) => entry.node));
    }
  });
  files.forEach((_file, fileIndex) => scanCallSites(tokenLists[fileIndex], fileIndex));
  extractGitExtension();

  const commandList = [...commands.values()].filter((command) => !isInternalCommand(command.id)).toSorted((a, b) => a.id.localeCompare(b.id));
  const keybindingList = keybindings.filter((keybinding) => !isInternalCommand(keybinding.command)).toSorted((a, b) => a.command.localeCompare(b.command));
  const settingList = [...settings.values()].toSorted((a, b) => a.key.localeCompare(b.key));
  const menuList = menus.filter((item) => !item.command || !isInternalCommand(item.command)).toSorted((a, b) => String(a.menu).localeCompare(String(b.menu)) || String(a.group).localeCompare(String(b.group)));

  fs.mkdirSync(outDir, { recursive: true });
  const sizes = {
    "commands.json": writeJsonLines("commands.json", commandList),
    "keybindings.json": writeJsonLines("keybindings.json", keybindingList),
    "settings.json": writeJsonLines("settings.json", settingList),
    "menus.json": writeJsonLines("menus.json", menuList),
  };
  const meta = {
    repository: VSCODE_REPO_URL,
    commit: git("rev-parse", "HEAD"),
    commitDate: git("log", "-1", "--format=%cI"),
    extractedOn: new Date().toLocaleDateString("sv"),
    sourceFiles: files.length,
    parseFailures,
    counts: { commands: commandList.length, keybindings: keybindingList.length, settings: settingList.length, menus: menuList.length },
    bytes: sizes,
  };
  fs.writeFileSync(path.join(outDir, "meta.json"), `${JSON.stringify(meta, null, 2)}\n`);
  console.log(`extracted ${JSON.stringify(meta.counts)} from ${files.length} files at ${meta.commit.slice(0, 12)} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  console.log(`wrote ${outDir} (${Object.entries(sizes).map(([name, bytes]) => `${name} ${(bytes / 1024).toFixed(0)} KB`).join(", ")})`);
}

main();
