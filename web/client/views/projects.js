import { createProjectsVm } from "/shared/web-view-models.js";
import { button, mountView, text } from "./shared-dom.js";
import { viewFooter, viewRow } from "./view-row.js";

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
    const shown = model.shown();
    for (const project of shown) {
      const actions = project.source === "manual" ? [{ icon: "trash", label: `Unpin ${project.path}`, run: () => model.edit(project.path, true) }] : [];
      list.append(viewRow({ icon: "folder", label: project.name, detail: project.path, title: `Open ${project.path}`, onOpen: () => model.open(project), actions }));
    }
    if (!model.shown().length) list.append(text("p", model.state.busy ? "Discovering projects…" : "No projects match.", "view-empty"));
    target.append(list);
    if (model.state.projects.length) target.append(viewFooter(`${shown.length} of ${model.state.projects.length}`));
  });
}

export default { id, title, icon, mount };
