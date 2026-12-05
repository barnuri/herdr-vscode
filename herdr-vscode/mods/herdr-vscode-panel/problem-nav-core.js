// Go to Next / Previous Problem (F8 / Shift+F8): the Problems rows in the order the panel shows
// them, and the step from the current row, wrapping around as VS Code does.

/**
 * @typedef {{ key: string, kind: "root", problem: any }} RootTarget
 * @typedef {{ key: string, kind: "check", root: string, rel: string, line: number, col: number, item: any }} CheckTarget
 * @typedef {RootTarget | CheckTarget} ProblemTarget
 */

/** @template T @param {T[]} items @param {(item: T) => string} keyOf @returns {Map<string, T[]>} */
function groupBy(items, keyOf) {
  const groups = new Map();
  for (const item of items) {
    const key = keyOf(item);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return groups;
}

// Same order and row keys as the panel's renderProblems: workspace problems grouped by root,
// then each root's check items grouped by file.
/** @param {any[]} problems @param {Record<string, any>} checks @returns {ProblemTarget[]} */
export function problemTargets(problems, checks) {
  /** @type {ProblemTarget[]} */
  const targets = [];
  for (const items of groupBy(problems, (problem) => problem.root.path).values()) {
    targets.push(...items.map((problem) => /** @type {RootTarget} */ ({ key: `pr-${problem.id}`, kind: "root", problem })));
  }
  for (const [rootPath, entry] of Object.entries(checks ?? {})) {
    for (const [rel, items] of groupBy(entry?.items ?? [], (/** @type {any} */ item) => item.rel)) {
      targets.push(...items.map((item, index) => /** @type {CheckTarget} */ ({ key: `ck-${rootPath}-${rel}-${index}`, kind: "check", root: rootPath, rel, line: item.line, col: item.col, item })));
    }
  }
  return targets;
}

// The target `delta` rows from `currentKey`; with no current row, F8 starts at the first row and
// Shift+F8 at the last.
/** @param {ProblemTarget[]} targets @param {string | null | undefined} currentKey @param {1 | -1} delta @returns {ProblemTarget | null} */
export function stepProblem(targets, currentKey, delta) {
  if (!targets.length) {
    return null;
  }
  const at = targets.findIndex((target) => target.key === currentKey);
  if (at < 0) {
    return delta > 0 ? targets[0] : targets[targets.length - 1];
  }
  return targets[(at + delta + targets.length) % targets.length];
}

// The value that opens a problem's file at its line and column (col is dropped when missing).
/** @param {string} root @param {string} rel @param {{ line?: number, col?: number }} item @returns {{ root: string, on: null, rel: string, line?: number, col?: number }} */
export function problemOpenValue(root, rel, item) {
  return { root, on: null, rel, line: item.line, col: item.col };
}
