// Problems view filter (PB-02) and Go to Symbol in Workspace over git grep (LI-12). Pure.

/** @typedef {{ rel?: string, file?: string, message: string, rule?: string, level: string }} Problem */

// VS Code's Problems filter box: comma-separated terms, "!term" excludes, and the severity toggles
// (Show Errors / Show Warnings / Show Infos). A term matches the file, message or rule (code).
/** @template {{ rel?: string, file?: string, message: string, rule?: string, level: string }} T @param {T[]} problems @param {{ text?: string, errors?: boolean, warnings?: boolean, infos?: boolean }} filter @returns {T[]} */
export function filterProblems(problems, { text = "", errors = true, warnings = true, infos = true } = {}) {
  const terms = text.split(",").map((term) => term.trim().toLowerCase()).filter(Boolean);
  const include = terms.filter((term) => !term.startsWith("!"));
  const exclude = terms.filter((term) => term.startsWith("!")).map((term) => term.slice(1)).filter(Boolean);
  const shown = { error: errors, warning: warnings, info: infos };
  return problems.filter((problem) => {
    if (!(shown[/** @type {keyof typeof shown} */ (problem.level)] ?? infos)) {
      return false;
    }
    const haystack = `${problem.rel ?? problem.file ?? ""}\n${problem.message}\n${problem.rule ?? ""}`.toLowerCase();
    if (exclude.some((term) => haystack.includes(term))) {
      return false;
    }
    return !include.length || include.some((term) => haystack.includes(term));
  });
}

/** @template T @typedef {{ key: string, rootPath: string, title: string, rel: string, items: T[] }} ProblemFileGroup */

/** @template T @param {{ rel: string, rootPath: string, source: string, title: string } & T} item @returns {string} */
const problemGroupKey = (item) => `${item.rootPath}\0${item.source}\0${item.rel}`;

/** @template T @param {T[]} problems @param {(problem: T) => { rel: string, rootPath: string, source: string, title: string }} meta @returns {Map<string, ProblemFileGroup<T>>} */
export function problemFileGroups(problems, meta) {
  const groups = new Map();
  for (const problem of problems) {
    const info = meta(problem);
    const key = problemGroupKey(info);
    const group = groups.get(key) ?? { key, rootPath: info.rootPath, title: info.title, rel: info.rel, items: [] };
    group.items.push(problem);
    groups.set(key, group);
  }
  return groups;
}

/** @template T @param {T[]} items @param {"tree" | "table"} layout */
export function problemLayout(items, layout) {
  return items.map((item) => ({ ...item, compact: layout === "table" }));
}

/** @typedef {{ name: string, kind: string, file: string, line: number, text: string }} WorkspaceSymbol */

// Definition lines per language: [kind, regex with the name in group 1].
/** @type {[string, RegExp][]} */
const SYMBOL_RULES = [
  ["class", /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/],
  ["interface", /^\s*(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)/],
  ["type", /^\s*(?:export\s+)?type\s+([A-Za-z_$][\w$]*)\s*(?:<[^=]*>)?\s*=/],
  ["enum", /^\s*(?:export\s+)?(?:const\s+)?enum\s+([A-Za-z_$][\w$]*)/],
  ["function", /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/],
  ["function", /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/],
  ["constant", /^\s*export\s+const\s+([A-Za-z_$][\w$]*)/],
  ["function", /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/],
  ["class", /^\s*class\s+([A-Za-z_]\w*)\s*[(:]/],
  ["function", /^func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/],
  ["struct", /^type\s+([A-Za-z_]\w*)\s+(?:struct|interface)\b/],
  ["function", /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+([A-Za-z_]\w*)/],
  ["struct", /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait)\s+([A-Za-z_]\w*)/],
];

// The git grep that finds candidate lines; parseSymbols keeps the real definitions.
export const SYMBOL_GREP = ["git", "grep", "-n", "-I", "--untracked", "--no-color", "-E", "(class|interface|type|enum|function|def|func|fn|struct|trait|const|let|var)[[:space:]]"];

// `git grep -n` output (file:line:text) -> symbols.
/** @param {string} output @returns {WorkspaceSymbol[]} */
export function parseSymbols(output) {
  /** @type {WorkspaceSymbol[]} */
  const symbols = [];
  for (const row of String(output ?? "").split("\n")) {
    const match = /^(.+?):(\d+):(.*)$/.exec(row);
    if (!match) {
      continue;
    }
    for (const [kind, rule] of SYMBOL_RULES) {
      const found = rule.exec(match[3]);
      if (found) {
        symbols.push({ name: found[1], kind, file: match[1], line: Number(match[2]), text: match[3].trim() });
        break;
      }
    }
  }
  return symbols;
}

// Fuzzy match like the `#` picker: query letters in order, case-insensitive. Lower is better.
/** @param {string} name @param {string} query */
function score(name, query) {
  const lower = name.toLowerCase();
  if (lower === query) {
    return 0;
  }
  if (lower.startsWith(query)) {
    return 1;
  }
  if (lower.includes(query)) {
    return 2;
  }
  let at = 0;
  for (const char of query) {
    at = lower.indexOf(char, at) + 1;
    if (!at) {
      return -1;
    }
  }
  return 3;
}

/** @param {WorkspaceSymbol[]} symbols @param {string} query @param {number} [limit] */
export function filterSymbols(symbols, query, limit = 200) {
  const q = query.trim().toLowerCase();
  if (!q) {
    return symbols.slice(0, limit);
  }
  return symbols
    .map((symbol) => ({ symbol, rank: score(symbol.name, q) }))
    .filter((item) => item.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.symbol.name.length - b.symbol.name.length || a.symbol.name.localeCompare(b.symbol.name))
    .slice(0, limit)
    .map((item) => item.symbol);
}
