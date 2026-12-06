import { filterCommands, keyLabel, shortcutRows } from "/shared/web-shell-core.js";
import { createQuickOpenVm } from "/shared/web-views-core.js";
import { chromeSettings } from "/shared/web-chrome-settings-core.js";
import { fileIcon, icon } from "../icons.js";

export function mountQuickOpen(element, context) {
  const vm = createQuickOpenVm(context.host);
  const chrome = chromeSettings(context.host.settings.get);
  element.className = "web-view quick-open-view";
  // quickOpen.position: "top" keeps the palette at the top of the sidebar, "center" centers it vertically.
  element.dataset.position = chrome.quickOpenPosition;
  if (chrome.quickOpenPosition === "center") {
    element.style.height = "100%";
    element.style.justifyContent = "center";
  }
  // tabs.previewFromQuickOpen: a file opened from here reuses the preview tab when tabs.preview is on.
  const openFromQuickOpen = (file) => context.openFile(chrome.tabsPreview && chrome.previewFromQuickOpen ? { ...file, preview: true } : file);
  const input = document.createElement("input");
  input.className = "view-input";
  input.type = "search";
  input.placeholder = "Search files by name (type > for commands)";
  input.setAttribute("aria-label", "Quick Open");
  const results = document.createElement("div");
  results.className = "quick-open-results";
  element.append(input, results);
  let selected = 0;
  // A query that starts with ">" lists commands instead of files, like VS Code's command palette.
  const commandMode = () => input.value.startsWith(">");
  const commandRows = () => filterCommands(input.value.slice(1));
  const rowCount = () => (commandMode() ? commandRows().length : vm.state.results.length);
  const close = () => context.closeQuickOpen?.();
  const runCommand = (command) => {
    close();
    void context.runCommand(command.id);
  };
  const openFile = (file) => {
    close();
    openFromQuickOpen(file);
  };
  input.addEventListener("input", () => {
    selected = 0;
    if (commandMode()) { render(vm.state); } else { vm.search(input.value); }
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      selected = rowCount() ? Math.min(selected + 1, rowCount() - 1) : 0;
      render(vm.state);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      selected = Math.max(0, selected - 1);
      render(vm.state);
      return;
    }
    if (event.key === "PageDown") {
      event.preventDefault();
      selected = rowCount() ? Math.min(selected + 17, rowCount() - 1) : 0;
      render(vm.state);
      return;
    }
    if (event.key === "PageUp") {
      event.preventDefault();
      selected = Math.max(0, selected - 17);
      render(vm.state);
      return;
    }
    if (event.key === "Enter") {
      const target = commandMode() ? commandRows()[selected] : vm.state.results[selected];
      if (!target) { return; }
      event.preventDefault();
      if (commandMode()) { runCommand(target); } else { openFile(target); }
    }
  });

  const renderCommands = () => {
    const rows = commandRows();
    results.className = "quick-open-results";
    selected = Math.min(selected, Math.max(0, rows.length - 1));
    for (const [index, command] of rows.entries()) {
      const row = document.createElement("button");
      row.className = `quick-open-row${index === selected ? " selected" : ""}`;
      row.setAttribute("aria-selected", String(index === selected));
      row.addEventListener("click", () => runCommand(command));
      const glyph = icon("terminal", { size: 14, className: "quick-open-command-icon" });
      const title = document.createElement("strong");
      title.textContent = command.title;
      const copy = document.createElement("span");
      copy.className = "quick-open-copy";
      copy.append(title);
      row.append(glyph, copy);
      const keys = keyLabel(command.keys, context.mac);
      if (keys) {
        const hint = document.createElement("kbd");
        hint.textContent = keys;
        row.append(hint);
      }
      results.append(row);
    }
    results.querySelector(".quick-open-row.selected")?.scrollIntoView({ block: "nearest" });
    if (!rows.length) {
      const empty = document.createElement("p");
      empty.className = "view-empty";
      empty.textContent = "No commands match.";
      results.append(empty);
    }
  };

  const render = (state) => {
    results.replaceChildren();
    if (commandMode()) {
      renderCommands();
      return;
    }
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
      row.addEventListener("click", () => openFile(file));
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
    results.querySelector(".quick-open-row.selected")?.scrollIntoView({ block: "nearest" });
    if (state.query && !state.results.length) {
      const empty = document.createElement("p");
      empty.className = "view-empty";
      empty.textContent = "No files match.";
      results.append(empty);
    }
  };

  const unsubscribe = vm.subscribe(render);
  const seed = context.takeQuickOpenQuery?.() ?? "";
  if (seed) {
    input.value = seed;
    if (commandMode()) { render(vm.state); } else { vm.search(seed); }
  }
  input.focus();
  void vm.load();
  return unsubscribe;
}

// Editor view with every command and its key, filtered by a search box. Read-only.
export function mountKeyboardShortcuts(element, context) {
  element.className = "web-view keyboard-shortcuts-view";
  const input = document.createElement("input");
  input.className = "view-input";
  input.type = "search";
  input.placeholder = "Type to search in keybindings";
  input.setAttribute("aria-label", "Search keybindings");
  const table = document.createElement("div");
  table.className = "quick-open-results";
  element.append(input, table);
  const render = () => {
    table.replaceChildren();
    for (const row of shortcutRows(context.mac, input.value)) {
      const line = document.createElement("div");
      line.className = "quick-open-row";
      const title = document.createElement("strong");
      title.textContent = row.title;
      const copy = document.createElement("span");
      copy.className = "quick-open-copy";
      copy.append(title);
      line.append(copy);
      if (row.keys) {
        const keys = document.createElement("kbd");
        keys.textContent = row.keys;
        line.append(keys);
      }
      table.append(line);
    }
  };
  input.addEventListener("input", render);
  render();
  // Re-mounts of the editor must not take the focus from Quick Open's input.
  if (document.activeElement === document.body) { input.focus(); }
  return () => element.replaceChildren();
}
