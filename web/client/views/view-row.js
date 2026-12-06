import { icon } from "../icons.js";

// One flat list row, like the app's list views: icon, label, dim detail, and 24 px icon actions shown on hover.
// The whole row runs `onOpen`. The primary button inside it makes that reachable by keyboard.
export function viewRow({ icon: iconName, label, detail = "", title = "", onOpen = null, actions = [], className = "", selected = false, collapsible = false }) {
  const row = document.createElement("div");
  row.className = ["view-row", className, selected ? "selected" : ""].filter(Boolean).join(" ");
  if (title) row.title = title;
  const main = document.createElement(onOpen ? "button" : "div");
  main.className = "view-row-main";
  if (onOpen) main.type = "button";
  if (collapsible) main.append(icon("chevron-right", { className: "view-row-chevron" }));
  if (iconName) main.append(icon(iconName, { size: 14, className: "view-row-icon" }));
  main.append(span("view-row-label", label));
  if (detail) main.append(span("view-row-detail", detail));
  row.append(main);
  if (onOpen) {
    row.addEventListener("click", (event) => {
      if (event.target.closest?.(".view-row-actions")) return;
      void onOpen();
    });
  }
  if (actions.length) {
    const box = document.createElement("div");
    box.className = "view-row-actions";
    for (const action of actions) box.append(iconButton(action.icon, action.label, action.run));
    row.append(box);
  }
  return row;
}

export function iconButton(iconName, label, run) {
  const element = document.createElement("button");
  element.type = "button";
  element.className = "view-row-action";
  element.title = label;
  element.setAttribute("aria-label", label);
  element.append(icon(iconName));
  element.addEventListener("click", (event) => {
    event.stopPropagation();
    void run();
  });
  return element;
}

export function viewFooter(value) {
  const footer = document.createElement("div");
  footer.className = "view-footer";
  footer.textContent = value;
  return footer;
}

function span(className, value) {
  const element = document.createElement("span");
  element.className = className;
  element.textContent = String(value ?? "");
  return element;
}
