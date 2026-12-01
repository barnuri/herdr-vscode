import { createVm } from "/shared/vm-ci.js";

const element = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const glyph = (kind) => ({ success: "✓", failure: "×", warning: "!", running: "●", queued: "○", canceled: "–", manual: "▶" })[kind] ?? "·";

export default {
  async mount(root, { host, repo }) {
    const vm = createVm(host, { repo });
    const render = () => {
      const model = vm.rows(vm.state);
      const view = element("div", "ci-view");
      const header = element("div", "view-header");
      header.append(element("strong", "", `${model.repo}${model.provider ? ` · ${model.provider.name}` : ""}`));
      const refresh = element("button", "", "⟳");
      refresh.title = "Refresh";
      refresh.onclick = () => void vm.actions.refresh();
      header.append(refresh);
      view.append(header);
      if (model.error) view.append(element("div", "view-error", model.error));
      if (model.detail) {
        const detail = element("div", "ci-detail");
        const back = element("button", "detail-back", "← Runs");
        back.onclick = () => vm.actions.back();
        detail.append(back, element("h2", "", model.detail.run.title ?? `#${model.detail.run.number}`), element("div", "run-meta", `${glyph(model.detail.run.kind)} ${model.detail.run.label} · #${model.detail.run.number} · ${model.detail.run.ref ?? ""}`));
        const open = element("button", "", "Open in browser");
        open.onclick = () => void vm.actions.openUrl(model.detail.run.url);
        detail.append(open);
        if (model.detail.error) detail.append(element("div", "view-error", model.detail.error));
        for (const stage of model.detail.jobs ?? []) {
          detail.append(element("h3", "job-stage", stage.stage));
          for (const job of stage.jobs) detail.append(element("button", `job-row ${job.kind}`, `${glyph(job.kind)} ${job.name} · ${duration(job.seconds)}`));
        }
        view.append(detail);
        root.replaceChildren(view);
        return;
      }
      const filters = element("div", "view-filters");
      for (const filter of model.filters) {
        const button = element("button", `view-chip${model.filter === filter.id ? " active" : ""}`, `${filter.label} ${filter.count}`);
        button.onclick = () => vm.actions.setFilter(filter.id);
        filters.append(button);
      }
      const mine = element("button", `view-chip${model.mine ? " active" : ""}`, model.mine ? model.branch ?? "Branch" : "All branches");
      mine.onclick = () => void vm.actions.toggleMine();
      filters.append(mine);
      view.append(filters);
      const list = element("div", "ci-runs");
      if (model.busy && !model.runs.length) list.append(element("div", "view-empty", "Loading…"));
      for (const run of model.runs) {
        const row = element("button", `ci-run ${run.kind}`);
        row.onclick = () => void vm.actions.select(run.id);
        row.append(element("span", "run-glyph", glyph(run.kind)), element("span", "run-title", run.title ?? `#${run.number}`), element("span", "run-meta", `#${run.number} · ${run.ref ?? ""} · ${run.kind === "running" ? run.elapsed : run.age}`));
        list.append(row);
      }
      if (!model.busy && !model.runs.length) list.append(element("div", "view-empty", "No runs."));
      view.append(list);
      root.replaceChildren(view);
    };
    const unsubscribe = vm.subscribe(render);
    render();
    await vm.refresh();
    return unsubscribe;
  },
};

function duration(seconds) {
  if (!Number.isFinite(seconds)) return "";
  const value = Math.round(seconds);
  return value < 60 ? `${value}s` : `${Math.floor(value / 60)}m ${value % 60}s`;
}
