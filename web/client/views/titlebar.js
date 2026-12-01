import { titlebarModel } from "/shared/web-mods-core.js";
import { icon } from "../icons.js";

export default function renderTitlebar(context) {
  const model = titlebarModel(context.host);
  const bar = context.el("div", "web-titlebar");
  const label = context.el("button", "titlebar-workspace", model.label);
  label.onclick = () => context.openView("explorer");
  const search = context.el("button", "titlebar-search");
  search.append(icon("search"), document.createTextNode(model.label));
  search.onclick = () => context.openView("search");
  const sidebar = context.el("button", "icon-button");
  sidebar.append(icon("split"));
  sidebar.title = "Toggle sidebar";
  sidebar.setAttribute("aria-label", "Toggle sidebar");
  sidebar.onclick = context.toggleSidebar;
  const panel = context.el("button", "icon-button");
  panel.append(icon("terminal"));
  panel.title = "Toggle panel";
  panel.setAttribute("aria-label", "Toggle panel");
  panel.onclick = context.togglePanel;
  bar.append(label, search, sidebar, panel);
  context.mount(bar);
}
