import activity from "./activity.js";
import * as browser from "./browser.js";
import connection from "./connection.js";
import ci from "./ci.js";
import empty from "./empty.js";
import * as files from "./files.js";
import graph from "./graph.js";
import icons from "./icons.js";
import keyboard from "./keyboard.js";
import panel from "./panel.js";
import pending from "./pending.js";
import projects from "./projects.js";
import * as quickOpen from "./quick-open.js";
import running from "./running.js";
import scm from "./scm.js";
import scripts from "./scripts.js";
import * as search from "./search.js";
import status from "./status.js";
import * as tabs from "./tabs.js";
import titlebar from "./titlebar.js";
import updates from "./updates.js";
import * as workspace from "./workspace.js";

const rendererMount = (render) => async (element, ctx) => render({
  ...ctx,
  container: element,
  mount: (node) => element.replaceChildren(node),
});

const browserMount = (element, ctx) => {
  browser.browserView({ container: element, onTitle: ctx.onTitle });
  return () => element.replaceChildren();
};

const objectMount = (view) => (element, ctx) => view.mount(element, {
  host: ctx.host,
  repo: ctx.repo,
});
const hostMount = (view) => (element, ctx) => view.mount(element, ctx.host);
const moduleMount = (mount) => (element, ctx) => mount(element, ctx);

export const views = Object.freeze([
  { id: "activity", title: "Activity", icon: "▤", area: "activity", mount: (element, ctx) => activity.render({ ...ctx, container: element }) },
  { id: "changes", title: "Source Control", icon: "⑂", area: "activity", mount: objectMount(scm) },
  { id: "scm", title: "Source Control", icon: "⑂", area: "activity", mount: objectMount(scm) },
  { id: "ci", title: "CI / CD", icon: "◎", area: "activity", mount: objectMount(ci) },
  { id: "empty", title: "Welcome", icon: "□", area: "editor", mount: rendererMount(empty) },
  { id: "files", title: "Files", icon: "▤", area: "editor", mount: moduleMount(files.mountFiles) },
  { id: "graph", title: "Git History", icon: "⎇", area: "activity", mount: objectMount(graph) },
  { id: "history", title: "Git History", icon: "⎇", area: "activity", mount: objectMount(graph) },
  { id: "icons", title: "Icons", icon: "◇", area: "activity", mount: rendererMount(icons) },
  { id: "panel", title: "Panel", icon: "▥", area: "panel", mount: rendererMount(panel) },
  { id: "pending", title: "Pending Repos", icon: "!", area: "activity", mount: hostMount(pending) },
  { id: "projects", title: "Projects", icon: "P", area: "activity", mount: hostMount(projects) },
  { id: "quick-open", title: "Quick Open", icon: "⌕", area: "activity", mount: moduleMount(quickOpen.mountQuickOpen) },
  { id: "running", title: "Running", icon: "▶", area: "activity", mount: hostMount(running) },
  { id: "scripts", title: "NPM Scripts", icon: "npm", area: "activity", mount: hostMount(scripts) },
  { id: "search", title: "Search", icon: "⌕", area: "activity", mount: moduleMount(search.mountSearch) },
  { id: "status", title: "Status", icon: "●", area: "status", mount: rendererMount(status) },
  { id: "tabs", title: "Tabs", icon: "▭", area: "editor", mount: moduleMount(tabs.mountTabs) },
  { id: "titlebar", title: "Title Bar", icon: "⌕", area: "editor", mount: rendererMount(titlebar) },
  { id: "updates", title: "Updates", icon: "↑", area: "activity", mount: hostMount(updates) },
  { id: "workspace", title: "Explorer", icon: "▤", area: "activity", mount: moduleMount(workspace.mountWorkspace) },
  { id: "explorer", title: "Explorer", icon: "▤", area: "activity", mount: moduleMount(workspace.mountWorkspace) },
  { id: "browser", title: "Browser", icon: "◎", area: "editor", mount: browserMount },
  { id: "connection", title: "Connection", icon: "↻", area: "service", mount: moduleMount(connection.mount) },
  { id: "keyboard", title: "Terminal Keys", icon: "⌨", area: "service", mount: moduleMount(keyboard.mount) },
]);

export const viewById = (id) => views.find((view) => view.id === id) ?? null;
export const viewsForArea = (area) => views.filter((view) => view.area === area);
