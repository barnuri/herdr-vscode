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
  let editor = null;

  const save = async () => {
    const saved = await vm.save();
    if (saved) {
      context.host.notify({ title: "File saved", body: vm.state.file.rel || vm.state.file.path });
    }
  };

  const render = (state) => {
    root.replaceChildren();
    editor = null;
    if (!state.file) {
      const empty = document.createElement("p");
      empty.className = "view-empty";
      empty.textContent = "Select a file from Explorer, Search, or Quick Open.";
      root.append(empty);
      return;
    }
    const header = document.createElement("div");
    header.className = "file-preview-header";
    const name = document.createElement("span");
    name.className = "file-preview-name";
    name.textContent = state.file.rel || state.file.path;
    const saveButton = document.createElement("button");
    saveButton.className = "file-save";
    saveButton.type = "button";
    saveButton.textContent = state.saving ? "Saving…" : "Save";
    saveButton.disabled = !state.dirty || state.loading || state.saving;
    saveButton.addEventListener("click", () => void save());
    const status = document.createElement("span");
    status.className = "file-save-status";
    status.textContent = state.dirty ? "Unsaved changes" : "Saved";
    header.append(fileIcon(state.file.rel || state.file.path), name, status, saveButton);
    root.append(header);
    if (state.error) {
      const error = document.createElement("p");
      error.className = "view-error";
      error.textContent = state.error;
      root.append(error);
      if (!state.text) {
        return;
      }
    }
    const code = document.createElement("div");
    code.className = "code-scroll";
    const lines = document.createElement("pre");
    lines.className = "line-numbers";
    lines.textContent = lineNumbers(state.text);
    editor = document.createElement("textarea");
    editor.className = "file-editor";
    editor.setAttribute("aria-label", `Edit ${state.file.rel || state.file.path}`);
    editor.value = state.loading ? "Loading…" : state.text;
    editor.disabled = state.loading;
    editor.spellcheck = false;
    editor.addEventListener("input", () => vm.edit(editor.value));
    editor.addEventListener("keydown", (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void save();
      }
    });
    code.append(lines, editor);
    root.append(code);
    if (state.line > 1 && !state.loading) {
      requestAnimationFrame(() => {
        const offset = (state.line - 1) * 20;
        editor.scrollTop = offset;
        lines.scrollTop = offset;
        editor.focus();
        const linesBefore = state.text.split("\n").slice(0, state.line - 1);
        const selection = linesBefore.join("\n").length + (state.line > 1 ? 1 : 0) + Math.max(0, state.column - 1);
        editor.setSelectionRange(selection, selection);
      });
    }
  };

  const unsubscribe = vm.subscribe(render);
  context.files.mount = (file) => vm.open(file);
  return () => {
    unsubscribe();
    delete context.files.mount;
  };
}
