import { createVm } from "/shared/vm-ci.js";
import { noteWhenSlow, skeletonRows } from "./shared-dom.js";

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
      const run = element("button", "", "▶ Run");
      run.title = model.provider?.provider === "github" ? "Dispatch a workflow" : "Start a pipeline";
      run.onclick = () => void vm.actions.openDispatch();
      header.append(run, refresh);
      view.append(header);
      if (model.error) view.append(element("div", "view-error", model.error));
      if (model.notice) view.append(element("div", "view-notice", model.notice));
      if (model.dispatch) {
        const panel = element("div", "ci-dispatch");
        const ref = element("input", "ci-dispatch-ref");
        ref.placeholder = "Branch or tag";
        ref.value = model.dispatch.ref;
        ref.oninput = () => vm.actions.setDispatchRef(ref.value);
        panel.append(ref);
        if (model.provider?.provider === "github") {
          for (const workflow of model.dispatch.workflows) {
            const button = element("button", "ci-dispatch-workflow", `Run ${workflow.name}`);
            button.onclick = () => void vm.actions.dispatchRun(workflow.id);
            panel.append(button);
          }
          if (!model.dispatch.workflows.length) panel.append(element("div", "view-empty", "No active workflows."));
        } else {
          const start = element("button", "primary", "Start pipeline");
          start.onclick = () => void vm.actions.dispatchRun();
          panel.append(start);
        }
        const close = element("button", "", "Cancel");
        close.onclick = () => vm.actions.closeDispatch();
        panel.append(close);
        view.append(panel);
      }
      if (model.detail) {
        const detail = element("div", "ci-detail");
        const back = element("button", "detail-back", "← Runs");
        back.onclick = () => vm.actions.back();
        detail.append(back, element("h2", "", model.detail.run.title ?? `#${model.detail.run.number}`), element("div", "run-meta", `${glyph(model.detail.run.kind)} ${model.detail.run.label} · #${model.detail.run.number} · ${model.detail.run.ref ?? ""}`));
        const open = element("button", "", "Open in browser");
        open.onclick = () => void vm.actions.openUrl(model.detail.run.url);
        detail.append(open);
        if (model.detail.canRetry) {
          const retry = element("button", "ci-retry", model.detail.run.kind === "success" ? "Re-run" : "Retry failed");
          retry.onclick = () => void vm.actions.retry();
          detail.append(retry);
        }
        if (model.detail.canCancel) {
          const cancel = element("button", "ci-cancel", "Cancel run");
          cancel.onclick = () => void vm.actions.cancel();
          detail.append(cancel);
        }
        if (model.detail.error) detail.append(element("div", "view-error", model.detail.error));
        for (const stage of model.detail.jobs ?? []) {
          detail.append(element("h3", "job-stage", stage.stage));
          for (const job of stage.jobs) detail.append(element("button", `job-row ${job.kind}`, `${glyph(job.kind)} ${job.name} · ${duration(job.seconds)}`));
        }
        if (model.detail.artifacts?.length) {
          detail.append(element("h3", "job-stage", "Artifacts"));
          for (const artifact of model.detail.artifacts) {
            const link = element("button", "job-row artifact", `${artifact.name}${artifact.size ? ` · ${bytes(artifact.size)}` : ""}${artifact.expired ? " · expired" : ""}`);
            link.onclick = () => void vm.actions.openUrl(artifact.url);
            detail.append(link);
          }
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
      const mine = element("button", `view-chip${model.mine ? " active" : ""}`, model.mine ? `Branch: ${model.branch ?? "none"}` : "All branches");
      mine.title = "Show runs of the current branch only, or of every branch";
      mine.onclick = () => void vm.actions.toggleMine();
      const onlyMe = element("button", `view-chip${model.onlyMe ? " active" : ""}`, model.onlyMe ? `Mine${model.user ? `: ${model.user}` : ""}` : "Everyone");
      onlyMe.title = "Show only the runs you started, or everyone's";
      onlyMe.onclick = () => void vm.actions.toggleOnlyMe();
      filters.append(mine, onlyMe);
      view.append(filters);
      const list = element("div", "ci-runs");
      if (model.busy && !model.runs.length) {
        const skeleton = skeletonRows(6, "Loading CI runs");
        list.append(skeleton);
        noteWhenSlow(skeleton, () => vm.actions.refresh());
      }
      for (const run of model.runs) {
        const row = element("button", `ci-run ${run.kind}`);
        row.onclick = () => void vm.actions.select(run.id);
        row.append(element("span", "run-glyph", glyph(run.kind)), element("span", "run-title", run.title ?? `#${run.number}`), element("span", "run-meta", `#${run.number} · ${run.ref ?? ""} · ${run.kind === "running" ? run.elapsed : run.age}`));
        list.append(row);
      }
      if (!model.busy && !model.runs.length) list.append(element("div", "view-empty", "No runs match this filter. Widen the filter, or turn off Mine to see everyone's runs."));
      view.append(list);
      root.replaceChildren(view);
    };
    const unsubscribe = vm.subscribe(render);
    render();
    await vm.refresh();
    return unsubscribe;
  },
};

function bytes(size) {
  return size < 1024 ? `${size} B` : size < 1048576 ? `${(size / 1024).toFixed(1)} KB` : `${(size / 1048576).toFixed(1)} MB`;
}

function duration(seconds) {
  if (!Number.isFinite(seconds)) return "";
  const value = Math.round(seconds);
  return value < 60 ? `${value}s` : `${Math.floor(value / 60)}m ${value % 60}s`;
}
