import { browserView } from "./browser.js";

export const viewRegistry = new Map([
  ["browser", browserView],
]);

export const renderView = (name, context) => viewRegistry.get(name)?.(context) ?? null;
import { mountFiles } from "./files.js";
import { mountQuickOpen } from "./quick-open.js";
import { mountSearch } from "./search.js";
import { mountTabs } from "./tabs.js";
import { mountWorkspace } from "./workspace.js";

export const webViews = Object.freeze({
  explorer: { title: "Explorer", mount: mountWorkspace },
  search: { title: "Search", mount: mountSearch },
  quickOpen: { title: "Quick Open", mount: mountQuickOpen },
  files: { title: "File Preview", mount: mountFiles },
  tabs: { title: "Tabs", mount: mountTabs },
});

export function mountWebView(id, element, context) {
  element.replaceChildren();
  return webViews[id]?.mount(element, context) || null;
}
import scm from "./scm.js";
import graph from "./graph.js";
import ci from "./ci.js";

export const views = new Map([
  ["scm", scm],
  ["graph", graph],
  ["ci", ci],
]);
export { default as running } from "./running.js";
export { default as scripts } from "./scripts.js";
export { default as projects } from "./projects.js";
export { default as pending } from "./pending.js";
export { default as updates } from "./updates.js";
import status from "./status.js";
import titlebar from "./titlebar.js";
import panel from "./panel.js";
import activity from "./activity.js";
import icons from "./icons.js";
import empty from "./empty.js";

export const views = [
  { id: "status", icon: "●", title: "Status", render: status },
  { id: "titlebar", icon: "⌕", title: "Title Bar", render: titlebar },
  { id: "panel", icon: "▤", title: "Panel", render: panel },
  { id: "explorer", icon: "▤", title: "Explorer", render: (context) => activity.render(context, "explorer") },
  { id: "search", icon: "⌕", title: "Search", render: (context) => activity.render(context, "search") },
  { id: "scm", icon: "⑂", title: "Source Control", render: (context) => activity.render(context, "scm") },
  { id: "history", icon: "↺", title: "Git History", render: (context) => activity.render(context, "history") },
  { id: "ci", icon: "◎", title: "CI / CD", render: (context) => activity.render(context, "ci") },
  { id: "running", icon: "▶", title: "Running", render: (context) => activity.render(context, "running") },
  { id: "projects", icon: "▰", title: "Projects", render: (context) => activity.render(context, "projects") },
  { id: "spaces", icon: "▱", title: "Spaces", render: (context) => activity.render(context, "spaces") },
  { id: "agents", icon: "✦", title: "Agents", render: (context) => activity.render(context, "agents") },
  { id: "icons", icon: "◇", title: "Icons", render: icons },
  { id: "empty", icon: "□", title: "Welcome", render: empty },
];

export const viewById = (id) => views.find((view) => view.id === id) ?? null;
