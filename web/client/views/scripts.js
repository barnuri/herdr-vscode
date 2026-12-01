import { createScriptsVm } from "/shared/web-view-models.js";
import { button, mountView, text } from "./shared-dom.js";

export const id = "scripts";
export const title = "NPM Scripts";
export const icon = "npm";

export function mount(root, host) {
  const vm = createScriptsVm(host);
  root.classList.add("mod-view");
  return mountView(root, vm, (target, model) => {
    target.replaceChildren();
    const header = document.createElement("div");
    header.className = "view-toolbar";
    const input = document.createElement("input");
    input.type = "search";
    input.placeholder = "Filter scripts";
    input.value = model.state.query;
    input.setAttribute("aria-label", "Filter scripts");
    input.addEventListener("input", () => model.setQuery(input.value));
    header.append(input);
    target.append(header);
    if (model.state.error) target.append(text("p", model.state.error, "view-error"));
    const list = document.createElement("div");
    list.className = "view-list";
    for (const name of model.state.project?.installed ?? []) {
      header.append(button(name, () => model.choosePm(name), { className: model.state.pm === name ? "active" : "" }));
    }
    for (const entry of model.entries()) {
      const row = document.createElement("article");
      row.className = "script-row view-card";
      const labels = document.createElement("div");
      labels.append(text("strong", entry.s.name), text("code", entry.s.cmd, "muted"), text("small", entry.g.rel ?? model.state.project?.name ?? "", "muted"));
      row.append(labels, button("Run", () => model.run(entry), { title: `Run ${entry.s.name}` }), button("Split", () => model.run(entry, true), { title: `Run ${entry.s.name} beside the terminal` }));
      list.append(row);
    }
    if (!model.entries().length) list.append(text("p", model.state.busy ? "Detecting scripts…" : "No scripts found.", "view-empty"));
    target.append(list);
  });
}

export default { id, title, icon, mount };
