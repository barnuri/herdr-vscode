import { createVm } from "/shared/vm-scm-web.js";
import { mountScm, toDom } from "../scm/dom.js";
import { actionButton, diffView, h } from "../scm/view-core.js";

export const OPEN_DIFF_EVENT = "scm-open-diff";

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
    await vm.refresh();
    return () => {
      unmount();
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
    const { diff, error } = vm.rows(vm.state);
    root.replaceChildren(toDom(diff ? diffView(diff) : h("div", { class: "diff-view empty" }, [error ?? "No changes."])));
  };
  const onClick = (event) => {
    const target = /** @type {HTMLElement} */ (event.target).closest("[data-action]");
    if (!target || !root.contains(target)) { return; }
    const id = String(target.getAttribute("data-action"));
    if (id === "closeDiff") { onClose?.(); return; }
    if (id === "setDiffLayout") { vm.actions.setDiffLayout(JSON.parse(target.getAttribute("data-args") || "[]")[0]); }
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
