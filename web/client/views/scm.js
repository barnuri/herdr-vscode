import { createVm } from "/shared/vm-scm-web.js";
import { mountScm, toDom } from "../scm/dom.js";
import { actionButton, confirmView, diffView, h, headerActions } from "../scm/view-core.js";
import { attachSplitDivider } from "../scm/dom.js";

export const OPEN_DIFF_EVENT = "scm-open-diff";
// A diff tab changed the index or working tree: the sidebar list reloads.
export const SCM_CHANGED_EVENT = "scm-changed";

// The shell draws the sidebar title "SOURCE CONTROL"; these actions sit in that title bar.
const TITLE_ACTIONS = [
  { id: "refresh", title: "Refresh", icon: "refresh" },
  { id: "pull", title: "Pull", icon: "key-down" },
  { id: "push", title: "Push", icon: "key-up" },
];

// px per tree level: the explorer.indent setting (0 to 40, 16 by default).
const indentOf = (host) => host.settings?.get?.("explorer", "indent", 16);

// The title bar after the three fixed actions: the list and tree toggle, and the "More Actions" menu
// (Fetch, Push (Force), View as List, View as Tree). The menu shows while `open`.
function headerView(rows, open) {
  const { toggle, menu } = headerActions(rows);
  if (!toggle) { return []; }
  return [
    actionButton(toggle),
    h("button", { class: "action more", title: "More Actions…", "aria-label": "More Actions", "aria-haspopup": "menu", "aria-expanded": String(open), "data-menu": "toggle" }, [h("span", { class: "action-content", "data-icon": "more", "aria-hidden": "true" })]),
    open ? h("div", { class: "scm-menu", role: "menu" }, menu.map((entry) => h("button", {
      class: `menu-item${entry.checked ? " checked" : ""}`, role: entry.checked === undefined ? "menuitem" : "menuitemradio", "aria-checked": entry.checked === undefined ? undefined : String(entry.checked),
      title: entry.title, "data-action": entry.id, "data-args": JSON.stringify(entry.args ?? []),
    }, [(entry.checked ? "✓ " : "") + entry.label]))) : null,
  ];
}

export default {
  async mount(root, { host, repo }) {
    const vm = createVm(host, { repo });
    // A change opens its diff in the editor: the shell listens for this event and opens a diff tab.
    vm.actions.openDiff = (path, staged) => {
      root.dispatchEvent(new CustomEvent(OPEN_DIFF_EVENT, { bubbles: true, detail: { repo, path, staged: Boolean(staged) } }));
    };
    const titleBar = /** @type {HTMLElement} */ (root.ownerDocument.getElementById("sidebar-title"));
    const actions = /** @type {HTMLElement} */ (toDom(h("span", { class: "scm-title-actions" }, [])));
    let menuOpen = false;
    const drawTitle = () => {
      actions.replaceChildren(...[...TITLE_ACTIONS.map((action) => actionButton(action)), ...headerView(vm.rows(vm.state), menuOpen)].filter(Boolean).map((node) => toDom(node)));
    };
    const onClick = (event) => {
      const target = /** @type {HTMLElement} */ (event.target).closest("[data-action], [data-menu]");
      if (!target || !actions.contains(target)) { return; }
      if (target.hasAttribute("data-menu")) { menuOpen = !menuOpen; drawTitle(); return; }
      menuOpen = false;
      drawTitle();
      const args = JSON.parse(target.getAttribute("data-args") || "[]");
      void vm.actions[String(target.getAttribute("data-action"))]?.(...args);
    };
    const onOutside = (event) => {
      if (menuOpen && !actions.contains(event.target)) { menuOpen = false; drawTitle(); }
    };
    const onEscape = (event) => {
      if (menuOpen && event.key === "Escape") { menuOpen = false; drawTitle(); }
    };
    root.ownerDocument.addEventListener("pointerdown", onOutside);
    root.ownerDocument.addEventListener("keydown", onEscape);
    const stopTitle = vm.subscribe(drawTitle);
    drawTitle();
    const titleStyle = titleBar.getAttribute("style");
    titleBar.style.display = "flex";
    titleBar.style.justifyContent = "space-between";
    titleBar.style.alignItems = "center";
    titleBar.style.whiteSpace = "nowrap";
    titleBar.append(actions);
    actions.style.display = "inline-flex";
    actions.style.gap = "2px";
    actions.addEventListener("click", onClick);
    const unmount = mountScm(root, vm, [], { title: false, indent: () => indentOf(host) });
    const onChanged = () => void vm.refresh();
    root.ownerDocument.addEventListener(SCM_CHANGED_EVENT, onChanged);
    await vm.refresh();
    return () => {
      unmount();
      stopTitle();
      root.ownerDocument.removeEventListener("pointerdown", onOutside);
      root.ownerDocument.removeEventListener("keydown", onEscape);
      root.ownerDocument.removeEventListener(SCM_CHANGED_EVENT, onChanged);
      actions.removeEventListener("click", onClick);
      actions.remove();
      if (titleStyle === null) { titleBar.removeAttribute("style"); } else { titleBar.setAttribute("style", titleStyle); }
    };
  },
};

// Editor content of a diff tab: one change of one repo.
export async function mountDiffTab(root, { host, repo, path, staged, onClose }) {
  const vm = createVm(host, { repo });
  const render = () => {
    const { diff, error, confirm } = vm.rows(vm.state);
    root.replaceChildren(toDom(h("div", { class: "diff-tab" }, [
      confirm ? confirmView(confirm) : null,
      diff ? diffView(diff) : h("div", { class: "diff-view empty" }, [error ?? "No changes."]),
    ])));
  };
  const onClick = (event) => {
    const target = /** @type {HTMLElement} */ (event.target).closest("[data-action]");
    if (!target || !root.contains(target)) { return; }
    const id = String(target.getAttribute("data-action"));
    if (id === "closeDiff") { onClose?.(); return; }
    const args = JSON.parse(target.getAttribute("data-args") || "[]");
    if (id === "setDiffLayout") { vm.actions.setDiffLayout(args[0]); return; }
    if (id === "toggleIgnoreTrimWhitespace") { void vm.actions.toggleIgnoreTrimWhitespace(); return; }
    // Hunk actions and the discard question: run them, then tell the sidebar list to reload.
    void Promise.resolve(vm.actions[id]?.(...args)).then(() => root.ownerDocument.dispatchEvent(new CustomEvent(SCM_CHANGED_EVENT)));
  };
  root.addEventListener("click", onClick);
  const detachSplit = attachSplitDivider(root, (ratio) => vm.actions.setSplitRatio(ratio));
  const unsubscribe = vm.subscribe(render);
  await vm.refresh();
  await vm.actions.openDiff(path, staged);
  return () => {
    unsubscribe();
    detachSplit();
    root.removeEventListener("click", onClick);
  };
}
