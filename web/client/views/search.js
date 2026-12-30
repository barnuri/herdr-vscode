import { createSearchVm } from "/shared/web-views-core.js";
import { searchExcludeMap } from "/shared/search-core.js";
import { searchOptionsFrom, toggleOption } from "/shared/web-search-settings-core.js";
import { fileIcon, icon } from "../icons.js";
import { noteWhenSlow, skeletonRows } from "./shared-dom.js";

export function mountSearch(element, context) {
  const vm = createSearchVm(context.host);
  const { settings } = context.host;
  element.className = "web-view search-view";
  const input = document.createElement("input");
  input.className = "view-input";
  input.type = "search";
  input.placeholder = "Search across the workspace";
  input.setAttribute("aria-label", "Search across the workspace");
  const queryFrame = document.createElement("div");
  queryFrame.className = "search-query-frame";
  queryFrame.append(icon("search", { size: 14, className: "search-query-icon" }), input);
  const toggles = document.createElement("div");
  toggles.className = "search-toggles";
  let options = searchOptionsFrom(settings.get);
  const buttons = [["caseSensitive", "Aa", "Match Case"], ["word", "ab", "Match Whole Word"], ["regex", ".*", "Use Regular Expression"]].map(([key, label, title]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "search-toggle";
    button.textContent = label;
    button.title = title;
    button.setAttribute("aria-label", title);
    button.setAttribute("aria-pressed", String(options[key]));
    button.classList.toggle("on", options[key]);
    button.addEventListener("click", () => {
      options = toggleOption(options, key);
      button.setAttribute("aria-pressed", String(options[key]));
      button.classList.toggle("on", options[key]);
      void settings.set("search", key, options[key]);
      run();
    });
    return button;
  });
  toggles.append(...buttons);
  const field = (placeholder) => {
    const box = document.createElement("input");
    box.className = "view-input";
    box.type = "text";
    box.placeholder = placeholder;
    box.setAttribute("aria-label", placeholder);
    box.addEventListener("input", () => schedule());
    return box;
  };
  const include = field("Files to include (e.g. src, *.js)");
  const exclude = field("Files to exclude (e.g. test, *.md)");
  const replaceRow = document.createElement("div");
  replaceRow.className = "search-replace";
  replaceRow.hidden = true;
  const replacement = document.createElement("input");
  replacement.className = "view-input";
  replacement.type = "text";
  replacement.placeholder = "Replace";
  replacement.setAttribute("aria-label", "Replace");
  const previewButton = document.createElement("button");
  previewButton.type = "button";
  previewButton.className = "search-action";
  previewButton.textContent = "Preview";
  previewButton.title = "Preview the replacement in every result file";
  previewButton.addEventListener("click", () => void vm.previewReplace(replacement.value));
  replaceRow.append(replacement, previewButton);
  const advanced = document.createElement("button");
  advanced.type = "button";
  advanced.className = "search-toggle search-advanced-toggle";
  advanced.title = "Toggle Search Details";
  advanced.setAttribute("aria-label", "Toggle Search Details");
  advanced.setAttribute("aria-expanded", "false");
  advanced.append(icon("chevron-right", { size: 13 }));
  advanced.addEventListener("click", () => {
    const expanded = advanced.getAttribute("aria-expanded") === "true";
    advanced.setAttribute("aria-expanded", String(!expanded));
    advanced.replaceChildren(icon(expanded ? "chevron-right" : "chevron-down", { size: 13 }));
    for (const control of [include, exclude, replaceRow]) control.hidden = expanded;
  });
  const optionsRow = document.createElement("div");
  optionsRow.className = "search-options-row";
  optionsRow.append(advanced, toggles);
  for (const control of [include, exclude]) control.hidden = true;
  const results = document.createElement("div");
  results.className = "view-results";
  element.append(queryFrame, optionsRow, include, exclude, replaceRow, results);
  let timer = 0;
  const run = () => void vm.search(input.value, {
    caseSensitive: options.caseSensitive,
    word: options.word,
    regex: options.regex,
    ignoreFiles: options.ignoreFiles,
    include: include.value,
    exclude: exclude.value,
    excludeMap: searchExcludeMap(settings.get("files", "exclude", {}), options.exclude, options.ignoreFiles),
  });
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(run, 180);
  };
  input.addEventListener("input", schedule);

  const render = (state) => {
    results.replaceChildren();
    if (state.busy) {
      const skeleton = skeletonRows(6, "Searching");
      results.append(skeleton);
      noteWhenSlow(skeleton, () => run());
      return;
    }
    if (state.error) {
      const error = document.createElement("p");
      error.className = "view-error";
      error.textContent = state.error;
      results.append(error);
      return;
    }
    if (state.applied) {
      const done = document.createElement("p");
      done.className = "search-applied";
      done.textContent = `Replaced ${state.applied.count} in ${state.applied.written.length} ${state.applied.written.length === 1 ? "file" : "files"}.`;
      results.append(done);
    }
    if (state.preview) {
      renderPreview(state.preview);
      return;
    }
    for (const file of state.files) {
      const group = document.createElement("section");
      group.className = "search-file";
      const title = document.createElement("h3");
      title.append(icon("chevron-down", { size: 12, className: "search-group-chevron" }), fileIcon(file.rel), document.createTextNode(file.rel));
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
    if (state.query && !state.files.length && !state.applied) {
      results.textContent = `No matches for “${state.query}”. Widen the files to include, or turn off Match Case.`;
    }
  };

  const renderPreview = (preview) => {
    const checked = preview.entries.filter((entry) => entry.checked);
    const bar = document.createElement("div");
    bar.className = "search-replace";
    const apply = document.createElement("button");
    apply.type = "button";
    apply.className = "search-action";
    apply.textContent = `Replace in ${checked.length} ${checked.length === 1 ? "file" : "files"}`;
    apply.disabled = !checked.length;
    apply.addEventListener("click", () => void vm.applyReplace());
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "search-action";
    cancel.textContent = "Cancel";
    cancel.addEventListener("click", () => vm.cancelReplace());
    bar.append(apply, cancel);
    results.append(bar);
    if (!preview.entries.length) {
      const none = document.createElement("p");
      none.textContent = "Nothing to replace.";
      results.append(none);
    }
    for (const entry of preview.entries) {
      const group = document.createElement("section");
      group.className = "search-file";
      const title = document.createElement("h3");
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = entry.checked;
      box.setAttribute("aria-label", `Replace in ${entry.rel}`);
      box.addEventListener("change", () => vm.toggleFile(entry.key, box.checked));
      title.append(box, fileIcon(entry.rel), document.createTextNode(`${entry.rel} (${entry.count})`));
      group.append(title);
      for (const change of entry.lines) {
        const row = document.createElement("div");
        row.className = "search-diff";
        const before = document.createElement("del");
        before.textContent = `${change.line}  ${change.before}`;
        const after = document.createElement("ins");
        after.textContent = change.after;
        row.append(before, after);
        group.append(row);
      }
      results.append(group);
    }
  };

  const unsubscribe = vm.subscribe(render);
  return () => {
    clearTimeout(timer);
    unsubscribe();
  };
}
