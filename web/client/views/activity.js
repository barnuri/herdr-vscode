import { activityModel } from "/shared/web-mods-core.js";

export const activityItems = [
  { id: "explorer", icon: "▤", title: "Explorer", subtitle: "Workspace files and roots" },
  { id: "search", icon: "⌕", title: "Search", subtitle: "Search the workspace" },
  { id: "scm", icon: "⑂", title: "Source Control", subtitle: "Changed files and Git state" },
  { id: "history", icon: "↺", title: "Git History", subtitle: "Repository commits" },
  { id: "ci", icon: "◎", title: "CI / CD", subtitle: "Pipeline status" },
  { id: "running", icon: "▶", title: "Running", subtitle: "Live agents and tasks" },
  { id: "projects", icon: "▰", title: "Projects", subtitle: "Open project folders" },
  { id: "spaces", icon: "▱", title: "Spaces", subtitle: "Herdr spaces and terminals" },
  { id: "agents", icon: "✦", title: "Agents", subtitle: "Agent sessions" },
];

export default {
  find: (id) => activityItems.find((entry) => entry.id === id) ?? null,
  render(context, id) {
    const model = activityModel(context.host);
    const entry = activityItems.find((item) => item.id === id) ?? activityItems[0];
    const body = context.el("div", "view-card");
    const badge = model.badges[id];
    body.append(context.el("strong", "view-heading", entry.title), context.el("p", "view-copy", entry.subtitle));
    if (badge) {
      body.append(context.el("span", `view-badge ${badge === "error" ? "error" : ""}`, String(badge)));
    }
    const open = context.el("button", "primary-action", `Open ${entry.title}`);
    open.onclick = () => context.openView(id);
    body.append(open);
    context.mount(body);
  },
};
