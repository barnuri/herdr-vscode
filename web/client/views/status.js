import { statusModel } from "/shared/web-mods-core.js";
import { icon } from "../icons.js";

export default function renderStatus(context) {
  const model = statusModel(context.host);
  const bar = context.el("div", "web-status");
  const items = [
    ["folder", model.folder], ["branch", model.branch],
    ["sync", `${model.ahead ? `↑${model.ahead} ` : ""}${model.behind ? `↓${model.behind}` : ""}`.trim()],
    ["changes", model.changed ? `${model.changed} changed` : "clean"],
  ].filter(([, value]) => value);
  const itemIcons = { folder: "explorer", branch: "source-control", sync: "updates", changes: "git-history" };
  for (const [kind, value] of items) {
    const item = context.el("span", `status-item ${kind}`);
    item.append(icon(itemIcons[kind]), document.createTextNode(String(value)));
    bar.append(item);
  }
  if (context.status) {
    bar.append(context.el("span", "status-item error", context.status));
  }
  const problems = context.el("button", "status-action");
  problems.append(icon("problems"), document.createTextNode(`${model.errors}  ${model.warnings}`));
  problems.title = `${model.errors} errors, ${model.warnings} warnings`;
  problems.addEventListener("click", () => context.showPanel("problems"));
  const ports = context.el("button", "status-action");
  ports.append(icon("ports"), document.createTextNode(String(model.ports)));
  ports.title = `${model.ports} listening ports`;
  ports.addEventListener("click", () => context.showPanel("ports"));
  bar.append(problems, ports);
  context.mount(bar);
}
