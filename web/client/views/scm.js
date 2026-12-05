import { createVm } from "/shared/vm-scm-web.js";
import { mountScm, toDom } from "../scm/dom.js";
import { actionButton, confirmView, diffView, h } from "../scm/view-core.js";

export const OPEN_DIFF_EVENT = "scm-open-diff";
// A diff tab changed the index or working tree: the sidebar list reloads.
export const SCM_CHANGED_EVENT = "scm-changed";

// The shell draws the sidebar title "SOURCE CONTROL"; these actions sit in that title bar.
const TITLE_ACTIONS = [
  { id: "refresh", title: "Refresh", icon: "⟳" },
  { id: "pull", title: "Pull", icon: "↓" },
  { id: "push", title: "Push", icon: "↑" },
];

export default {
  async mount(root, { host, repo }) {
    const vm = createVm(host, { repo });
    // A change opens its diff in the editor: the shell listens for this event and opens a diff tab.
    vm.actions.openDiff = (path, staged) => {
      root.dispatchEvent(new CustomEvent(OPEN_DIFF_EVENT, { bubbles: true, detail: { repo, path, staged: Boolean(staged) } }));
    };
    const titleBar = /** @type {HTMLElement} */ (root.ownerDocument.getElementById("sidebar-title"));
    const actions = /** @type {HTMLElement} */ (toDom(h("span", { class: "scm-title-actions" }, TITLE_ACTIONS.map((action) => actionButton(action)))));
    const onClick = (event) => {
      const target = /** @type {HTMLElement} */ (event.target).closest("[data-action]");
      if (!target || !actions.contains(target)) { return; }
      const args = JSON.parse(target.getAttribute("data-args") || "[]");
      void vm.actions[String(target.getAttribute("data-action"))]?.(...args);
    };
    const titleStyle = titleBar.getAttribute("style");
    titleBar.style.display = "flex";
    titleBar.style.justifyContent = "space-between";
    titleBar.style.alignItems = "center";
    titleBar.style.whiteSpace = "nowrap";
    titleBar.append(actions);
    actions.style.display = "inline-flex";
    actions.style.gap = "2px";
    actions.addEventListener("click", onClick);
    const unmount = mountScm(root, vm, [], { title: false });
    const onChanged = () => void vm.refresh();
    root.ownerDocument.addEventListener(SCM_CHANGED_EVENT, onChanged);
    await vm.refresh();
    return () => {
      unmount();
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
    // Hunk actions and the discard question: run them, then tell the sidebar list to reload.
    void Promise.resolve(vm.actions[id]?.(...args)).then(() => root.ownerDocument.dispatchEvent(new CustomEvent(SCM_CHANGED_EVENT)));
  };
  root.addEventListener("click", onClick);
  const unsubscribe = vm.subscribe(render);
  await vm.refresh();
  await vm.actions.openDiff(path, staged);
  return () => {
    unsubscribe();
    root.removeEventListener("click", onClick);
  };
}
