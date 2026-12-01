import { createRunningVm } from "/shared/web-view-models.js";
import { button, mountView, text } from "./shared-dom.js";

export const id = "running";
export const title = "Running";
export const icon = "▶";

export function mount(root, host) {
  const vm = createRunningVm(host);
  root.classList.add("mod-view");
  return mountView(root, vm, (target, model) => {
    target.replaceChildren();
    const toolbar = document.createElement("div");
    toolbar.className = "view-toolbar";
    toolbar.append(button(`Sort: ${model.state.prefs.sort}`, () => { model.cycleSort(); void model.refresh(); }), button(model.state.prefs.grouping === "tree" ? "Tree" : "Folders", () => { model.cycleGrouping(); void model.refresh(); }), button("Hide orch", () => { model.setPref({ hideOrchTerminals: !model.state.prefs.hideOrchTerminals }); void model.refresh(); }));
    target.append(toolbar);
    if (model.state.error) target.append(text("p", model.state.error, "view-error"));
    const list = document.createElement("div");
    list.className = "view-list";
    for (const folder of model.state.folders) {
      const card = document.createElement("section");
      card.className = "view-card";
      const header = document.createElement("header");
      header.append(text("strong", folder.name), text("span", `${folder.agentCount} agents · ${folder.terminalCount} terminals`, "muted"));
      header.append(button("+ Terminal", () => model.open(folder.rows[0] ?? { cwd: folder.path }), { title: `Open terminal in ${folder.path}` }));
      card.append(header);
      for (const row of folder.rows) {
        const item = document.createElement("div");
        item.className = `running-row status-${row.status ?? "shell"}`;
        item.title = row.cwd ?? row.title;
        const main = document.createElement("button");
        main.type = "button";
        main.className = "running-main";
        main.append(text("span", row.title || row.label), text("small", row.orchSummary ?? row.status ?? "shell", "muted"));
        const actions = document.createElement("div");
        actions.className = "running-actions";
        if (row.status === "working") {
          actions.append(button("Interrupt", () => model.interrupt(row), { title: `Interrupt ${row.title || row.label}` }));
        }
        actions.append(button("×", () => { host.terminals.kill(row.terminal); void model.refresh(); }, { title: `Close ${row.title || row.label}` }));
        item.append(main, actions);
        card.append(item);
      }
      list.append(card);
    }
    if (!model.state.folders.length) list.append(text("p", model.state.busy ? "Loading running terminals…" : "Nothing running.", "view-empty"));
    target.append(list);
  });
}

export default { id, title, icon, mount };
