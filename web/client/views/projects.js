import { createProjectsVm } from "/shared/web-view-models.js";
import { button, mountView, text } from "./shared-dom.js";

export const id = "projects";
export const title = "Projects";
export const icon = "P";

export function mount(root, host) {
  const vm = createProjectsVm(host);
  root.classList.add("mod-view");
  return mountView(root, vm, (target, model) => {
    target.replaceChildren();
    const toolbar = document.createElement("div");
    toolbar.className = "view-toolbar";
    const input = document.createElement("input");
    input.type = "search";
    input.placeholder = "Filter projects";
    input.value = model.state.query;
    input.setAttribute("aria-label", "Filter projects");
    input.addEventListener("input", () => model.setQuery(input.value));
    toolbar.append(input, button("Refresh", () => model.refresh()));
    target.append(toolbar);
    if (model.state.error) target.append(text("p", model.state.error, "view-error"));
    const list = document.createElement("div");
    list.className = "view-list";
    for (const project of model.shown()) {
      const row = document.createElement("article");
      row.className = "project-row view-card";
      row.title = project.path;
      row.append(text("strong", project.name), text("small", project.path, "muted"));
      row.append(button("Open", () => model.open(project), { title: `Open ${project.path}` }));
      if (project.source === "manual") row.append(button("Remove", () => model.edit(project.path, true), { title: `Unpin ${project.path}` }));
      list.append(row);
    }
    if (!model.shown().length) list.append(text("p", model.state.busy ? "Discovering projects…" : "No projects match.", "view-empty"));
    target.append(list);
  });
}

export default { id, title, icon, mount };
