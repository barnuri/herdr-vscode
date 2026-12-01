import { createQuickOpenVm } from "/shared/web-views-core.js";
import { fileIcon } from "../icons.js";

export function mountQuickOpen(element, context) {
  const vm = createQuickOpenVm(context.host);
  element.className = "web-view quick-open-view";
  const input = document.createElement("input");
  input.className = "view-input";
  input.type = "search";
  input.placeholder = "Search files by name";
  input.setAttribute("aria-label", "Quick Open");
  const results = document.createElement("div");
  results.className = "quick-open-results";
  element.append(input, results);
  input.addEventListener("input", () => vm.search(input.value));
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && vm.state.results[0]) {
      context.openFile(vm.state.results[0]);
    }
  });

  const render = (state) => {
    results.replaceChildren();
    if (state.loading) {
      results.textContent = "Loading files…";
      return;
    }
    if (state.error) {
      results.textContent = state.error;
      results.className = "quick-open-results view-error";
      return;
    }
    results.className = "quick-open-results";
    for (const file of state.results) {
      const row = document.createElement("button");
      row.className = "quick-open-row";
      row.addEventListener("click", () => context.openFile(file));
      const name = document.createElement("strong");
      name.textContent = file.rel.split("/").pop() || file.rel;
      const path = document.createElement("span");
      path.textContent = file.rel;
      const copy = document.createElement("span");
      copy.className = "quick-open-copy";
      copy.append(name, path);
      row.append(fileIcon(file.rel), copy);
      results.append(row);
    }
  };

  const unsubscribe = vm.subscribe(render);
  void vm.load().then(() => input.focus());
  return unsubscribe;
}
