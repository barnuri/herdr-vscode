// Source Control view for the web, as plain vnode trees: { tag, attrs, children }. No DOM here, so
// node tests can check the output. dom.js turns a tree into elements. All logic stays in the vm:
// this file only maps `vm.rows(state)` to elements and names the vm action each control calls.
//
import { clampTreeIndent, treeRows } from "./tree.js";

// Expected rows shape (roadmap section 4.2):
//   { repo, branch, ahead, behind, busy, error, message, primary: { action, label } | null,
//     groups: [{ id, label, count, actions: Action[], files: [{ path, name, dir, letter, color, actions: Action[] }] }],
//     diff: { path, staged, layout: "split" | "inline", rows } | null }
//   rows.view ("flat" | "tree"), rows.splitRatio and rows.primary.disabled / .tip are optional (the vm sets them).
//   Action = { id, title, icon?, args? }   (id names a function in vm.actions)

/**
 * @typedef {{ tag: string, attrs?: Record<string, unknown>, children?: (VNode | string)[] }} VNode
 * @typedef {{ id: string, title: string, icon?: string, args?: unknown[] }} Action
 */

/** @param {string} tag @param {Record<string, unknown>} [attrs] @param {(VNode | string | null | false | undefined)[]} [children] @returns {VNode} */
export function h(tag, attrs = {}, children = []) {
  return { tag, attrs, children: /** @type {(VNode | string)[]} */ (children.filter((child) => child !== null && child !== false && child !== undefined)) };
}

/** @param {Action} action @param {string} [className] */
export function actionButton(action, className = "action") {
  const icon = action.icon ?? action.title;
  return h("button", { class: className, title: action.title, "aria-label": action.title, "data-action": action.id, "data-args": JSON.stringify(action.args ?? []) }, [h("span", { class: "action-content", "data-icon": icon }, [icon])]);
}

const CHANGE_WORDS = Object.freeze({ M: "modified", A: "added", D: "deleted", R: "renamed", U: "untracked", C: "conflict", "?": "untracked" });

// The row's accessible name: the path, then the change in words. The letter and its colour are not
// enough on their own, and a screen reader reads the glyph as nothing.
/** @param {any} file */
function fileRowLabel(file) {
  const state = file.color || CHANGE_WORDS[/** @type {keyof typeof CHANGE_WORDS} */ (file.letter)] || "changed";
  return `${file.path}, ${state}`;
}

// `depth` is set in the tree view: the row indents by depth times explorer.indent and drops the folder text.
/** @param {any} file @param {number | null} [depth] */
function fileRow(file, depth = null) {
  const open = file.actions?.find((/** @type {Action} */ action) => action.id === "openDiff");
  const tree = depth !== null;
  return h("div", { class: tree ? "file tree-file" : "file", style: tree ? `--depth:${depth}` : undefined, "data-action": open?.id, "data-args": open ? JSON.stringify(open.args ?? []) : undefined, title: file.path }, [
    tree ? h("span", { class: "tree-guides", "aria-hidden": "true" }) : null,
    h("span", { class: "twistie-slot", "aria-hidden": "true" }),
    h("span", { class: "file-asset", "data-file-icon": file.path, "aria-hidden": "true" }),
    // The keyboard target: a sibling of the row's action buttons, never their parent. Its click bubbles to the row's data-action.
    h(open ? "button" : "span", { class: "file-open", type: open ? "button" : undefined, "aria-label": open ? fileRowLabel(file) : undefined }, [
      h("span", { class: "name" }, [file.name ?? file.path]),
      file.dir && !tree ? h("span", { class: "dir" }, [file.dir]) : null,
    ]),
    h("span", { class: "inline-actions" }, (file.actions ?? []).filter((/** @type {Action} */ action) => action.id !== "openDiff").map((/** @type {Action} */ action) => actionButton(action))),
    h("span", { class: `letter ${file.color ?? ""}`.trim() }, [file.letter ?? ""]),
  ]);
}

/** @param {{ label: string, path: string, depth: number }} dir */
function dirRow(dir) {
  return h("div", { class: "tree-dir", style: `--depth:${dir.depth}`, title: dir.path }, [
    h("span", { class: "tree-guides", "aria-hidden": "true" }),
    h("span", { class: "twistie-slot", "data-icon": "chevron-down", "aria-hidden": "true" }),
    h("span", { class: "file-asset", "data-file-icon": dir.path, "data-dir-icon": "true", "aria-hidden": "true" }),
    h("span", { class: "name" }, [dir.label]),
  ]);
}

// The tree view lists changes by folder. Stashes have no folders, so they stay a list.
/** @param {any} group @param {"flat" | "tree"} view */
function groupView(group, view = "flat") {
  const tree = view === "tree" && group.id !== "stashes";
  return h("section", { class: "group", "data-group": group.id }, [
    h("header", {}, [
      h("span", { class: "twistie-slot", "data-icon": "chevron-down", "aria-hidden": "true" }),
      h("span", { class: "label" }, [group.label]),
      h("span", { class: "inline-actions" }, (group.actions ?? []).map((/** @type {Action} */ action) => actionButton(action))),
      h("span", { class: "count" }, [String(group.count ?? group.files.length)]),
    ]),
    ...(tree
      ? treeRows(group.files).map((row) => (row.kind === "dir" ? dirRow(row) : fileRow(row.file, row.depth)))
      : group.files.map((/** @type {any} */ file) => fileRow(file))),
  ]);
}

/** @param {any} row @param {"old" | "next"} side */
function lineNumber(row, side) {
  return h("td", { class: "ln" }, [row && row[side] !== undefined ? String(row[side]) : ""]);
}

// A hunk header row with its actions (stage, unstage, discard). Each action gets the file path and the hunk index.
/** @param {{ text: string }} row @param {Action[]} hunkActions @param {string} path @param {number} index @param {number} colspan */
function hunkRow(row, hunkActions, path, index, colspan) {
  return h("tr", { class: "hunk" }, [h("td", { colspan }, [
    row.text,
    hunkActions.length ? h("span", { class: "inline-actions" }, hunkActions.map((action) => actionButton({ ...action, args: [path, index] }))) : null,
  ])]);
}

/** @param {any} row */
const kindClass = (row) => ({ "+": "add", "-": "del", " ": "ctx" })[/** @type {"+" | "-" | " "} */ (row?.kind)] ?? "";

// Inline: one table, old and new line numbers, rows from git-core diffRows.
/** @param {any[]} rows @param {Action[]} [hunkActions] @param {string} [path] */
export function inlineDiff(rows, hunkActions = [], path = "") {
  let hunk = -1;
  return h("table", { class: "diff inline" }, rows.map((row) => {
    if (row.kind === "@") {
      hunk += 1;
      return hunkRow(row, hunkActions, path, hunk, 3);
    }
    if (row.kind === "") {
      return h("tr", { class: "hunk" }, [h("td", { colspan: 3 }, [row.text])]);
    }
    return h("tr", { class: kindClass(row) }, [lineNumber(row, "old"), lineNumber(row, "next"), h("td", { class: "code" }, [row.text])]);
  }));
}

// Side by side: rows from git-core splitRows ({ kind: "pair", left, right } or hunk headers).
// With `ratio` the table has fixed columns (line number, code, line number, code) and the divider sets
// the left side's share of the width: the colgroup reads `--split` from the wrapper (see diffView).
/** @param {any[]} pairs @param {Action[]} [hunkActions] @param {string} [path] @param {number} [ratio] */
export function splitDiff(pairs, hunkActions = [], path = "", ratio = undefined) {
  let hunk = -1;
  const columns = ratio === undefined ? [] : [h("colgroup", {}, [
    h("col", { class: "col-ln" }), h("col", { class: "col-code-left" }), h("col", { class: "col-ln" }), h("col", { class: "col-code-right" }),
  ])];
  return h("table", { class: ratio === undefined ? "diff split" : "diff split fixed" }, [...columns, ...pairs.map((pair) => {
    if (pair.kind !== "pair") {
      if ((pair.text ?? "").startsWith("@@")) {
        hunk += 1;
        return hunkRow(pair, hunkActions, path, hunk, 4);
      }
      return h("tr", { class: "hunk" }, [h("td", { colspan: 4 }, [pair.text])]);
    }
    const left = pair.left;
    const right = pair.right;
    const leftClass = left === right ? "ctx" : left ? "del" : "empty";
    const rightClass = left === right ? "ctx" : right ? "add" : "empty";
    return h("tr", {}, [
      lineNumber(left, "old"), h("td", { class: `code ${leftClass}` }, [left?.text ?? ""]),
      lineNumber(right, "next"), h("td", { class: `code ${rightClass}` }, [right?.text ?? ""]),
    ]);
  })]);
}

export const SPLIT_RATIO_MIN = 0.15;
export const SPLIT_RATIO_MAX = 0.85;
export const SPLIT_RATIO_DEFAULT = 0.5;

/** @param {unknown} value */
const splitRatioOf = (value) => {
  const ratio = Number(value);
  return Number.isFinite(ratio) ? Math.min(SPLIT_RATIO_MAX, Math.max(SPLIT_RATIO_MIN, ratio)) : SPLIT_RATIO_DEFAULT;
};

// The side by side diff: the table and a draggable divider. dom.js moves the divider (data-split-divider).
/** @param {any} diff */
function splitView(diff) {
  const ratio = splitRatioOf(diff.splitRatio);
  const percent = `${(ratio * 100).toFixed(2)}%`;
  return h("div", { class: "split-wrap", style: `--split:${ratio}` }, [
    splitDiff(diff.pairs ?? [], diff.hunkActions ?? [], diff.path, ratio),
    h("div", {
      class: "split-divider", role: "separator", tabindex: "0", title: "Drag to resize the two sides",
      "aria-orientation": "vertical", "aria-valuemin": String(SPLIT_RATIO_MIN * 100), "aria-valuemax": String(SPLIT_RATIO_MAX * 100), "aria-valuenow": percent.replace("%", ""),
      "data-split-divider": "1",
    }),
  ]);
}

// The ¶ button of the diff header: hides leading and trailing whitespace changes (diffEditor.ignoreTrimWhitespace).
/** @param {boolean} on */
function ignoreWhitespaceButton(on) {
  const title = on ? "Show Leading/Trailing Whitespace Differences" : "Hide Leading/Trailing Whitespace Differences";
  return h("button", { class: `action ws-toggle${on ? " on" : ""}`, title, "aria-label": title, "aria-pressed": String(on), "data-action": "toggleIgnoreTrimWhitespace", "data-args": "[]" }, ["¶"]);
}

/** @param {any} diff */
export function diffView(diff) {
  const layout = diff.layout === "split" ? "split" : "inline";
  const other = layout === "split" ? "inline" : "split";
  return h("div", { class: "diff-view" }, [
    h("header", {}, [
      h("span", { class: "label" }, [`${diff.path}${diff.staged ? " (Index)" : " (Working Tree)"}`]),
      typeof diff.ignoreTrimWhitespace === "boolean" ? ignoreWhitespaceButton(diff.ignoreTrimWhitespace) : null,
      actionButton({ id: "setDiffLayout", title: other === "split" ? "Toggle Inline View" : "Toggle Side by Side View", icon: other === "split" ? "Side by Side" : "Inline", args: [other] }),
      actionButton({ id: "closeDiff", title: "Close", icon: "×" }),
    ]),
    diff.binary ? h("div", { class: "empty" }, ["Binary file not shown."]) : layout === "split" ? splitView(diff) : inlineDiff(diff.rows ?? [], diff.hunkActions ?? [], diff.path),
  ]);
}

// The question that guards a discard or a commit with nothing staged.
/** @param {{ text: string, ok: { action: string, label: string }, cancel: { action: string, label: string } }} confirm */
export function confirmView(confirm) {
  return h("div", { class: "confirm" }, [
    h("div", { class: "error" }, [confirm.text]),
    actionButton({ id: confirm.ok.action, title: confirm.ok.label, icon: confirm.ok.label }, "primary"),
    actionButton({ id: confirm.cancel.action, title: confirm.cancel.label, icon: confirm.cancel.label }),
  ]);
}

// The branch list: switch to a branch, or type a name and create one from HEAD.
/** @param {any} branches @param {string} name */
function branchesView(branches, name) {
  return h("section", { class: "group", "data-group": "branches" }, [
    h("header", {}, [
      h("span", { class: "twistie-slot", "data-icon": "chevron-down", "aria-hidden": "true" }),
      h("span", { class: "label" }, ["Branches"]),
      h("span", { class: "count" }, [String(branches.length)]),
    ]),
    h("div", { class: "branch-create" }, [
      h("input", { class: "branch-name", placeholder: "New branch name", "data-input": "setBranchName", value: name }),
      actionButton({ id: "createBranch", title: "Create and switch to the new branch", icon: "Create" }),
    ]),
    ...branches.map((/** @type {any} */ branch) => h("div", { class: "file", title: branch.sub ?? branch.name }, [
      h("span", { class: "name" }, [`${branch.current ? "● " : ""}${branch.name}`]),
      h("span", { class: "inline-actions" }, (branch.actions ?? []).map((/** @type {Action} */ action) => actionButton(action))),
    ])),
  ]);
}

// The header controls: a button that switches the list and tree view, and the entries of the "More Actions" menu.
// Both are empty until the vm reports a view.
/** @param {any} rows @returns {{ toggle: Action | null, menu: (Action & { label: string, checked?: boolean })[] }} */
export function headerActions(rows) {
  if (rows.view !== "flat" && rows.view !== "tree") {
    return { toggle: null, menu: [] };
  }
  const tree = rows.view === "tree";
  return {
    toggle: tree ? { id: "setView", title: "View as List", icon: "list", args: ["flat"] } : { id: "setView", title: "View as Tree", icon: "list-tree", args: ["tree"] },
    menu: [
      { id: "fetch", title: "Fetch", label: "Fetch" },
      { id: "pushForce", title: "Push (Force)", label: "Push (Force)…" },
      { id: "setView", title: "View as List", label: "View as List", args: ["flat"], checked: !tree },
      { id: "setView", title: "View as Tree", label: "View as Tree", args: ["tree"], checked: tree },
    ],
  };
}

// The primary button. A disabled one (Smart Commit off, nothing staged) shows its tip as a tooltip and as a line below.
/** @param {{ action: string, label: string, args?: unknown[], disabled?: boolean, tip?: string }} primary */
function primaryView(primary) {
  const disabled = Boolean(primary.disabled);
  return [
    h("button", {
      class: "primary", title: disabled && primary.tip ? primary.tip : primary.label, "data-action": primary.action, "data-args": JSON.stringify(primary.args ?? []),
      disabled: disabled ? "" : undefined, "aria-disabled": disabled ? "true" : undefined,
    }, [
      h("span", { class: "primary-icon", "data-icon": "check", "aria-hidden": "true" }),
      h("span", { class: "primary-label" }, [primary.label.replace(/^✓\s*/u, "")]),
    ]),
    disabled && primary.tip ? h("div", { class: "primary-tip" }, [primary.tip]) : null,
  ];
}

/** @param {any} rows @param {Action[]} [toolbar] @param {{ title?: boolean, indent?: number }} [options] `title: false` when the shell draws the title and its actions. `indent`: px per tree level (explorer.indent) */
export function scmView(rows, toolbar = [], { title = true, indent = 16 } = {}) {
  const primary = rows.primary;
  const view = rows.view === "tree" ? "tree" : "flat";
  const { toggle, menu } = headerActions(rows);
  const own = title ? [...toolbar, ...(toggle ? [toggle, ...menu.filter((entry) => entry.id !== "setView")] : [])] : [];
  return h("div", { class: `scm${rows.busy ? " busy" : ""}`, style: `--indent:${clampTreeIndent(indent)}px` }, [
    h("div", { class: "scm-side" }, [
      title
        ? h("header", { class: "title" }, [
          h("span", {}, ["SOURCE CONTROL"]),
          h("span", { class: "inline-actions" }, own.map((action) => actionButton(action))),
        ])
        : null,
      h("div", { class: "repo" }, [
        h("span", { class: "repo-asset", "data-icon": "branch", "aria-hidden": "true" }),
        h("span", { class: "repo-name" }, [rows.repo ?? ""]),
        " · ",
        h("span", { class: "branch-name-text" }, [rows.branch ?? "(no branch)"]),
        rows.ahead ? ` ↑${rows.ahead}` : "",
        rows.behind ? ` ↓${rows.behind}` : "",
      ]),
      h("textarea", { class: "message", placeholder: `Message (⌘Enter to commit on "${rows.branch ?? ""}")`, "data-input": "setMessage", value: rows.message ?? "" }),
      ...(primary ? primaryView(primary) : []),
      rows.tools?.length ? h("div", { class: "tools" }, rows.tools.map((/** @type {Action} */ action) => actionButton(action))) : null,
      rows.confirm ? confirmView(rows.confirm) : null,
      rows.error ? h("div", { class: "error" }, [rows.error]) : null,
      rows.branches ? branchesView(rows.branches, rows.branchName ?? "") : null,
      ...rows.groups.filter((/** @type {any} */ group) => group.files.length).map((/** @type {any} */ group) => groupView(group, view)),
    ]),
    rows.diff ? diffView(rows.diff) : h("div", { class: "diff-view empty" }, ["Select a file to see its changes."]),
  ]);
}

// Every action id a tree calls: a renderer test checks each one exists in vm.actions.
/** @param {VNode | string} node @param {Set<string>} [ids] */
export function actionIds(node, ids = new Set()) {
  if (typeof node === "string") {
    return ids;
  }
  for (const key of ["data-action", "data-input"]) {
    const id = node.attrs?.[key];
    if (typeof id === "string") {
      ids.add(id);
    }
  }
  for (const child of node.children ?? []) {
    actionIds(child, ids);
  }
  return ids;
}
