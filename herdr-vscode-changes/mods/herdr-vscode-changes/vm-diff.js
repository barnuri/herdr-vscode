// The diff view's logic without UI: git arguments, row building, hunk navigation and hunk staging.
// The desktop renderer (mods/herdr-vscode-changes/diff.js) and a web renderer share it.
// Pure helpers take plain data; createVm(host) runs git through a Host (shared/host.js).
import { READ, diffRows, splitRows } from "./git-core.js";
import { splitHunks, hunkPatch } from "./scm-core.js";
import { diffOptionArgs } from "./text-core.js";

export const MAX_ROWS = 6000;
export const SHORT_SHA = 8;
export const HUNK_ROW = "@";
export const ADDED = "+";
export const REMOVED = "-";
export const CONTEXT = " ";
export const CONFLICT = "conflict";
export const LOCAL_SCOPE = "local";
const PLAIN_DIFF = ["--no-ext-diff", "--no-textconv", "--no-color"];
// Side by side shows the whole file: the diff is read again with every line as context (display only;
// hunks, staging and the hunk count keep the normal diff).
export const FULL_CONTEXT = 1000000;
// Writes a patch to a temp file and prints its path, so a confirm dialog can show a short git command.
export const SAVE_PATCH = 'f=$(mktemp) || exit 1; printf "%s" "$1" > "$f" && printf "%s" "$f"';
// Applies a patch to the index from a temp file; the patch travels as an argument, never as script.
export const APPLY = 'f=$(mktemp) || exit 1; printf "%s" "$1" > "$f"; shift; git "$@" "$f"; c=$?; rm -f "$f"; exit $c';

/** @typedef {{scope?: string, sha?: string, ref?: string, base?: string, head?: string, path: string, root: string, on?: string | null, untracked?: boolean, subject?: string, copy?: string, left?: string, temp?: string, label?: string}} DiffTarget */
/** @typedef {{kind?: string, text?: string, old?: number, next?: number, left?: any, right?: any, hunk?: number}} DiffRow */
/** @typedef {{hunks: any[][], head: any[]}} HunkData */

/** @param {DiffTarget} target @returns {string[]} */
export function baseDiffArgs(target) {
  if (target.scope === "commit") {
    return ["--literal-pathspecs", "show", "--format=", "-m", "--first-parent", ...PLAIN_DIFF, String(target.sha), "--", target.path];
  }
  if (target.scope === "stash") {
    return ["--literal-pathspecs", "diff", ...PLAIN_DIFF, `${target.ref}^1`, String(target.ref), "--", target.path];
  }
  // hv --diff a b: two files anywhere (code --diff); exit code 1 means "they differ".
  if (target.scope === "files") {
    return ["diff", "--no-index", ...PLAIN_DIFF, "--", String(target.left), `${target.root}/${target.path}`];
  }
  if (target.scope === "compare") {
    return ["--literal-pathspecs", "diff", ...PLAIN_DIFF, `${target.base}...${target.head ?? "HEAD"}`, "--", target.path];
  }
  // Compare with HEAD: the working-tree file against its last commit.
  if (target.scope === "head") {
    return ["--literal-pathspecs", "diff", ...PLAIN_DIFF, "HEAD", "--", target.path];
  }
  // EX-12 save conflict: the file on disk against the unsaved text in a temp file (target.base).
  if (target.scope === CONFLICT) {
    return ["diff", "--no-index", ...PLAIN_DIFF, "--", target.path, String(target.base)];
  }
  // GH-04: a local history copy (outside the repo) against the file now.
  if (target.scope === LOCAL_SCOPE) {
    return ["diff", "--no-index", ...PLAIN_DIFF, "--", target.copy ?? "", target.path];
  }
  return ["--literal-pathspecs", "diff", ...(target.scope === "staged" ? ["--cached"] : []), ...PLAIN_DIFF, "--", target.path];
}

// `git diff --no-index` exits 1 when the files differ.
/** @param {{ scope?: string }} target @param {number} code */
export const diffOk = (target, code) => code === 0 || ((target.scope === LOCAL_SCOPE || target.scope === CONFLICT || target.scope === "files") && code === 1);

// ignoreTrimWhitespace (ED-29): hide leading/trailing whitespace changes; hunks are not stageable then.
/** @param {DiffTarget} target @param {number|null} [context] @param {{ignoreTrimWhitespace?: boolean}} [options] @returns {string[]} */
export function diffArgs(target, context = null, { ignoreTrimWhitespace = false } = {}) {
  const args = baseDiffArgs(target);
  const extra = [...diffOptionArgs({ ignoreTrimWhitespace }), ...(context ? [`-U${context}`] : [])];
  if (!extra.length) {
    return args;
  }
  const at = args.indexOf("--");
  return [...args.slice(0, at), ...extra, ...args.slice(at)];
}

/** @param {DiffTarget} target @returns {string} */
export function scopeLabel(target) {
  if (target.untracked) {
    return "new";
  }
  if (target.temp && target.label) {
    return target.label;
  }
  if (target.scope === "commit") {
    return `commit ${String(target.sha).slice(0, SHORT_SHA)}`;
  }
  if (target.scope === "stash") {
    return String(target.ref);
  }
  if (target.scope === "compare") {
    return `${target.base}…${target.head ?? "HEAD"}`;
  }
  if (target.scope === "head") {
    return "HEAD";
  }
  if (target.scope === CONFLICT) {
    return "disk ↔ unsaved";
  }
  if (target.scope === LOCAL_SCOPE) {
    return target.subject ? `local · ${target.subject}` : "local history";
  }
  return String(target.scope);
}

// The diff tab's name says what it compares, so it differs from the file tab of the same file: "util.js (Working Tree)".
/** @param {string} path @param {{scope?: string, untracked?: boolean}} target @returns {string} */
export function diffTabName(path, target) {
  const file = path.split("/").pop();
  const side = target.scope === "staged" ? "Index" : target.scope === "unstaged" ? "Working Tree" : scopeLabel(/** @type {DiffTarget} */ (/** @type {unknown} */ (target)));
  return `${file} (${side})`;
}

// The target's identity: a new key means a new file to show.
/** @param {DiffTarget} target */
export const targetKey = (target) => `${target.on ?? ""}|${target.root}|${target.scope}|${target.sha ?? target.ref ?? target.base ?? target.copy ?? ""}|${target.path}`;

/** @param {DiffRow} row @returns {string|null} */
export function changeKind(row) {
  if (row.kind === ADDED) {
    return "added";
  }
  if (row.kind === REMOVED) {
    return "removed";
  }
  if (row.kind !== "pair") {
    return null;
  }
  const removed = row.left?.kind === REMOVED;
  const added = row.right?.kind === ADDED;
  if (removed && added) {
    return "modified";
  }
  return added ? "added" : removed ? "removed" : null;
}

// Runs of changed rows as { kind, start, end } over the row indexes.
/** @param {DiffRow[]} items @returns {{kind: string, start: number, end: number}[]} */
export function changeRuns(items) {
  /** @type {{kind: string, start: number, end: number}[]} */
  const runs = [];
  items.forEach((row, index) => {
    const kind = changeKind(row);
    const last = runs[runs.length - 1];
    if (kind && last?.kind === kind && last.end === index) {
      last.end = index + 1;
    } else if (kind) {
      runs.push({ kind, start: index, end: index + 1 });
    }
  });
  return runs;
}

/** @param {any} value */
export const lineNumber = (value) => (value !== undefined ? String(value) : "");

/** @param {any} target */
export const stageableScope = (target) => target.scope === "unstaged" || target.scope === "staged";

// Stage, unstage and pick-lines actions exist only for the working tree and the index. The HEAD, saved and
// clipboard compares are read-only: a hunk there is not a patch for the index.
/** @param {{scope?: string, temp?: string}|null|undefined} target */
export const hunkStageable = (target) => Boolean(target && stageableScope(target) && !target.temp);

// Compare with Saved (the editor text against the file on disk) and Compare with Clipboard (the clipboard
// against the file) both put the text in a temp folder, in a file with the same name, and diff the file
// against it with the `files` scope.
export const COMPARE_TEMP_SCRIPT = 'd=$(mktemp -d) || exit 1; printf "%s" "$d"';
export const COMPARE_LABELS = { saved: "saved ↔ unsaved", clipboard: "file ↔ clipboard" };

// A file in the working tree, index or HEAD view that exists on this machine.
/** @param {{scope?: string, on?: string|null, temp?: string}|null|undefined} target */
export const textCompareable = (target) => Boolean(target && !target.on && !target.temp && (target.scope === "unstaged" || target.scope === "staged" || target.scope === "head"));

// Only a folder that `mktemp -d` made may be trashed afterwards.
/** @param {unknown} dir */
export const isCompareTemp = (dir) => typeof dir === "string" && /^\/(?:[^/]+\/)*tmp\.[A-Za-z0-9]+$/.test(dir);

/** @param {{kind: "saved"|"clipboard", root: string, path: string, dir: string}} options @returns {DiffTarget} */
export function textCompareTarget({ kind, root, path, dir }) {
  return { scope: "files", left: `${root}/${path}`, root: dir, path: path.split("/").pop() ?? path, temp: dir, label: COMPARE_LABELS[kind] };
}

// Compare with HEAD is offered for a tracked file in the working tree or the index (an untracked file has no HEAD side).
/** @param {{scope?: string, on?: string|null, untracked?: boolean}|null} target */
export const headCompareable = (target) => Boolean(target && !target.on && !target.untracked && stageableScope(target));

// The working tree side is editable in the split layout (a local repo; writeTextFile has no `on`).
/** @param {any} target */
export const editableTarget = (target) => Boolean(target && !target.on && (target.untracked || target.scope === "unstaged"));

/** @param {any} head */
export const isMergeDiff = (head) => /^diff --(cc|combined)/.test(head[0] ?? "");

// Puts each hunk's header row before the first side-by-side row at or after the hunk's new start, so
// hunk navigation and staging keep working on the whole-file rows.
/** @param {any[]} pairs @param {any[]} headers */
export function spliceHunks(pairs, headers) {
  const out = [];
  let next = 0;
  let lastNew = 0;
  const anchorOf = (/** @type {any} */ header) => {
    const match = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(header.text);
    const start = Number(match?.[1] ?? 0);
    return start + (match?.[2] === "0" ? 1 : 0);
  };
  for (const row of pairs) {
    // A side-by-side pair counts by its right side; a unified row by itself.
    const side = row.kind === "pair" ? row.right : row;
    const line = side?.next ?? lastNew + 1;
    while (next < headers.length && anchorOf(headers[next]) <= line) {
      out.push(headers[next++]);
    }
    out.push(row);
    lastNew = side?.next ?? lastNew;
  }
  return [...out, ...headers.slice(next)];
}

// An untracked file as a diff that adds every line; a problem text when it can't be shown.
/** @param {string | null} text @returns {{lines: string[] | null, problem: string | null}} */
export function untrackedDiff(text) {
  if (text === null) {
    return { lines: null, problem: "This file is gone, too large, or unreadable." };
  }
  if (text.includes("\0")) {
    return { lines: null, problem: "Binary file." };
  }
  const all = text.replace(/\r/g, "").replace(/\n$/, "").split("\n");
  return { lines: [`@@ -0,0 +1,${all.length} @@ new file`, ...all.map((line) => `+${line}`)], problem: null };
}

// The whole-file diff's lines from its first hunk header on, or null.
/** @param {{code: number, stdout: string}} full @param {DiffTarget} [target] @returns {string[] | null} */
export function fullContextLines(full, target = { path: "", root: "" }) {
  const ok = diffOk(target, full.code);
  const lines = ok ? full.stdout.replace(/\n$/, "").split("\n") : [];
  const first = lines.findIndex((line) => line.startsWith("@@"));
  return ok && first >= 0 ? lines.slice(first) : null;
}

// A tracked file's `git diff` output: the lines from the first hunk on and the stageable hunks, or a problem.
/** @param {DiffTarget} target @param {string} stdout @param {{ignoreTrimWhitespace?: boolean}} [options] @returns {{lines: string[] | null, hunks: HunkData | null, problem: string | null}} */
export function trackedDiff(target, stdout, { ignoreTrimWhitespace = false } = {}) {
  const lines = stdout.replace(/\n$/, "").split("\n");
  const first = lines.findIndex((line) => line.startsWith("@@"));
  if (first < 0) {
    return { lines: null, hunks: null, problem: /^Binary files/m.test(stdout) ? "Binary file changed." : "No changes to show here any more." };
  }
  const parts = splitHunks(lines);
  const hunks = hunkStageable(target) && !target.untracked && !isMergeDiff(parts.head) && !ignoreTrimWhitespace ? parts : null;
  return { lines: lines.slice(first), hunks, problem: null };
}

// Unified rows, side-by-side pairs and counts from the diff lines (and the whole-file lines, if any).
/**
 * @param {string[]} lines @param {string[] | null} fullLines @param {{hunk?: number, tab?: string}} [options]
 * @returns {{rows: DiffRow[], lines: DiffRow[], pairs: DiffRow[], truncated: boolean, hunk: number, hunkCount: number, adds: number, dels: number}}
 */
export function buildDiffView(lines, fullLines, { hunk = 0, tab = "    " } = {}) {
  const untab = (/** @type {string} */ line) => line.replace(/\t/g, tab);
  const truncated = lines.length > MAX_ROWS;
  /** @type {DiffRow[]} */
  const rows = diffRows(lines.slice(0, MAX_ROWS).map(untab));
  let hunkCount = 0;
  for (const row of rows) {
    if (row.kind === HUNK_ROW) {
      row.hunk = hunkCount++;
    }
  }
  // Whole-file rows with the normal hunk headers spliced in; without them, the normal rows.
  const headers = rows.filter((row) => row.kind === HUNK_ROW);
  const whole = fullLines?.length ? diffRows(fullLines.slice(0, MAX_ROWS).map(untab)).filter((/** @type {DiffRow} */ row) => row.kind !== HUNK_ROW) : null;
  return {
    rows,
    lines: whole ? spliceHunks(whole, headers) : rows,
    pairs: whole ? spliceHunks(splitRows(whole), headers) : splitRows(rows),
    truncated,
    hunk: Math.min(hunk, Math.max(0, hunkCount - 1)),
    hunkCount,
    adds: rows.filter((row) => row.kind === ADDED).length,
    dels: rows.filter((row) => row.kind === REMOVED).length,
  };
}

// The next (step 1) or previous (step -1) hunk, wrapping; and the row index of its header.
/** @param {{hunk: number, count: number, items: DiffRow[]}} state @param {number} step */
export function stepHunk({ hunk, count, items }, step) {
  if (!count) {
    return null;
  }
  const next = (hunk + step + count) % count;
  return { hunk: next, index: items.findIndex((row) => row.kind === HUNK_ROW && row.hunk === next) };
}

// The first new-side line of a hunk (from its @@ header), or 0.
/** @param {any[] | undefined} hunk */
export const hunkFirstLine = (hunk) => Number(/^@@ -\d+(?:,\d+)? \+(\d+)/.exec(hunk?.[0] ?? "")?.[1]) || 0;

// `sh -c APPLY` arguments that stage (or, for a staged diff, unstage) a patch.
/** @param {string} patch @param {boolean} unstage */
export function applyPatchArgs(patch, unstage) {
  return ["-c", APPLY, "herdr-vscode-apply", patch, ...READ, "apply", "--cached", "--whitespace=nowarn", ...(unstage ? ["--reverse"] : [])];
}

// The same for one hunk.
/** @param {HunkData} hunks @param {any[]} hunk @param {boolean} unstage */
export const applyHunkArgs = (hunks, hunk, unstage) => applyPatchArgs(hunkPatch(hunks.head, hunk), unstage);

/**
 * A diff view model over a Host. `state` is plain data; actions update it and notify subscribers.
 * @param {import("./host.js").Host} host
 */
export function createVm(host) {
  /** @type {Set<() => void>} */
  const listeners = new Set();
  const state = {
    /** @type {DiffTarget | null} */ target: null,
    /** @type {string | null} */ key: null,
    /** @type {DiffRow[] | null} */ rows: null,
    /** @type {DiffRow[] | null} */ lines: null,
    /** @type {DiffRow[] | null} */ pairs: null,
    /** @type {HunkData | null} */ hunks: null,
    /** @type {string | null} */ problem: null,
    hunk: 0,
    adds: 0,
    dels: 0,
    truncated: false,
    split: false,
    applying: false,
  };
  const emit = () => {
    for (const listener of listeners) {
      listener();
    }
  };
  const git = (/** @type {DiffTarget} */ target, /** @type {string[]} */ args) => host.exec("git", [...READ, ...args], { cwd: target.root, on: target.on ?? null });

  /** @param {string[]} lines @param {string[] | null} fullLines */
  function show(lines, fullLines) {
    const view = buildDiffView(lines, fullLines, { hunk: state.hunk });
    Object.assign(state, { rows: view.rows, lines: view.lines, pairs: view.pairs, truncated: view.truncated, hunk: view.hunk, adds: view.adds, dels: view.dels, problem: null });
    if (view.truncated) {
      state.hunks = null;
    }
  }

  const actions = {
    /** @param {DiffTarget} target */
    async open(target) {
      if (targetKey(target) !== state.key) {
        Object.assign(state, { target, key: targetKey(target), rows: null, lines: null, pairs: null, hunks: null, problem: null, hunk: 0 });
      }
      await actions.reload();
    },
    async reload() {
      const target = state.target;
      if (!target) {
        return;
      }
      if (target.untracked) {
        const { lines, problem } = untrackedDiff(await host.fs.read(`${target.root}/${target.path}`, { on: target.on ?? null }).catch(/** @returns {null} */ () => null));
        state.problem = problem;
        if (lines) {
          show(lines, null);
        }
        emit();
        return;
      }
      const result = await git(target, diffArgs(target));
      if (!diffOk(target, result.code)) {
        state.problem = result.stderr.trim() || "git diff failed";
        emit();
        return;
      }
      const full = fullContextLines(await git(target, diffArgs(target, FULL_CONTEXT)), target);
      const parsed = trackedDiff(target, result.stdout);
      state.hunks = parsed.hunks;
      if (parsed.lines) {
        show(parsed.lines, full);
      } else {
        Object.assign(state, { problem: parsed.problem, rows: null, hunks: null, adds: 0, dels: 0 });
      }
      emit();
    },
    /** @param {number} step */
    goHunk(step) {
      const moved = stepHunk({ hunk: state.hunk, count: state.hunks?.hunks.length ?? 0, items: (state.split ? state.pairs : state.lines) ?? [] }, step);
      if (moved) {
        state.hunk = moved.hunk;
        emit();
      }
      return moved;
    },
    /** @param {boolean} split */
    setSplit(split) {
      state.split = split;
      emit();
    },
    // Stages (unstages, for a staged diff) the current hunk, then reloads.
    async applyHunk() {
      const target = state.target;
      const hunk = state.hunks?.hunks[state.hunk];
      if (!target || !hunk || !state.hunks || state.applying || !hunkStageable(target)) {
        return false;
      }
      state.applying = true;
      emit();
      try {
        const result = await host.exec("sh", applyHunkArgs(state.hunks, hunk, target.scope === "staged"), { cwd: target.root, on: target.on ?? null });
        if (result.code !== 0) {
          throw new Error((result.stderr || result.stdout).trim());
        }
      } finally {
        state.applying = false;
      }
      await actions.reload();
      return true;
    },
  };

  return {
    state,
    actions,
    /** @param {typeof state} current */
    rows: (current) => ((current.split ? current.pairs : current.lines) ?? []),
    /** @param {() => void} listener */
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
