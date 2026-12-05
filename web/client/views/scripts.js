import { createScriptsVm } from "/shared/web-view-models.js";
import { button, mountView, text } from "./shared-dom.js";
import { viewRow } from "./view-row.js";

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
      const where = entry.g.rel ?? model.state.project?.name ?? "";
      list.append(viewRow({ icon: "play", label: entry.s.name, detail: [entry.s.cmd, where].filter(Boolean).join("  "), title: `Run ${entry.s.name}`, onOpen: () => model.run(entry), actions: [{ icon: "split", label: `Run ${entry.s.name} beside the terminal`, run: () => model.run(entry, true) }] }));
    }
    if (!model.entries().length) list.append(text("p", model.state.busy ? "Detecting scripts…" : "No scripts found.", "view-empty"));
    target.append(list);
  });
}

export default { id, title, icon, mount };
