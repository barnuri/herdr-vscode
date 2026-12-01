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
