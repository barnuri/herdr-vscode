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
