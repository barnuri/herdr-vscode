import { createPendingVm } from "/shared/web-view-models.js";
import { emptyTextOf } from "/shared/pending-web-core.js";
import { button, mountView, text } from "./shared-dom.js";
import { viewRow } from "./view-row.js";

export const id = "pending";
export const title = "Pending Repos";
export const icon = "!";

export function mount(root, host) {
  const vm = createPendingVm(host);
  root.classList.add("mod-view");
  return mountView(root, vm, (target, model) => {
    target.replaceChildren();
    const toolbar = document.createElement("div");
    toolbar.className = "view-toolbar";
    toolbar.append(text("strong", model.summary()), text("span", model.state.busy ? "Scanning…" : "", "muted"), button("Refresh", () => model.refresh()));
    target.append(toolbar);
    if (model.state.error) target.append(text("p", model.state.error, "view-error"));
    const list = document.createElement("div");
    list.className = "view-list";
    for (const repo of model.state.result.repos ?? []) {
      const markers = repo.markers.map((marker) => marker.text).join(" ");
      const actions = [{ icon: "copy", label: `Copy ${repo.path}`, run: () => model.copy(repo) }];
      if (repo.sync) actions.push({ icon: repo.sync === "pull" ? "sync" : "arrow-up", label: repo.sync === "pull" ? "Pull + Push" : "Push", run: () => model.sync(repo) });
      list.append(viewRow({ icon: "git-commit", label: repo.rel, detail: [repo.branch, markers].filter(Boolean).join("  "), title: `Open ${repo.path}`, onOpen: () => model.open(repo), actions }));
    }
    const empty = emptyTextOf({ busy: model.state.busy, error: model.state.error, ran: model.state.updatedAt > 0, repoCount: model.state.result.repos?.length ?? 0, scanned: model.state.result.scanned, root: model.state.result.root ?? model.state.root });
    if (empty) list.append(text("p", empty, "view-empty"));
    target.append(list);
  });
}

export default { id, title, icon, mount };
