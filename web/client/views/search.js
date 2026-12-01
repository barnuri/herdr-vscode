import { createSearchVm } from "/shared/web-views-core.js";
import { fileIcon } from "../icons.js";

export function mountSearch(element, context) {
  const vm = createSearchVm(context.host);
  element.className = "web-view search-view";
  const input = document.createElement("input");
  input.className = "view-input";
  input.type = "search";
  input.placeholder = "Search across the workspace";
  input.setAttribute("aria-label", "Search across the workspace");
  const results = document.createElement("div");
  results.className = "view-results";
  element.append(input, results);
  let timer = 0;
  input.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => void vm.search(input.value), 180);
  });

  const render = (state) => {
    results.replaceChildren();
    if (state.busy) {
      results.textContent = "Searching…";
      return;
    }
    if (state.error) {
      const error = document.createElement("p");
      error.className = "view-error";
      error.textContent = state.error;
      results.append(error);
      return;
    }
    for (const file of state.files) {
      const group = document.createElement("section");
      group.className = "search-file";
      const title = document.createElement("h3");
      title.append(fileIcon(file.rel), document.createTextNode(file.rel));
      group.append(title);
      for (const match of file.matches) {
        const row = document.createElement("button");
        row.className = "search-row";
        row.type = "button";
        row.innerHTML = "";
        row.setAttribute("aria-label", `${file.rel}, line ${match.line}`);
        const line = document.createElement("span");
        line.className = "search-line";
        line.textContent = String(match.line);
        const text = document.createElement("span");
        text.textContent = match.text;
        row.append(line, text);
        row.addEventListener("click", () => context.openFile({ root: file.root, rel: file.rel, line: match.line, column: match.col }));
        group.append(row);
      }
      results.append(group);
    }
    if (state.query && !state.files.length) {
      results.textContent = "No results.";
    }
  };

  const unsubscribe = vm.subscribe(render);
  return () => {
    clearTimeout(timer);
    unsubscribe();
  };
}
