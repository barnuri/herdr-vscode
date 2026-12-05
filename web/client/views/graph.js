import { createVm } from "/shared/vm-graph.js";

const element = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

export default {
  async mount(root, { host, repo }) {
    const vm = createVm(host, { repo });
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
      if (model.error) view.append(element("div", "view-error", model.error));
      const body = element("div", "graph-body");
      const list = element("div", "graph-list");
      if (model.busy && !model.commits.length) list.append(element("div", "view-empty", "Loading…"));
      for (const commit of model.commits) {
        const row = element("button", `graph-row${model.selected?.commit.hash === commit.hash ? " active" : ""}`);
        row.onclick = () => void vm.actions.select(commit.hash);
        row.append(element("span", "graph-lane", "●"), element("span", "graph-subject", commit.subject), ...commit.labels.map((label) => element("span", `graph-label graph-label-${label.kind}`, label.name)), element("span", "graph-author", commit.author), element("span", "graph-age", commit.age), element("code", "graph-sha", commit.short));
        list.append(row);
      }
      if (!model.busy && !model.commits.length) list.append(element("div", "view-empty", "No commits match the search."));
      body.append(list);
      if (model.selected) {
        const detail = element("aside", "graph-detail");
        const close = element("button", "detail-close", "×");
        close.onclick = () => vm.actions.close();
        detail.append(close, element("h2", "", model.selected.commit.subject), element("code", "detail-sha", model.selected.commit.hash));
        if (model.selected.body) detail.append(element("p", "detail-message", model.selected.body.message), element("p", "detail-meta", `${model.selected.body.author} · ${model.selected.body.date}`));
        if (model.selected.error) detail.append(element("div", "view-error", model.selected.error));
        for (const file of model.selected.files) detail.append(element("div", "detail-file", `${file.status}  ${file.path}`));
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
