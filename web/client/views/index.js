import { parseBrowserHandoff } from "/shared/browser-favorites-core.js";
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
import * as settings from "./settings.js";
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

// An ID that no favorite can have (favorite IDs are lowercase letters, digits and hyphens): the Browser
// opens a blank tab with its "no longer exists" notice. It stands for a favorite ID that is malformed.
const UNKNOWN_FAVORITE_ID = "!";
let pendingHandoff = null;

// Reads the Browser handoff `#view=browser&favorite=<id>` from a location hash and keeps it for the next
// Browser mount. A hash for another view, or without a favorite, keeps nothing. The shell calls this
// before it rewrites the fragment: setRoute drops the favorite.
export function captureBrowserHandoff(hash) {
  pendingHandoff = null;
  const text = String(hash ?? "");
  if (!/(?:^|#|&)view=browser(?:&|$)/u.test(text) || !/(?:^|#|&)favorite=/u.test(text)) { return; }
  const parsed = parseBrowserHandoff(text);
  pendingHandoff = parsed.ok ? parsed.favoriteId : UNKNOWN_FAVORITE_ID;
}

// The Browser mount takes the captured favorite ID once: a second call returns null.
export function takeBrowserHandoff() {
  const favoriteId = pendingHandoff;
  pendingHandoff = null;
  return favoriteId;
}

// The Browser sets its own class on the container (the editor body) and its disposer clears it: the mount
// restores the class so the next view in that body keeps its layout.
const browserMount = (element, ctx) => {
  const favoriteId = takeBrowserHandoff();
  const className = element.className;
  const disposeBrowser = browser.browserView({ container: element, favoriteId, onTitle: ctx.onTitle });
  // The favorite is consumed: the route goes back to plain #view=browser, so a reload does not open it again.
  if (favoriteId !== null) { ctx.setRoute?.("browser"); }
  return () => {
    disposeBrowser();
    element.className = className;
    element.replaceChildren();
  };
};

const objectMount = (view) => (element, ctx) => view.mount(element, {
  host: ctx.host,
  repo: ctx.repo,
});
// A host view gets the shell context as a third argument (the Settings editor uses its openFile).
const hostMount = (view) => (element, ctx) => view.mount(element, ctx.host, ctx);
const moduleMount = (mount) => (element, ctx) => mount(element, ctx);

export const views = Object.freeze([
  { id: "activity", title: "Activity", icon: "activity", area: "activity", mount: (element, ctx) => activity.render({ ...ctx, container: element }) },
  { id: "changes", title: "Source Control", icon: "source-control", area: "activity", mount: objectMount(scm) },
  { id: "scm", title: "Source Control", icon: "source-control", area: "activity", mount: objectMount(scm) },
  { id: "ci", title: "CI / CD", icon: "ci", area: "activity", mount: objectMount(ci) },
  { id: "empty", title: "Welcome", icon: "explorer", area: "editor", mount: rendererMount(empty) },
  { id: "files", title: "Files", icon: "explorer", area: "editor", mount: moduleMount(files.mountFiles) },
  { id: "graph", title: "Git History", icon: "git-history", area: "activity", mount: objectMount(graph) },
  { id: "history", title: "Git History", icon: "git-history", area: "activity", mount: objectMount(graph) },
  { id: "icons", title: "Icons", icon: "activity", area: "activity", mount: rendererMount(icons) },
  { id: "panel", title: "Panel", icon: "terminal", area: "panel", mount: rendererMount(panel) },
  { id: "pending", title: "Pending Repos", icon: "pending", area: "activity", mount: hostMount(pending) },
  { id: "projects", title: "Projects", icon: "projects", area: "activity", mount: hostMount(projects) },
  { id: "quick-open", title: "Quick Open", icon: "search", area: "activity", mount: moduleMount(quickOpen.mountQuickOpen) },
  { id: "running", title: "Running", icon: "running", area: "activity", mount: hostMount(running) },
  { id: "scripts", title: "NPM Scripts", icon: "npm-scripts", area: "activity", mount: hostMount(scripts) },
  { id: "search", title: "Search", icon: "search", area: "activity", mount: moduleMount(search.mountSearch) },
  { id: "settings", title: "Settings", icon: "settings", area: "editor", mount: hostMount(settings) },
  { id: "status", title: "Status", icon: "activity", area: "status", mount: rendererMount(status) },
  { id: "tabs", title: "Tabs", icon: "output", area: "editor", mount: moduleMount(tabs.mountTabs) },
  { id: "titlebar", title: "Title Bar", icon: "search", area: "editor", mount: rendererMount(titlebar) },
  { id: "updates", title: "Updates", icon: "updates", area: "activity", mount: hostMount(updates) },
  { id: "workspace", title: "Explorer", icon: "explorer", area: "activity", mount: moduleMount(workspace.mountWorkspace) },
  { id: "explorer", title: "Explorer", icon: "explorer", area: "activity", mount: moduleMount(workspace.mountWorkspace) },
  { id: "browser", title: "Browser", icon: "ci", area: "editor", mount: browserMount },
  { id: "connection", title: "Connection", icon: "refresh", area: "service", mount: moduleMount(connection.mount) },
  { id: "keyboard", title: "Terminal Keys", icon: "terminal", area: "service", mount: moduleMount(keyboard.mount) },
]);

export const viewById = (id) => views.find((view) => view.id === id) ?? null;
export const viewsForArea = (area) => views.filter((view) => view.area === area);
