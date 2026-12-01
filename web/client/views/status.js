import { statusModel } from "/shared/web-mods-core.js";

export default function renderStatus(context) {
  const model = statusModel(context.host);
  const bar = context.el("div", "web-status");
  const items = [
    ["folder", model.folder], ["branch", model.branch],
    ["sync", `${model.ahead ? `↑${model.ahead} ` : ""}${model.behind ? `↓${model.behind}` : ""}`.trim()],
    ["changes", model.changed ? `${model.changed} changed` : "clean"],
  ].filter(([, value]) => value);
  for (const [kind, value] of items) {
    bar.append(context.el("span", `status-item ${kind}`, String(value)));
  }
  if (context.status) {
    bar.append(context.el("span", "status-item error", context.status));
  }
  const problems = context.el("button", "status-action", `× ${model.errors}  ⚠ ${model.warnings}`);
  problems.addEventListener("click", () => context.showPanel("problems"));
  const ports = context.el("button", "status-action", `${model.ports} ports`);
  ports.addEventListener("click", () => context.showPanel("ports"));
  bar.append(problems, ports);
  context.mount(bar);
}
