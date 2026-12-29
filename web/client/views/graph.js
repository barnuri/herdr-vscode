import { createVm } from "/shared/vm-graph.js";
import { commitFileDiff, commitFileDiffArgs } from "/shared/graph-core.js";
import { inlineDiff } from "../scm/view-core.js";
import { toDom } from "../scm/dom.js";
import { noteWhenSlow, skeletonRows } from "./shared-dom.js";

const element = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

export default {
  async mount(root, { host, repo }) {
    const vm = createVm(host, { repo });
    // The file of the selected commit whose diff is open: { hash, path, rows, binary, error } (rows null while it loads).
    /** @type {any} */
    let openFile = null;
    const toggleFile = async (hash, filePath) => {
      if (openFile?.hash === hash && openFile.path === filePath) {
        openFile = null;
        render();
        return;
      }
      const entry = { hash, path: filePath, rows: null, binary: false, error: "" };
      openFile = entry;
      render();
      try {
        const result = await host.exec("git", commitFileDiffArgs(hash, filePath), { cwd: vm.state.repo });
        if (result.code !== 0) {
          throw new Error((result.stderr || result.stdout || "git show failed").trim());
        }
        Object.assign(entry, commitFileDiff(result.stdout));
      } catch (error) {
        entry.error = error instanceof Error ? error.message : String(error);
        entry.rows = [];
      }
      if (openFile === entry) {
        render();
      }
    };
    const render = () => {
      const model = vm.rows(vm.state);
      const view = element("div", "graph-view");
      const header = element("div", "view-header");
      header.append(element("strong", "", `${model.repo} · ${model.commits.length} commits`));
      const search = element("input", "view-search");
      search.placeholder = "Search commits";
      search.value = model.query;
      search.oninput = () => vm.actions.setQuery(search.value);
      const all = element("button", "view-chip", model.all ? "All branches" : "Current branch");
      all.onclick = () => void vm.actions.toggleAll();
      const refresh = element("button", "", "⟳");
      refresh.title = "Refresh";
      refresh.onclick = () => void vm.actions.refresh();
      header.append(search, all, refresh);
      view.append(header);
      if (model.roots.length > 1) {
        const picker = element("div", "view-filters graph-roots");
        picker.setAttribute("role", "group");
        picker.setAttribute("aria-label", "Repository");
        for (const folder of model.roots) {
          const chip = element("button", `view-chip${folder.active ? " active" : ""}`, folder.name);
          chip.title = folder.path;
          chip.setAttribute("aria-pressed", String(folder.active));
          chip.onclick = () => void vm.actions.setRoot(folder.path);
          picker.append(chip);
        }
        view.append(picker);
      }
      if (model.error) view.append(element("div", "view-error", model.error));
      const body = element("div", "graph-body");
      const list = element("div", "graph-list");
      if (model.busy && !model.commits.length) {
        const skeleton = skeletonRows(8, "Loading Git History");
        list.append(skeleton);
        noteWhenSlow(skeleton, () => vm.actions.refresh());
      }
      for (const commit of model.commits) {
        const row = element("button", `graph-row${model.selected?.commit.hash === commit.hash ? " active" : ""}`);
        row.onclick = () => void vm.actions.select(commit.hash);
        row.append(element("span", "graph-lane", "●"), element("span", "graph-subject", commit.subject), ...commit.labels.map((label) => element("span", `graph-label graph-label-${label.kind}`, label.name)), element("span", "graph-author", commit.author), element("span", "graph-age", commit.age), element("code", "graph-sha", commit.short));
        list.append(row);
      }
      if (!model.busy && !model.commits.length) list.append(element("div", "view-empty", model.query ? "No commits match this search. Clear it to see the branch history." : "No commits yet. Make a commit, then refresh."));
      body.append(list);
      if (model.selected) {
        const detail = element("aside", "graph-detail");
        const close = element("button", "detail-close", "×");
        close.onclick = () => vm.actions.close();
        detail.append(close, element("h2", "", model.selected.commit.subject), element("code", "detail-sha", model.selected.commit.hash));
        if (model.selected.body) detail.append(element("p", "detail-message", model.selected.body.message), element("p", "detail-meta", `${model.selected.body.author} · ${model.selected.body.date}`));
        if (model.selected.error) detail.append(element("div", "view-error", model.selected.error));
        if (model.pending) {
          const ask = element("div", "graph-confirm");
          const yes = element("button", "primary", "Run");
          yes.onclick = () => void vm.actions.confirmTool();
          const no = element("button", "", "Cancel");
          no.onclick = () => vm.actions.cancelTool();
          ask.append(element("div", "view-error", model.pending.text), yes, no);
          detail.append(ask);
        }
        const name = element("input", "graph-tool-name");
        name.placeholder = "Name for Branch here or Tag here";
        name.value = model.toolName;
        name.oninput = () => vm.actions.setToolName(name.value);
        const tools = element("div", "graph-tools");
        for (const tool of model.tools) {
          const button = element("button", "graph-tool", tool.icon);
          button.title = tool.title;
          button.dataset.tool = tool.id;
          button.onclick = () => void vm.actions.tool(tool.id);
          tools.append(button);
        }
        detail.append(name, tools);
        if (model.compareBase) {
          const compare = element("div", "graph-compare");
          compare.append(element("div", "detail-meta", `Compare base: ${model.compareBase.short} ${model.compareBase.subject}`));
          if (model.canCompare) {
            const run = element("button", "", "Compare with this commit");
            run.onclick = () => void vm.actions.compareSelected();
            compare.append(run);
          }
          const clear = element("button", "", "Clear");
          clear.onclick = () => vm.actions.clearCompare();
          compare.append(clear);
          if (model.compare) {
            compare.append(element("div", "detail-meta", `${model.compare.files.length} files differ: ${model.compare.base.hash.slice(0, 8)} → ${model.compare.target.hash.slice(0, 8)}`));
            for (const file of model.compare.files) compare.append(element("div", "detail-file", `${file.status}  ${file.path}`));
          }
          detail.append(compare);
        }
        const hash = model.selected.commit.hash;
        if (openFile && openFile.hash !== hash) openFile = null;
        for (const file of model.selected.files) {
          const open = openFile?.path === file.path;
          const row = element("button", `detail-file detail-file-open${open ? " active" : ""}`, `${file.status}  ${file.path}`);
          row.title = `Show the changes of ${file.path}`;
          row.setAttribute("aria-expanded", String(open));
          row.onclick = () => void toggleFile(hash, file.path);
          detail.append(row);
          if (open) {
            if (!openFile.rows) detail.append(element("div", "view-empty", "Loading diff…"));
            else if (openFile.error) detail.append(element("div", "view-error", openFile.error));
            else if (openFile.binary) detail.append(element("div", "detail-meta", "Binary file not shown."));
            else if (!openFile.rows.length) detail.append(element("div", "detail-meta", "No textual changes."));
            else {
              const diff = element("div", "detail-diff");
              diff.append(toDom(inlineDiff(openFile.rows, [], file.path)));
              detail.append(diff);
            }
          }
        }
        if (model.selected.loading) detail.append(element("div", "view-empty", "Loading commit…"));
        body.append(detail);
      }
      view.append(body);
      root.replaceChildren(view);
    };
    const unsubscribe = vm.subscribe(render);
    render();
    await vm.refresh();
    return unsubscribe;
  },
};
