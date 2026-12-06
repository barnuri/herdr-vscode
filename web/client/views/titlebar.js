import { titlebarModel } from "/shared/web-mods-core.js";
import { chromeSettings, windowTitleFor } from "/shared/web-chrome-settings-core.js";
import { icon } from "../icons.js";

const WORKSPACE_KEY = "herdr-vscode.workspace";

// The page title from window.title. The focused editor tab and the workspace fill the template variables.
function applyDocumentTitle(context) {
  const settings = chromeSettings(context.host.settings.get, navigator.platform?.startsWith("Mac") ? "macos" : null);
  const tab = context.tabs.state.tabs.find((candidate) => candidate.id === context.tabs.state.active) ?? null;
  const file = tab?.root?.path && tab.rel ? { root: tab.root.path, rel: tab.rel } : null;
  const dirtyKey = file && context.tabs.isDirty(tab.id) ? `${file.root}/${file.rel}` : undefined;
  const workspace = context.host.shared.get(WORKSPACE_KEY) ?? null;
  const title = windowTitleFor(settings, { workspace, file, dirtyKey });
  if (title) {
    document.title = title;
  } else if (document.title !== originalTitle) {
    document.title = originalTitle;
  }
}

let originalTitle = null;

export default function renderTitlebar(context) {
  originalTitle ??= document.title;
  const model = titlebarModel(context.host);
  const layoutControl = chromeSettings(context.host.settings.get).layoutControl;
  const bar = context.el("div", "web-titlebar");
  const label = context.el("button", "titlebar-workspace", model.label);
  label.onclick = () => context.openView("explorer");
  const search = context.el("button", "titlebar-search");
  search.append(icon("search", { size: 12 }), document.createTextNode(model.label));
  search.title = "Search files by name (⌘P)";
  search.setAttribute("aria-label", "Quick Open");
  search.onclick = () => context.command("goto");
  bar.append(label, search);
  if (layoutControl) {
    const sidebar = context.el("button", "icon-button");
    sidebar.append(icon("sidebar", { size: 15 }));
    sidebar.title = "Toggle sidebar";
    sidebar.setAttribute("aria-label", "Toggle sidebar");
    sidebar.onclick = context.toggleSidebar;
    const panel = context.el("button", "icon-button");
    panel.append(icon("panel", { size: 15 }));
    panel.title = "Toggle panel";
    panel.setAttribute("aria-label", "Toggle panel");
    panel.onclick = context.togglePanel;
    bar.append(sidebar, panel);
  }
  context.mount(bar);
  applyDocumentTitle(context);
  const unsubscribeTabs = context.tabs.subscribe(() => applyDocumentTitle(context));
  const unsubscribeWorkspace = context.host.shared.on(WORKSPACE_KEY, () => applyDocumentTitle(context));
  return () => {
    unsubscribeTabs?.();
    unsubscribeWorkspace?.();
  };
}
