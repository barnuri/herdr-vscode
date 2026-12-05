import { activityModel } from "/shared/web-mods-core.js";

// Activity bar and view id to the svg file from mods/herdr-vscode-icons/ui (the app's icon for that view).
export const ACTIVITY_ICONS = Object.freeze({
  explorer: "files",
  search: "search",
  scm: "source-control",
  changes: "source-control",
  history: "history",
  graph: "history",
  ci: "ci",
  running: "play",
  projects: "folder",
  spaces: "layers",
  agents: "bot",
  browser: "globe",
  chat: "sparkles",
  scripts: "terminal",
  pending: "git-commit",
  updates: "download",
  settings: "gear",
});

export const activityItems = [
  { id: "explorer", icon: "files", title: "Explorer", subtitle: "Workspace files and roots" },
  { id: "search", icon: "search", title: "Search", subtitle: "Search the workspace" },
  { id: "scm", icon: "source-control", title: "Source Control", subtitle: "Changed files and Git state" },
  { id: "history", icon: "history", title: "Git History", subtitle: "Repository commits" },
  { id: "ci", icon: "ci", title: "CI / CD", subtitle: "Pipeline status" },
  { id: "running", icon: "play", title: "Running", subtitle: "Live agents and tasks" },
  { id: "projects", icon: "folder", title: "Projects", subtitle: "Open project folders" },
  { id: "spaces", icon: "layers", title: "Spaces", subtitle: "Herdr spaces and terminals" },
  { id: "agents", icon: "bot", title: "Agents", subtitle: "Agent sessions" },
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
