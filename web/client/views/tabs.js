import { fileIcon, icon } from "../icons.js";

export function mountTabs(element, context) {
  const render = (state) => {
    element.replaceChildren();
    for (const tab of state.tabs) {
      const item = document.createElement("div");
      const dirty = Boolean(state.dirty?.[tab.id]);
      item.className = `tab${tab.id === state.active ? " active" : ""}${dirty ? " dirty" : ""}`;
      const select = document.createElement("button");
      select.className = "tab-select";
      const label = document.createElement("span");
      label.textContent = tab.title;
      if (tab.rel || tab.path) {
        select.append(fileIcon(tab.rel || tab.path));
      }
      select.append(label);
      if (dirty) {
        const mark = document.createElement("span");
        mark.className = "tab-dirty";
        mark.textContent = "●";
        mark.title = "Unsaved changes";
        mark.style.marginLeft = "6px";
        select.append(mark);
      }
      select.title = tab.rel || tab.path;
      select.addEventListener("click", () => {
        context.tabs.activate(tab.id);
        context.openFile(tab);
      });
      const close = document.createElement("button");
      close.className = "tab-close";
      close.append(icon("close"));
      close.title = `Close ${tab.title}`;
      close.setAttribute("aria-label", `Close ${tab.title}`);
      close.addEventListener("click", (event) => {
        event.stopPropagation();
        if (context.tabs.isDirty(tab.id) && !window.confirm(`${tab.title} has unsaved changes. Close it and discard them?`)) {
          return;
        }
        context.tabs.close(tab.id);
      });
      item.append(select, close);
      element.append(item);
    }
  };
  return context.tabs.subscribe(render);
}
