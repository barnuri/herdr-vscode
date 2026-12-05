// Source Control view for the web, as plain vnode trees: { tag, attrs, children }. No DOM here, so
// node tests can check the output. dom.js turns a tree into elements. All logic stays in the vm:
// this file only maps `vm.rows(state)` to elements and names the vm action each control calls.
//
// Expected rows shape (roadmap section 4.2):
//   { repo, branch, ahead, behind, busy, error, message, primary: { action, label } | null,
//     groups: [{ id, label, count, actions: Action[], files: [{ path, name, dir, letter, color, actions: Action[] }] }],
//     diff: { path, staged, layout: "split" | "inline", rows } | null }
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
  return h("button", { class: className, title: action.title, "data-action": action.id, "data-args": JSON.stringify(action.args ?? []) }, [action.icon ?? action.title]);
}

/** @param {any} file */
function fileRow(file) {
  const open = file.actions?.find((/** @type {Action} */ action) => action.id === "openDiff");
  return h("div", { class: "file", "data-action": open?.id, "data-args": open ? JSON.stringify(open.args ?? []) : undefined, title: file.path }, [
    h("span", { class: "name" }, [file.name ?? file.path]),
    file.dir ? h("span", { class: "dir" }, [file.dir]) : null,
    h("span", { class: "inline-actions" }, (file.actions ?? []).filter((/** @type {Action} */ action) => action.id !== "openDiff").map((/** @type {Action} */ action) => actionButton(action))),
    h("span", { class: `letter ${file.color ?? ""}`.trim() }, [file.letter ?? ""]),
  ]);
}

/** @param {any} group */
function groupView(group) {
  return h("section", { class: "group", "data-group": group.id }, [
    h("header", {}, [
      h("span", { class: "label" }, [group.label]),
      h("span", { class: "inline-actions" }, (group.actions ?? []).map((/** @type {Action} */ action) => actionButton(action))),
      h("span", { class: "count" }, [String(group.count ?? group.files.length)]),
    ]),
    ...group.files.map(fileRow),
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
/** @param {any[]} pairs @param {Action[]} [hunkActions] @param {string} [path] */
export function splitDiff(pairs, hunkActions = [], path = "") {
  let hunk = -1;
  return h("table", { class: "diff split" }, pairs.map((pair) => {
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
  }));
}

/** @param {any} diff */
export function diffView(diff) {
  const layout = diff.layout === "split" ? "split" : "inline";
  const other = layout === "split" ? "inline" : "split";
  return h("div", { class: "diff-view" }, [
    h("header", {}, [
      h("span", { class: "label" }, [`${diff.path}${diff.staged ? " (Index)" : " (Working Tree)"}`]),
      actionButton({ id: "setDiffLayout", title: other === "split" ? "Toggle Inline View" : "Toggle Side by Side View", icon: other === "split" ? "Side by Side" : "Inline", args: [other] }),
      actionButton({ id: "closeDiff", title: "Close", icon: "×" }),
    ]),
    diff.binary ? h("div", { class: "empty" }, ["Binary file not shown."]) : layout === "split" ? splitDiff(diff.pairs ?? [], diff.hunkActions ?? [], diff.path) : inlineDiff(diff.rows ?? [], diff.hunkActions ?? [], diff.path),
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
    h("header", {}, [h("span", { class: "label" }, ["Branches"]), h("span", { class: "count" }, [String(branches.length)])]),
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

/** @param {any} rows @param {Action[]} [toolbar] @param {{ title?: boolean }} [options] `title: false` when the shell draws the title and its actions */
export function scmView(rows, toolbar = [], { title = true } = {}) {
  const primary = rows.primary;
  return h("div", { class: `scm${rows.busy ? " busy" : ""}` }, [
    h("div", { class: "scm-side" }, [
      title
        ? h("header", { class: "title" }, [
          h("span", {}, ["SOURCE CONTROL"]),
          h("span", { class: "inline-actions" }, toolbar.map((action) => actionButton(action))),
        ])
        : null,
      h("div", { class: "repo" }, [`${rows.repo ?? ""} · ${rows.branch ?? "(no branch)"}${rows.ahead ? ` ↑${rows.ahead}` : ""}${rows.behind ? ` ↓${rows.behind}` : ""}`]),
      h("textarea", { class: "message", placeholder: `Message (⌘Enter to commit on "${rows.branch ?? ""}")`, "data-input": "setMessage", value: rows.message ?? "" }),
      primary ? actionButton({ id: primary.action, title: primary.label, icon: primary.label, args: primary.args }, "primary") : null,
      rows.tools?.length ? h("div", { class: "tools" }, rows.tools.map((/** @type {Action} */ action) => actionButton(action))) : null,
      rows.confirm ? confirmView(rows.confirm) : null,
      rows.error ? h("div", { class: "error" }, [rows.error]) : null,
      rows.branches ? branchesView(rows.branches, rows.branchName ?? "") : null,
      ...rows.groups.filter((/** @type {any} */ group) => group.files.length).map(groupView),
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
