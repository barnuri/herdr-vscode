import { PANEL_ITEMS, panelModel, runWebAction } from "/shared/web-mods-core.js";
import { OUTPUT_CHANNELS } from "/shared/output-core.js";

export default async function renderPanel(context) {
  const root = context.el("div", "web-panel-view");
  const tabs = context.el("div", "web-panel-tabs");
  for (const item of PANEL_ITEMS) {
    const button = context.el("button", `web-panel-tab${context.shell.panelView === item.id ? " active" : ""}`, item.title);
    button.addEventListener("click", () => context.showPanel(item.id));
    tabs.append(button);
  }
  root.append(tabs);
  const body = context.el("div", "web-panel-content");
  if (context.shell.panelView === "terminal") {
    body.append(context.terminalElement, context.terminalList);
  } else {
    const model = await panelModel(context.host);
    if (context.shell.panelView === "output") {
      const channels = context.el("div", "output-channels");
      for (const [id, label] of OUTPUT_CHANNELS) {
        const button = context.el("button", `output-channel${model.outputChannel === id ? " active" : ""}`, label);
        button.addEventListener("click", async () => { await context.host.settings.set("panel", "outputChannel", id); context.showPanel("output"); });
        channels.append(button);
      }
      body.append(channels);
      body.append(context.el("pre", "output-lines", model.output.join("\n")));
    } else if (context.shell.panelView === "problems") {
      if (!model.problems.length) {
        body.append(context.el("p", "empty-copy", "No problems in the workspace."));
      }
      for (const problem of model.problems) {
        const row = context.el("button", `problem-row ${problem.level}`);
        row.append(context.el("strong", "", problem.text), context.el("span", "problem-root", problem.root?.name ?? problem.root?.path ?? ""));
        row.addEventListener("click", () => void runWebAction(context.host, { view: problem.view }));
        body.append(row);
      }
    } else {
      if (!model.ports.length) {
        body.append(context.el("p", "empty-copy", "No listening ports match the filter."));
      }
      for (const port of model.ports) {
        const row = context.el("a", "port-row", `${port.port} · ${port.cmd ?? "unknown"} (${port.pid ?? "?"})`);
        row.href = `http://localhost:${port.port}`;
        row.target = "_blank";
        row.rel = "noopener";
        body.append(row);
      }
    }
  }
  root.append(body);
  context.mount(root);
}
