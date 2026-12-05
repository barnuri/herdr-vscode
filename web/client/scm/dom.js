// Mounts the Source Control view into the page: vnode trees from view-core.js become DOM elements,
// and clicks and typing call the vm's actions. Re-renders on every vm change.
import { scmView } from "./view-core.js";

/** @typedef {import("./view-core.js").VNode} VNode */

/** @param {VNode | string} node @returns {Node} */
export function toDom(node) {
  if (typeof node === "string") {
    return document.createTextNode(node);
  }
  const element = document.createElement(node.tag);
  for (const [key, value] of Object.entries(node.attrs ?? {})) {
    if (value === undefined || value === null) {
      continue;
    }
    if (key === "value") {
      /** @type {HTMLTextAreaElement} */ (element).value = String(value);
    } else {
      element.setAttribute(key, String(value));
    }
  }
  for (const child of node.children ?? []) {
    element.append(toDom(child));
  }
  return element;
}

/** @param {any} vm @param {string} id @param {unknown[]} args */
async function run(vm, id, args) {
  const action = vm.actions[id];
  if (typeof action !== "function") {
    console.warn(`scm: no vm action ${id}`);
    return;
  }
  await action(...args);
}

/**
 * @param {HTMLElement} root
 * @param {any} vm createVm(host) result: { state, actions, rows(state), subscribe(fn) }
 * @param {import("./view-core.js").Action[]} [toolbar]
 * @param {{ title?: boolean }} [options] passed to scmView
 */
export function mountScm(root, vm, toolbar = [], options = {}) {
  function render() {
    const focused = document.activeElement;
    const editing = focused instanceof HTMLTextAreaElement && root.contains(focused);
    const selection = editing ? [focused.selectionStart, focused.selectionEnd] : null;
    root.replaceChildren(toDom(scmView(vm.rows(vm.state), toolbar, options)));
    if (selection) {
      const box = /** @type {HTMLTextAreaElement | null} */ (root.querySelector("textarea.message"));
      box?.focus();
      box?.setSelectionRange(selection[0], selection[1]);
    }
  }

  root.addEventListener("click", (event) => {
    const target = /** @type {HTMLElement} */ (event.target).closest("[data-action]");
    if (!target || !root.contains(target)) {
      return;
    }
    event.stopPropagation();
    const args = JSON.parse(target.getAttribute("data-args") || "[]");
    void run(vm, String(target.getAttribute("data-action")), args);
  });
  root.addEventListener("input", (event) => {
    const target = /** @type {HTMLElement} */ (event.target);
    const id = target.getAttribute("data-input");
    if (id) {
      void run(vm, id, [/** @type {HTMLTextAreaElement} */ (target).value]);
    }
  });
  root.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && /** @type {HTMLElement} */ (event.target).matches("textarea.message")) {
      event.preventDefault();
      const primary = vm.rows(vm.state).primary;
      if (primary) {
        void run(vm, primary.action, primary.args ?? []);
      }
    }
  });

  const unsubscribe = vm.subscribe(render);
  render();
  return unsubscribe;
}
