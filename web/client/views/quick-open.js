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
  let selected = 0;
  input.addEventListener("input", () => {
    selected = 0;
    vm.search(input.value);
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      selected = vm.state.results.length ? (selected + 1) % vm.state.results.length : 0;
      render(vm.state);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      selected = vm.state.results.length ? (selected - 1 + vm.state.results.length) % vm.state.results.length : 0;
      render(vm.state);
      return;
    }
    if (event.key === "Enter" && vm.state.results[selected]) {
      event.preventDefault();
      context.openFile(vm.state.results[selected]);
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
    selected = Math.min(selected, Math.max(0, state.results.length - 1));
    for (const [index, file] of state.results.entries()) {
      const row = document.createElement("button");
      row.className = `quick-open-row${index === selected ? " selected" : ""}`;
      row.setAttribute("aria-selected", String(index === selected));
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
    if (state.query && !state.results.length) {
      const empty = document.createElement("p");
      empty.className = "view-empty";
      empty.textContent = "No files match.";
      results.append(empty);
    }
  };

  const unsubscribe = vm.subscribe(render);
  input.focus();
  void vm.load();
  return unsubscribe;
}
