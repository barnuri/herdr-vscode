import { createPendingVm } from "/shared/web-view-models.js";
import { emptyTextOf } from "/shared/pending-web-core.js";
import { button, mountView, text } from "./shared-dom.js";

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
      const row = document.createElement("article");
      row.className = "repo-row view-card";
      row.title = repo.path;
      const labels = document.createElement("div");
      labels.append(text("strong", repo.rel), text("small", repo.branch, "muted"), text("span", repo.markers.map((marker) => marker.text).join(" "), "repo-markers"));
      row.append(labels, button("Open", () => model.open(repo)), button("Copy", () => model.copy(repo)));
      if (repo.sync) row.append(button(repo.sync === "pull" ? "Pull + Push" : "Push", () => model.sync(repo)));
      list.append(row);
    }
    const empty = emptyTextOf({ busy: model.state.busy, error: model.state.error, ran: model.state.updatedAt > 0, repoCount: model.state.result.repos?.length ?? 0 });
    if (empty) list.append(text("p", empty, "view-empty"));
    target.append(list);
  });
}

export default { id, title, icon, mount };
