export function mountTabs(element, context) {
  const render = (state) => {
    element.replaceChildren();
    for (const tab of state.tabs) {
      const item = document.createElement("div");
      item.className = `tab${tab.id === state.active ? " active" : ""}`;
      const select = document.createElement("button");
      select.className = "tab-select";
      select.textContent = tab.title;
      select.title = tab.rel || tab.path;
      select.addEventListener("click", () => {
        context.tabs.activate(tab.id);
        context.openFile(tab);
      });
      const close = document.createElement("button");
      close.className = "tab-close";
      close.textContent = "×";
      close.title = `Close ${tab.title}`;
      close.addEventListener("click", (event) => {
        event.stopPropagation();
        context.tabs.close(tab.id);
      });
      item.append(select, close);
      element.append(item);
    }
  };
  return context.tabs.subscribe(render);
}
