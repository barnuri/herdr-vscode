import { createFilesVm } from "/shared/web-views-core.js";
import { fileIcon } from "../icons.js";

function lineNumbers(text) {
  const count = Math.max(1, text.split("\n").length);
  return Array.from({ length: count }, (_, index) => index + 1).join("\n");
}

export function mountFiles(element, context) {
  const vm = createFilesVm(context.host);
  const root = document.createElement("div");
  root.className = "file-preview";
  element.append(root);

  const render = (state) => {
    root.replaceChildren();
    if (!state.file) {
      const empty = document.createElement("p");
      empty.className = "view-empty";
      empty.textContent = "Select a file from Explorer, Search, or Quick Open.";
      root.append(empty);
      return;
    }
    if (state.error) {
      const error = document.createElement("p");
      error.className = "view-error";
      error.textContent = state.error;
      root.append(error);
      return;
    }
    const header = document.createElement("div");
    header.className = "file-preview-header";
    const name = document.createElement("span");
    name.className = "file-preview-name";
    name.textContent = state.file.rel || state.file.path;
    header.append(fileIcon(state.file.rel || state.file.path), name);
    const code = document.createElement("div");
    code.className = "code-scroll";
    const lines = document.createElement("pre");
    lines.className = "line-numbers";
    lines.textContent = lineNumbers(state.text);
    const text = document.createElement("pre");
    text.className = "code-text";
    text.textContent = state.loading ? "Loading…" : state.text;
    code.append(lines, text);
    root.append(header, code);
    if (state.line > 1 && !state.loading) {
      requestAnimationFrame(() => text.scrollTo({ top: (state.line - 1) * 20, behavior: "smooth" }));
    }
  };

  const unsubscribe = vm.subscribe(render);
  context.files.mount = (file) => vm.open(file);
  return () => {
    unsubscribe();
    delete context.files.mount;
  };
}
