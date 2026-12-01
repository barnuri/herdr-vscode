// Test view (TS-01, TS-03, TS-05): detect the runner, build its command with a machine-readable
// reporter, parse the result into one flat list, and group it for the tree. Pure: callers read the
// files, run the command with exec and pass the output text.

/**
 * @typedef {"node" | "vitest" | "jest" | "pytest"} Runner
 * @typedef {"passed" | "failed" | "skipped"} TestStatus
 * @typedef {{ id: string, name: string, suite: string[], file: string, line: number, status: TestStatus, duration: number, message: string }} TestResult
 */

export const RUNNERS = ["vitest", "jest", "node", "pytest"];
const PYTEST_FILES = ["pytest.ini", "conftest.py", "tox.ini", "setup.cfg"];
const NODE_TEST = /\bnode\b[^&|;]*--test\b/;
const XML_ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

// Runners a folder uses. `pkg` is package.json (parsed), `files` the names in the folder,
// `pyproject` the pyproject.toml text.
/** @param {{ pkg?: any, files?: string[], pyproject?: string }} found @returns {Runner[]} */
export function detectRunners({ pkg = null, files = [], pyproject = "" } = {}) {
  /** @type {Runner[]} */
  const runners = [];
  const deps = { ...pkg?.dependencies, ...pkg?.devDependencies };
  const testScript = String(pkg?.scripts?.test ?? "");
  if (deps.vitest || /\bvitest\b/.test(testScript)) {
    runners.push("vitest");
  }
  if (deps.jest || /\bjest\b/.test(testScript)) {
    runners.push("jest");
  }
  if (NODE_TEST.test(testScript)) {
    runners.push("node");
  }
  if (files.some((name) => PYTEST_FILES.includes(name)) || /\[tool\.pytest/.test(pyproject)) {
    runners.push("pytest");
  }
  return runners;
}

/** @param {string} text */
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// A name filter matching exactly these tests, for -t / --test-name-pattern.
/** @param {TestResult[]} tests */
export function namePattern(tests) {
  const names = [...new Set(tests.map((test) => test.name))];
  return names.length ? `^(${names.map(escapeRegex).join("|")})$` : "";
}

/** @param {string} pattern @param {(string)[]} flag */
const optional = (pattern, flag) => (pattern ? [...flag, pattern] : []);

// The command for a runner. `only` limits the run to these tests (Run Failed, Run Test).
// `report` is the file the pytest JUnit report goes to (pytest cannot write it to stdout).
/** @param {Runner} runner @param {{ only?: TestResult[], files?: string[], report?: string, pm?: string }} [options] @returns {string[]} */
export function testCommand(runner, { only = [], files = [], report = "", pm = "npx" } = {}) {
  const runFiles = [...new Set([...files, ...only.map((test) => test.file).filter(Boolean)])];
  if (runner === "node") {
    // node --test matches a pattern against the test name only, not its suites.
    return ["node", "--test", "--test-reporter=junit", ...optional(namePattern(only), ["--test-name-pattern"]), ...runFiles];
  }
  if (runner === "vitest") {
    return [pm, "vitest", "run", "--reporter=json", ...optional(fullPattern(only), ["-t"]), ...runFiles];
  }
  if (runner === "jest") {
    return [pm, "jest", "--json", ...optional(fullPattern(only), ["-t"]), ...runFiles];
  }
  const ids = only.length ? only.map((test) => test.id) : files;
  return ["python3", "-m", "pytest", "-q", `--junitxml=${report}`, ...ids];
}

// jest and vitest match -t against the full name (suites and title joined by spaces).
/** @param {TestResult[]} tests */
function fullPattern(tests) {
  const names = [...new Set(tests.map((test) => [...test.suite, test.name].join(" ")))];
  return names.length ? `^(${names.map(escapeRegex).join("|")})$` : "";
}

/** @param {string} text */
const decode = (text) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, code) => {
    if (code[0] === "#") {
      return String.fromCodePoint(code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : Number(code.slice(1)));
    }
    return XML_ENTITIES[/** @type {keyof typeof XML_ENTITIES} */ (code)] ?? all;
  });

/** @param {string} tag */
function attributes(tag) {
  /** @type {Record<string, string>} */
  const attrs = {};
  for (const match of tag.matchAll(/([\w:-]+)="([^"]*)"/g)) {
    attrs[match[1]] = decode(match[2]);
  }
  return attrs;
}

// file:line from a stack or pytest location in a failure body.
/** @param {string} body @param {string} file */
function lineIn(body, file) {
  if (!file) {
    return 0;
  }
  const base = file.split("/").pop() ?? file;
  const match = new RegExp(`${escapeRegex(base)}:(\\d+)`).exec(body);
  return match ? Number(match[1]) : 0;
}

// JUnit XML from `node --test --test-reporter=junit` and `pytest --junitxml`.
/** @param {string} xml @param {{ runner?: Runner, root?: string }} [options] @returns {TestResult[]} */
export function parseJunit(xml, { runner = "node", root = "" } = {}) {
  /** @type {TestResult[]} */
  const results = [];
  /** @type {string[]} */
  const suites = [];
  const tokens = /<testsuite\b([^>]*?)(\/?)>|<\/testsuite>|<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g;
  for (const match of String(xml ?? "").matchAll(tokens)) {
    if (match[0].startsWith("</testsuite")) {
      suites.pop();
    } else if (match[0].startsWith("<testsuite")) {
      if (!match[2]) {
        suites.push(attributes(match[1]).name ?? "");
      }
    } else {
      results.push(junitCase(attributes(match[3]), match[5] ?? "", runner === "pytest" ? [] : [...suites], { runner, root }));
    }
  }
  return results;
}

/** @param {Record<string, string>} attrs @param {string} body @param {string[]} suite @param {{ runner: Runner, root: string }} options @returns {TestResult} */
function junitCase(attrs, body, suite, { runner, root }) {
  const failure = /<(failure|error)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/.exec(body);
  const skipped = /<skipped\b/.test(body);
  const name = attrs.name ?? "";
  let file = attrs.file ?? "";
  let id = [...suite, name].join(" > ");
  if (runner === "pytest") {
    // classname "tests.test_math.TestMath" -> file tests/test_math.py, class TestMath.
    const parts = (attrs.classname ?? "").split(".");
    const classIndex = parts.findIndex((part) => /^[A-Z]/.test(part));
    const moduleParts = classIndex === -1 ? parts : parts.slice(0, classIndex);
    file = file || `${moduleParts.join("/")}.py`;
    suite = classIndex === -1 ? [] : parts.slice(classIndex);
    id = [file, ...suite, name].join("::");
  }
  if (root && file.startsWith(`${root}/`)) {
    file = file.slice(root.length + 1);
  }
  const message = failure ? decode(failure[3] ?? "").trim() || attributes(failure[2]).message || "" : "";
  /** @type {TestStatus} */
  const status = failure ? "failed" : skipped ? "skipped" : "passed";
  return { id, name, suite, file, line: lineIn(message, file), status, duration: Math.round(Number(attrs.time || 0) * 1000), message };
}

// The JSON object in a jest --json or vitest --reporter=json output (vitest may print a banner).
/** @param {string} text */
function jsonIn(text) {
  const source = String(text ?? "");
  const start = source.indexOf("{");
  const end = source.lastIndexOf("}");
  if (start === -1 || end < start) {
    return null;
  }
  try {
    return JSON.parse(source.slice(start, end + 1));
  } catch {
    return null;
  }
}

/** @param {string} status @returns {TestStatus} */
const jestStatus = (status) => (status === "passed" ? "passed" : status === "failed" ? "failed" : "skipped");

// jest --json and vitest --reporter=json (vitest writes the jest format).
/** @param {string} text @param {{ root?: string }} [options] @returns {TestResult[]} */
export function parseJestJson(text, { root = "" } = {}) {
  const report = jsonIn(text);
  /** @type {TestResult[]} */
  const results = [];
  for (const fileResult of report?.testResults ?? []) {
    let file = String(fileResult.name ?? "");
    const absolute = file;
    if (root && file.startsWith(`${root}/`)) {
      file = file.slice(root.length + 1);
    }
    for (const item of fileResult.assertionResults ?? []) {
      const suite = (item.ancestorTitles ?? []).map(String);
      const message = (item.failureMessages ?? []).join("\n");
      results.push({
        id: `${file}::${[...suite, item.title].join(" > ")}`,
        name: String(item.title ?? ""),
        suite,
        file,
        line: item.location?.line ?? lineIn(message, absolute),
        status: jestStatus(item.status),
        duration: Math.round(Number(item.duration ?? 0)),
        message,
      });
    }
    if (!(fileResult.assertionResults ?? []).length && fileResult.message) {
      // A file that failed to load (syntax error, missing import) has no tests, only a message.
      results.push({ id: `${file}::`, name: "(load)", suite: [], file, line: 0, status: "failed", duration: 0, message: String(fileResult.message) });
    }
  }
  return results;
}

/** @param {Runner} runner @param {string} text @param {{ root?: string }} [options] */
export const parseTestOutput = (runner, text, options = {}) =>
  runner === "vitest" || runner === "jest" ? parseJestJson(text, options) : parseJunit(text, { ...options, runner });

/** @param {TestResult[]} results */
export function summarize(results) {
  const count = (/** @type {TestStatus} */ status) => results.filter((test) => test.status === status).length;
  return {
    total: results.length,
    passed: count("passed"),
    failed: count("failed"),
    skipped: count("skipped"),
    duration: results.reduce((sum, test) => sum + test.duration, 0),
  };
}

/** @param {TestResult[]} results */
export const failedTests = (results) => results.filter((test) => test.status === "failed");

/** @template T @param {T[]} results @param {{ text?: string, status?: TestStatus | "all" }} filter */
export function filterTests(results, { text = "", status = "all" } = {}) {
  const query = text.trim().toLowerCase();
  return /** @type {T[]} */ (results.filter((test) => {
    const item = /** @type {TestResult} */ (test);
    const matchesStatus = status === "all" || item.status === status;
    const matchesText = !query || `${item.file} ${item.suite.join(" ")} ${item.name} ${item.message}`.toLowerCase().includes(query);
    return matchesStatus && matchesText;
  }));
}

/** @param {TestResult[]} before @param {TestResult[]} after */
export function continuousChanges(before, after) {
  const previous = new Map(before.map((test) => [test.id, test.status]));
  return after.filter((test) => previous.has(test.id) && previous.get(test.id) !== test.status);
}

// Merge a partial run (Run Failed, Run Test) into the last full results: same id replaces.
/** @param {TestResult[]} previous @param {TestResult[]} next */
export function mergeResults(previous, next) {
  const byId = new Map(next.map((test) => [test.id, test]));
  const merged = previous.map((test) => byId.get(test.id) ?? test);
  const known = new Set(previous.map((test) => test.id));
  return [...merged, ...next.filter((test) => !known.has(test.id))];
}

/**
 * @typedef {{ label: string, status: TestStatus, children: TestNode[], test: TestResult | null, key: string }} TestNode
 */

/** @param {TestStatus[]} statuses @returns {TestStatus} */
const rollUp = (statuses) => (statuses.includes("failed") ? "failed" : statuses.every((status) => status === "skipped") ? "skipped" : "passed");

// Tree for the Test view: file > suite > test, each node with the worst status of its children.
/** @param {TestResult[]} results @returns {TestNode[]} */
export function testTree(results) {
  /** @type {TestNode[]} */
  const roots = [];
  /** @param {TestNode[]} list @param {string} label @param {string} key */
  const child = (list, label, key) => {
    let node = list.find((item) => item.label === label && !item.test);
    if (!node) {
      node = { label, status: "passed", children: [], test: null, key };
      list.push(node);
    }
    return node;
  };
  for (const test of results) {
    let list = roots;
    let key = test.file;
    for (const label of [test.file || "(no file)", ...test.suite]) {
      const node = child(list, label, key);
      list = node.children;
      key = `${key}>${label}`;
    }
    list.push({ label: test.name, status: test.status, children: [], test, key: test.id });
  }
  /** @param {TestNode} node @returns {TestStatus} */
  const fill = (node) => {
    if (!node.test) {
      node.status = rollUp(node.children.map(fill));
    }
    return node.status;
  };
  roots.forEach(fill);
  return roots;
}
