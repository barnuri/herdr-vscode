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
      const actions = [{ icon: "copy", label: `Copy ${repo.path}`, run: () => model.copy(repo) }];
      if (repo.sync) actions.push({ icon: repo.sync === "pull" ? "arrow-down" : "arrow-up", label: repo.sync === "pull" ? "Pull, then push" : "Push", run: () => model.sync(repo) });
      const row = viewRow({ icon: "folder", label: repo.rel, detail: repo.branch, title: repo.path, onOpen: () => model.open(repo), actions, className: "pending-row" });
      const markers = document.createElement("span");
      markers.className = "pending-markers";
      for (const marker of repo.markers) markers.append(text("span", marker.text, `pending-marker marker-${marker.kind}`));
      row.querySelector(".view-row-main")?.append(markers);
      list.append(row);
    }
    const empty = emptyTextOf({ busy: model.state.busy, error: model.state.error, ran: model.state.ran, repoCount: model.state.result.repos?.length ?? 0, scanned: model.state.result.scanned, root: model.state.result.root ?? model.state.root });
    if (empty) list.append(text("p", empty, "view-empty"));
    if (model.state.stale && model.state.error) list.append(text("p", "Showing stale results from the last successful scan.", "view-stale"));
    target.append(list);
  });
}

export default { id, title, icon, mount };
