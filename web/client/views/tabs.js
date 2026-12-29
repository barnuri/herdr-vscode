import { fileIcon, icon } from "../icons.js";
import { chromeSettings, tabClass, tabSizeStyle } from "/shared/web-chrome-settings-core.js";
import { confirmAction } from "./dialog.js";

const DRAG_TYPE = "application/x-herdr-tab";

export function mountTabs(element, context) {
  let menu = null;
  let appliedClasses = [];
  const chrome = () => chromeSettings(context.host.settings.get);
  const closeMenu = () => {
    menu?.remove();
    menu = null;
  };
  // Closes `targets` (tabs). One confirm covers every tab with unsaved changes. Pinned tabs are never in a bulk close.
  const closeMany = async (targets) => {
    const dirty = targets.filter((tab) => context.tabs.isDirty(tab.id));
    if (dirty.length && !(await confirmAction({
      title: dirty.length === 1 ? "Close Tab" : "Close Tabs",
      message: `${dirty.length} tab(s) have unsaved changes. Close them and discard the changes?`,
      confirmLabel: "Close Without Saving",
      danger: true,
    }))) {
      return;
    }
    for (const tab of targets) {
      context.closeTab(tab.id);
    }
  };
  const openMenu = (event, tab, state) => {
    event.preventDefault();
    closeMenu();
    const index = state.tabs.findIndex((candidate) => candidate.id === tab.id);
    const unpinned = state.tabs.filter((candidate) => !candidate.pinned);
    const items = [
      ["Close", () => closeMany([tab])],
      ["Close Others", () => closeMany(unpinned.filter((candidate) => candidate.id !== tab.id))],
      ["Close to the Right", () => closeMany(state.tabs.slice(index + 1).filter((candidate) => !candidate.pinned))],
      ["Close All", () => closeMany(unpinned)],
      [tab.pinned ? "Unpin" : "Pin", () => context.tabs.setPinned(tab.id, !tab.pinned)],
    ];
    if (tab.preview) {
      items.push(["Keep Open", () => context.tabs.keepOpen(tab.id)]);
    }
    menu = document.createElement("div");
    menu.className = "tab-menu";
    menu.setAttribute("role", "menu");
    menu.style.cssText = `position:fixed;left:${event.clientX}px;top:${event.clientY}px;z-index:1000;display:flex;flex-direction:column;min-width:160px;padding:4px 0;background:var(--tab-active);border:1px solid var(--border);box-shadow:0 2px 8px rgba(0,0,0,.4)`;
    for (const [label, run] of items) {
      const entry = document.createElement("button");
      entry.setAttribute("role", "menuitem");
      entry.textContent = label;
      entry.style.cssText = "text-align:left;padding:6px 14px;min-height:28px";
      entry.addEventListener("click", () => {
        closeMenu();
        run();
      });
      menu.append(entry);
    }
    document.body.append(menu);
  };
  const onOutside = (event) => {
    if (menu && !menu.contains(event.target)) {
      closeMenu();
    }
  };
  const onKey = (event) => {
    if (event.key === "Escape") {
      closeMenu();
    }
  };
  document.addEventListener("pointerdown", onOutside);
  document.addEventListener("keydown", onKey);

  const render = (state) => {
    const settings = chrome();
    // tabs.preview off: a preview tab is kept open as soon as it appears, so no tab is ever a preview.
    if (!settings.tabsPreview && state.tabs.some((tab) => tab.preview)) {
      for (const tab of state.tabs) {
        if (tab.preview) context.tabs.keepOpen(tab.id);
      }
      return;
    }
    element.classList.remove(...appliedClasses);
    appliedClasses = tabClass(settings.tabsSizing, settings.tabsWrap);
    element.classList.add(...appliedClasses);
    element.style.flexWrap = settings.tabsWrap ? "wrap" : "";
    element.style.height = settings.tabsWrap ? "auto" : "";
    element.replaceChildren();
    for (const tab of state.tabs) {
      const item = document.createElement("div");
      const dirty = Boolean(state.dirty?.[tab.id]);
      item.className = `tab${tab.id === state.active ? " active" : ""}${dirty ? " dirty" : ""}${tab.pinned ? " pinned" : ""}${tab.preview ? " preview" : ""}`;
      item.setAttribute("role", "tab");
      item.setAttribute("aria-selected", String(tab.id === state.active));
      item.tabIndex = tab.id === state.active ? 0 : -1;
      Object.assign(item.style, tabSizeStyle(settings.tabsSizing));
      if (tab.preview) {
        item.style.fontStyle = "italic";
      }
      item.draggable = true;
      item.addEventListener("contextmenu", (event) => openMenu(event, tab, context.tabs.state));
      item.addEventListener("dragstart", (event) => {
        event.dataTransfer?.setData(DRAG_TYPE, tab.id);
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = "move";
        }
      });
      item.addEventListener("dragover", (event) => {
        if (event.dataTransfer?.types.includes(DRAG_TYPE)) {
          event.preventDefault();
        }
      });
      item.addEventListener("drop", (event) => {
        const id = event.dataTransfer?.getData(DRAG_TYPE);
        if (id) {
          event.preventDefault();
          context.tabs.move(id, context.tabs.state.tabs.findIndex((candidate) => candidate.id === tab.id));
        }
      });
      const select = document.createElement("button");
      select.className = "tab-select";
      select.tabIndex = -1;
      const label = document.createElement("span");
      label.textContent = tab.title;
      if (tab.rel || tab.path) {
        const file = fileIcon(tab.rel || tab.path);
        file.classList.add("tab-file-icon");
        select.append(file);
      }
      select.append(label);
      if (tab.pinned) {
        const pin = document.createElement("span");
        pin.className = "tab-pin";
        pin.textContent = "📌";
        pin.title = "Pinned";
        select.prepend(pin);
      }
      if (dirty) {
        const mark = document.createElement("span");
        mark.className = "tab-dirty";
        mark.textContent = "●";
        mark.title = "Unsaved changes";
        mark.style.marginLeft = "6px";
        select.append(mark);
      }
      select.title = tab.rel || tab.path;
      select.addEventListener("dblclick", () => context.tabs.keepOpen(tab.id));
      item.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          select.click();
        }
      });
      select.addEventListener("click", () => {
        context.tabs.activate(tab.id);
        context.openFile(tab);
      });
      const close = document.createElement("button");
      close.className = "tab-close";
      close.append(icon("x", { size: 12 }));
      close.title = `Close ${tab.title}`;
      close.setAttribute("aria-label", `Close ${tab.title}`);
      close.addEventListener("click", async (event) => {
        event.stopPropagation();
        if (context.tabs.isDirty(tab.id) && !(await confirmAction({
          title: `Close ${tab.title}`,
          message: "This tab has unsaved changes. Closing it discards them.",
          confirmLabel: "Close Without Saving",
          danger: true,
        }))) {
          return;
        }
        context.closeTab(tab.id);
      });
      // A pinned tab has no close button: unpin it from the menu first.
      item.append(select);
      if (!tab.pinned) {
        item.append(close);
      }
      element.append(item);
    }
  };
  const unsubscribe = context.tabs.subscribe(render);
  return () => {
    closeMenu();
    document.removeEventListener("pointerdown", onOutside);
    document.removeEventListener("keydown", onKey);
    unsubscribe?.();
  };
}
