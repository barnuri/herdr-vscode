import { createUpdatesVm } from "/shared/web-view-models.js";
import { UPDATE_TOGGLES } from "/shared/updates-core.js";
import { button, mountView, text } from "./shared-dom.js";

export const id = "updates";
export const title = "Updates";
export const icon = "↑";
const labels = { autoUpdateApp: "Restart into app updates", autoUpdateCore: "Install herdr-core updates", autoUpdatePatches: "Patch versions", autoUpdateMinors: "Minor versions", autoUpdateMajors: "Major versions" };

export function mount(root, host) {
  const vm = createUpdatesVm(host);
  root.classList.add("mod-view");
  return mountView(root, vm, (target, model) => {
    target.replaceChildren();
    const plans = model.plans();
    const toolbar = document.createElement("div");
    toolbar.className = "view-toolbar";
    toolbar.append(button("Check now", () => model.action("app.check_updates")));
    target.append(toolbar);
    if (model.state.error) target.append(text("p", model.state.error, "view-error"));
    const list = document.createElement("div");
    list.className = "view-list";
    for (const [name, plan] of [["App", plans.app], ["Core", plans.core]]) {
      const row = document.createElement("article");
      row.className = "version-row view-card";
      const info = name === "App" ? model.state.info.app : model.state.info.core;
      row.append(text("strong", name), text("span", info?.version ?? "–"), text("small", plan.action, "muted"));
      if (info?.ready) row.append(text("span", `↑ ${info.ready}`, "accent"));
      if (info?.ready) row.append(button(name === "App" ? "Restart" : "Update", () => model.action(name === "App" ? "app.update" : "app.update_core")));
      list.append(row);
    }
    const toggles = document.createElement("section");
    toggles.className = "view-card update-toggles";
    toggles.append(text("strong", "Automatic updates"));
    for (const key of UPDATE_TOGGLES) {
      const toggle = document.createElement("label");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = Boolean(model.state.config.config[key]);
      input.addEventListener("change", () => model.toggle(key));
      toggle.append(input, text("span", labels[key]));
      toggles.append(toggle);
    }
    list.append(toggles);
    target.append(list);
  });
}

export default { id, title, icon, mount };
