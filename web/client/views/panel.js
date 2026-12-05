import { PANEL_ITEMS, panelLayoutModel, panelModel, runWebAction } from "/shared/web-mods-core.js";
import { OUTPUT_CHANNELS, linesAfterClear } from "/shared/output-core.js";
import { icon } from "../icons.js";

// Output view state, kept for the page session: Follow scrolls to the newest line; Clear hides the lines
// logged so far, by remembering the last line of the channel at the time of Clear.
let outputFollow = true;
let outputCleared = null;

export default async function renderPanel(context) {
  const root = context.el("div", "web-panel-view");
  const tabs = context.el("div", "web-panel-tabs");
  const panelIcons = { problems: "problems", terminal: "terminal", ports: "ports", output: "output" };
  for (const item of PANEL_ITEMS) {
    const button = context.el("button", `web-panel-tab${context.shell.panelView === item.id ? " active" : ""}`);
    button.append(icon(panelIcons[item.id]), document.createTextNode(item.title));
    button.addEventListener("click", () => context.showPanel(item.id));
    tabs.append(button);
  }
  root.append(tabs);
  const body = context.el("div", "web-panel-content");
  let outputLines = null;
  if (context.shell.panelView === "terminal") {
    const layout = panelLayoutModel(context.host);
    const right = layout.terminalTabs.location === "right";
    context.terminalList.style.width = `${layout.terminalTabs.width}px`;
    context.terminalList.style.order = right ? "1" : "-1";
    context.terminalList.style.borderLeft = right ? "none" : "";
    context.terminalList.style.borderRight = right ? "1px solid var(--border)" : "";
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
      const follow = context.el("button", `output-follow${outputFollow ? " active" : ""}`, "Follow");
      follow.setAttribute("aria-pressed", String(outputFollow));
      follow.addEventListener("click", () => { outputFollow = !outputFollow; void renderPanel(context); });
      const clear = context.el("button", "output-clear", "Clear");
      clear.addEventListener("click", () => { outputCleared = { channel: model.outputChannel, line: model.output.at(-1) ?? null }; void renderPanel(context); });
      channels.append(follow, clear);
      body.append(channels);
      const cleared = outputCleared?.channel === model.outputChannel ? outputCleared.line : null;
      outputLines = context.el("pre", "output-lines", linesAfterClear(model.output, cleared).join("\n"));
      body.append(outputLines);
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
      const mappings = await context.host.proxy.list();
      for (const port of model.ports) {
        const row = context.el("div", "port-row");
        const details = context.el("span", "port-details", `${port.port} · ${port.cmd ?? "unknown"} (${port.pid ?? "?"})`);
        const actions = context.el("span", "port-actions");
        const direct = context.el("a", "port-action", "Open");
        direct.href = `http://localhost:${port.port}`;
        direct.target = "_blank";
        direct.rel = "noopener";
        const map = context.el("button", "port-action", "Map for phone");
        const mapping = mappings.find((candidate) => candidate.target === port.port);
        if (mapping) {
          const link = context.el("a", "port-phone-url", mapping.url);
          link.href = mapping.url;
          link.target = "_blank";
          link.rel = "noopener";
          details.append(link);
          map.textContent = "Close mapping";
          map.onclick = async () => {
            await context.host.proxy.close(mapping.port);
            await renderPanel(context);
          };
        } else {
          map.onclick = async () => {
            const opened = await context.host.proxy.open(port.port);
            await context.host.clipboard.write(opened.url);
            await renderPanel(context);
          };
        }
        actions.append(direct, map);
        row.append(details, actions);
        body.append(row);
      }
    }
  }
  root.append(body);
  context.mount(root);
  if (outputLines && outputFollow) { outputLines.scrollTop = outputLines.scrollHeight; }
}
