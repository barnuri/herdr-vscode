// Mounts the Source Control view into the page: vnode trees from view-core.js become DOM elements,
// and clicks and typing call the vm's actions. Re-renders on every vm change.
import { ratioFromPointer } from "/shared/scm-core.js";
import { fileIcon, icon } from "../icons.js";
import { SPLIT_RATIO_MAX, SPLIT_RATIO_MIN, scmView } from "./view-core.js";

const ACTION_ICONS = Object.freeze({
  "−": "minus",
  "+": "plus",
  "↶": "discard",
  "✓": "check",
  "×": "close",
  "⟳": "refresh",
  "↓": "key-down",
  "↑": "key-up",
  Amend: "pencil",
  Sync: "sync",
});

/** @param {HTMLElement} root */
function decorateAssets(root) {
  for (const holder of root.querySelectorAll("[data-icon]")) {
    const name = holder.getAttribute("data-icon") ?? "";
    const resolved = ACTION_ICONS[/** @type {keyof typeof ACTION_ICONS} */ (name)] ?? (name.match(/^[a-z-]+$/u) ? name : "");
    holder.replaceChildren(resolved ? icon(resolved, { size: 14 }) : document.createTextNode(name));
  }
  for (const holder of root.querySelectorAll("[data-file-icon]")) {
    const path = holder.getAttribute("data-file-icon") ?? "";
    holder.replaceChildren(fileIcon(path, { dir: holder.hasAttribute("data-dir-icon") }));
  }
}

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
  decorateAssets(element);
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

const KEY_STEP = 0.05;

/** @param {Event} event */
const dividerOf = (event) => /** @type {HTMLElement | null} */ (event.target instanceof Element ? event.target.closest("[data-split-divider]") : null);
const wrapOf = (/** @type {HTMLElement} */ divider) => /** @type {HTMLElement} */ (divider.closest(".split-wrap"));
const current = (/** @type {HTMLElement} */ wrap) => Number(wrap.style.getPropertyValue("--split")) || 0.5;
/** @param {HTMLElement} wrap @param {number} ratio */
const show = (wrap, ratio) => {
  wrap.style.setProperty("--split", String(ratio));
  wrap.querySelector("[data-split-divider]")?.setAttribute("aria-valuenow", String(Math.round(ratio * 100)));
};

// Makes the side by side divider (data-split-divider) draggable inside `root`. The sides follow the pointer
// while it moves (the wrapper's --split), and `setRatio(ratio)` runs once, when the pointer is released.
// Arrow keys move a focused divider by 5 percent. Returns the function that removes the listeners.
/** @param {HTMLElement} root @param {(ratio: number) => unknown} setRatio */
export function attachSplitDivider(root, setRatio) {
  /** @type {{ wrap: HTMLElement, ratio: number } | null} */
  let drag = null;

  const onDown = (/** @type {PointerEvent} */ event) => {
    const divider = dividerOf(event);
    if (!divider || event.button !== 0) {
      return;
    }
    event.preventDefault();
    try {
      divider.setPointerCapture(event.pointerId);
    } catch {
      // A pointer the browser no longer tracks cannot be captured. The drag still follows the root's pointermove.
    }
    drag = { wrap: wrapOf(divider), ratio: current(wrapOf(divider)) };
    divider.classList.add("dragging");
  };
  const onMove = (/** @type {PointerEvent} */ event) => {
    if (!drag) {
      return;
    }
    const box = drag.wrap.getBoundingClientRect();
    const ratio = ratioFromPointer(event.clientX - box.left, box.width, SPLIT_RATIO_MIN, SPLIT_RATIO_MAX);
    if (ratio !== null) {
      drag.ratio = ratio;
      show(drag.wrap, ratio);
    }
  };
  const onUp = () => {
    if (!drag) {
      return;
    }
    const { ratio } = drag;
    drag = null;
    void setRatio(ratio);
  };
  const onKey = (/** @type {KeyboardEvent} */ event) => {
    const divider = dividerOf(event);
    if (!divider || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) {
      return;
    }
    event.preventDefault();
    const next = Math.min(SPLIT_RATIO_MAX, Math.max(SPLIT_RATIO_MIN, current(wrapOf(divider)) + (event.key === "ArrowRight" ? KEY_STEP : -KEY_STEP)));
    void setRatio(next);
  };
  root.addEventListener("pointerdown", /** @type {EventListener} */ (onDown));
  root.addEventListener("pointermove", /** @type {EventListener} */ (onMove));
  root.addEventListener("pointerup", onUp);
  root.addEventListener("pointercancel", onUp);
  root.addEventListener("keydown", /** @type {EventListener} */ (onKey));
  return () => {
    root.removeEventListener("pointerdown", /** @type {EventListener} */ (onDown));
    root.removeEventListener("pointermove", /** @type {EventListener} */ (onMove));
    root.removeEventListener("pointerup", onUp);
    root.removeEventListener("pointercancel", onUp);
    root.removeEventListener("keydown", /** @type {EventListener} */ (onKey));
  };
}

/**
 * @param {HTMLElement} root
 * @param {any} vm createVm(host) result: { state, actions, rows(state), subscribe(fn) }
 * @param {import("./view-core.js").Action[]} [toolbar]
 * @param {{ title?: boolean, indent?: number | (() => number) }} [options] passed to scmView. `indent` may be a function, read on every render
 */
export function mountScm(root, vm, toolbar = [], options = {}) {
  function render() {
    const focused = document.activeElement;
    const editing = focused instanceof HTMLTextAreaElement && root.contains(focused);
    const selection = editing ? [focused.selectionStart, focused.selectionEnd] : null;
    const indent = typeof options.indent === "function" ? options.indent() : options.indent;
    root.replaceChildren(toDom(scmView(vm.rows(vm.state), toolbar, { ...options, indent })));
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
    const target = /** @type {HTMLElement} */ (event.target);
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && target.matches("textarea.message")) {
      event.preventDefault();
      const primary = vm.rows(vm.state).primary;
      if (primary && !primary.disabled) {
        void run(vm, primary.action, primary.args ?? []);
      }
      return;
    }
    // A row carries role="button" and tabindex="0"; its inner action buttons are real buttons and
    // activate themselves, so only the row is handled here.
    const activating = event.key === "Enter" || event.key === " ";
    if (!activating) {
      return;
    }
    const row = target.closest?.("[data-action]");
    const fromRow = row && root.contains(row) && row.tagName !== "BUTTON";
    if (!fromRow) {
      return;
    }
    event.preventDefault();
    void run(vm, String(row.getAttribute("data-action")), JSON.parse(row.getAttribute("data-args") || "[]"));
  });

  const detachSplit = attachSplitDivider(root, (ratio) => run(vm, "setSplitRatio", [ratio]));
  const unsubscribe = vm.subscribe(render);
  render();
  return () => {
    unsubscribe();
    detachSplit();
  };
}
