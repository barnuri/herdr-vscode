import { createUpdatesVm } from "/shared/web-view-models.js";
import { UPDATE_TOGGLES } from "/shared/updates-core.js";
import { button, mountView, text } from "./shared-dom.js";
import { viewRow } from "./view-row.js";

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
      const info = name === "App" ? model.state.info.app : model.state.info.core;
      const detail = [info?.version ?? "–", plan.action, info?.ready ? `↑ ${info.ready}` : ""].filter(Boolean).join("  ");
      const apply = () => model.action(name === "App" ? "app.update" : "app.update_core");
      const actions = info?.ready ? [{ icon: name === "App" ? "refresh" : "download", label: name === "App" ? "Restart" : "Update", run: apply }] : [];
      list.append(viewRow({ icon: name === "App" ? "layers" : "plug", label: name, detail, className: info?.ready ? "view-row-ready" : "", actions }));
    }
    list.append(text("div", "Automatic updates", "view-row view-row-heading"));
    for (const key of UPDATE_TOGGLES) {
      const toggle = document.createElement("label");
      toggle.className = "view-row";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = Boolean(model.state.config.config[key]);
      input.addEventListener("change", () => model.toggle(key));
      toggle.append(input, text("span", labels[key], "view-row-label"));
      list.append(toggle);
    }
    target.append(list);
  });
}

export default { id, title, icon, mount };
