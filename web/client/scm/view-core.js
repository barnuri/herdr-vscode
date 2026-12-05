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

/** @param {any} row */
const kindClass = (row) => ({ "+": "add", "-": "del", " ": "ctx" })[/** @type {"+" | "-" | " "} */ (row?.kind)] ?? "";

// Inline: one table, old and new line numbers, rows from git-core diffRows.
/** @param {any[]} rows */
export function inlineDiff(rows) {
  return h("table", { class: "diff inline" }, rows.map((row) => {
    if (row.kind === "@" || row.kind === "") {
      return h("tr", { class: "hunk" }, [h("td", { colspan: 3 }, [row.text])]);
    }
    return h("tr", { class: kindClass(row) }, [lineNumber(row, "old"), lineNumber(row, "next"), h("td", { class: "code" }, [row.text])]);
  }));
}

// Side by side: rows from git-core splitRows ({ kind: "pair", left, right } or hunk headers).
/** @param {any[]} pairs */
export function splitDiff(pairs) {
  return h("table", { class: "diff split" }, pairs.map((pair) => {
    if (pair.kind !== "pair") {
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
    diff.binary ? h("div", { class: "empty" }, ["Binary file not shown."]) : layout === "split" ? splitDiff(diff.pairs ?? []) : inlineDiff(diff.rows ?? []),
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
      rows.confirm ? h("div", { class: "confirm" }, [
        h("div", { class: "error" }, [rows.confirm.text]),
        actionButton({ id: rows.confirm.ok.action, title: rows.confirm.ok.label, icon: rows.confirm.ok.label }, "primary"),
        actionButton({ id: rows.confirm.cancel.action, title: rows.confirm.cancel.label, icon: rows.confirm.cancel.label }),
      ]) : null,
      rows.error ? h("div", { class: "error" }, [rows.error]) : null,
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
