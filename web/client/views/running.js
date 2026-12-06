import { createRunningVm } from "/shared/web-view-models.js";
import { button, mountView, text } from "./shared-dom.js";
import { viewRow } from "./view-row.js";

export const id = "running";
export const title = "Running";
export const icon = "▶";

export function mount(root, host) {
  const vm = createRunningVm(host);
  root.classList.add("mod-view", "running-view");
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
      const open = () => model.open(folder.rows[0] ?? { cwd: folder.path });
      list.append(viewRow({ icon: "folder", label: folder.name, detail: `${folder.agentCount} agents · ${folder.terminalCount} terminals`, title: folder.path, className: "view-row-group", onOpen: open, actions: [{ icon: "plus", label: `Open terminal in ${folder.path}`, run: open }] }));
      for (const row of folder.rows) {
        const name = row.title || row.label;
        const actions = [];
        if (row.status === "working") actions.push({ icon: "stop", label: `Interrupt ${name}`, run: () => model.interrupt(row) });
        actions.push({ icon: "x", label: `Close ${name}`, run: () => { host.terminals.kill(row.terminal); void model.refresh(); } });
        list.append(viewRow({ icon: row.program?.icon ?? (row.program?.shell === false ? "sparkles" : "terminal"), label: name, detail: row.orchSummary ?? row.status ?? "shell", title: row.cwd ?? row.title, className: `view-row-child running-status-${row.status ?? "shell"}`, actions, collapsible: true }));
      }
    }
    if (!model.state.folders.length) list.append(text("p", model.state.busy ? "Loading running terminals…" : "Nothing running.", "view-empty"));
    target.append(list);
  });
}

export default { id, title, icon, mount };
