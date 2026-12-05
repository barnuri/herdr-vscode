import { createVm } from "/shared/vm-scm-web.js";
import { mountScm, toDom } from "../scm/dom.js";
import { diffView, h } from "../scm/view-core.js";

export const OPEN_DIFF_EVENT = "scm-open-diff";

export default {
  async mount(root, { host, repo }) {
    const vm = createVm(host, { repo });
    // A change opens its diff in the editor: the shell listens for this event and opens a diff tab.
    vm.actions.openDiff = (path, staged) => {
      root.dispatchEvent(new CustomEvent(OPEN_DIFF_EVENT, { bubbles: true, detail: { repo, path, staged: Boolean(staged) } }));
    };
    const unmount = mountScm(root, vm, [
      { id: "refresh", title: "Refresh", icon: "⟳" },
      { id: "pull", title: "Pull", icon: "↓" },
      { id: "push", title: "Push", icon: "↑" },
    ]);
    await vm.refresh();
    return unmount;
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
