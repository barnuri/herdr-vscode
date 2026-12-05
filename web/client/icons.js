import { iconFor, resolveIconTheme } from "/shared/icons-core.js";
import { UI_ICONS } from "./ui-icons.js";

// App and registry names that have no svg of their own, mapped to the svg file the app uses for them.
const ICON_ALIASES = Object.freeze({
  explorer: "files",
  "git-history": "history",
  running: "play",
  projects: "folder",
  "npm-scripts": "terminal",
  pending: "git-commit",
  updates: "download",
  settings: "gear",
});

const paths = Object.freeze({
  explorer: "M2.5 2.5h4l1.2 1.5h5.8v8.5h-11z M2.5 5.5h11",
  search: "M10.8 10.8 14 14 M11.5 6.8a4.7 4.7 0 1 1-9.4 0 4.7 4.7 0 0 1 9.4 0",
  "source-control": "M4 2.5v8 M4 10.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4 M4 4.5h3.5a3 3 0 0 1 3 3v1 M10.5 8.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4",
  "git-history": "M4 2.5v7 M4 9.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4 M4 4h3.5l2.8 2.8v2.7 M12.5 2.5v4h-4 M12.5 2.5a6 6 0 0 0-8-0.8",
  ci: "M8 1.8 13.2 5v6L8 14.2 2.8 11V5z M5.2 8.1l1.7 1.7 3.9-4",
  running: "M4 2.7v10.6l9-5.3z",
  "npm-scripts": "M2 5h12v6H8v2h3v1H5v-1h3v-2H2z M4 7v2m2-2v2m2-2v2m2-2v2m2-2v2",
  projects: "M2.5 2.5h4l1.2 1.5h5.8v8.5h-11z M6.5 8.5h5 M9 6v5",
  pending: "M8 1.8 14.3 13H1.7z M8 5v4 M8 11.2v.2",
  updates: "M8 13.5v-9 M4.5 8 8 4.5 11.5 8 M3 13.5h10",
  activity: "M2 12.5h2.5L6.2 5l3 7 2.2-4 1.4 4.5H14",
  "chevron-right": "M6 3.5 10.5 8 6 12.5",
  "chevron-down": "M3.5 6 8 10.5 12.5 6",
  file: "M4 1.8h5l3 3v9.4H4z M9 1.8v3h3",
  folder: "M2.5 3.5h4l1.2 1.5h5.8v7.5h-11z",
  plus: "M8 3v10 M3 8h10",
  close: "M4 4l8 8 M12 4l-8 8",
  split: "M2.5 2.5h11v11h-11z M8 2.5v11",
  terminal: "M2.5 3h11v10h-11z M5 6l2 2-2 2 M8.5 10h3",
  problems: "M8 2 14 13H2z M8 6v3 M8 11.2v.2",
  ports: "M5 2.5h6v3H5z M3 7.5h10v6H3z M6 5.5v2 M10 5.5v2 M6 10.5h4",
  output: "M2.5 3.5h11v9h-11z M4.5 6.5h7 M4.5 9h5",
  settings: "M6.7 2.2h2.6l.5 1.5 1.3.8 1.6-.4 1.3 2.2-1.1 1.2v1.6l1.1 1.2-1.3 2.2-1.6-.4-1.3.8-.5 1.5H6.7l-.5-1.5-1.3-.8-1.6.4L2 10.3l1.1-1.2V7.5L2 6.3l1.3-2.2 1.6.4 1.3-.8z M10.2 8a2.2 2.2 0 1 1-4.4 0 2.2 2.2 0 0 1 4.4 0",
  refresh: "M13.2 5.5V2.8l-1.5 1.5A5.5 5.5 0 1 0 13.4 9 M13.2 2.8h-3",
  upload: "M8 2.5v8 M4.8 5.7 8 2.5l3.2 3.2 M3 10.5v3h10v-3",
  interrupt: "M4 3.5h8 M4 8h8 M4 12.5h8",
  "key-up": "M8 12V4 M5 7l3-3 3 3",
  "key-down": "M8 4v8 M5 9l3 3 3-3",
  "key-left": "M12 8H4 M7 5 4 8l3 3",
  "key-right": "M4 8h8 M9 5l3 3-3 3",
  "key-escape": "M12.5 5.5a5 5 0 1 0 .2 4.7 M12.5 2.5v3h-3",
  "key-control": "M12.5 6 8 3 3.5 6 M8 3v10",
  "key-tab": "M2.5 4.5h3v7h-3 M5.5 8h8 M10.5 5l3 3-3 3",
  "key-paste": "M5.5 3.5h5l1 1v9h-7v-10z M6.5 3.5v2h3v-2 M7 8h3 M7 10.5h3",
  "key-photo": "M2.5 4.5h3l1-1.5h3l1 1.5h3v9h-11z M10.5 9a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0",
  "key-camera": "M2.5 5h3l1-1.5h3l1 1.5h3v8.5h-11z M10.5 9.2a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0",
});

export function icon(name, options = {}) {
  const uiName = uiIconName(name);
  return uiName ? uiIcon(uiName, options) : pathIcon(name, options);
}

// The svg file from mods/herdr-vscode-icons/ui, the same drawing the app uses. Null when no file matches.
export function uiIconName(name) {
  if (Object.hasOwn(UI_ICONS, name)) return name;
  const alias = Object.hasOwn(ICON_ALIASES, name) ? ICON_ALIASES[name] : null;
  return alias && Object.hasOwn(UI_ICONS, alias) ? alias : null;
}

function uiIcon(name, { size = 16, className = "icon", label = "" } = {}) {
  const template = document.createElement("template");
  template.innerHTML = UI_ICONS[name];
  const svg = template.content.firstElementChild;
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("class", className);
  if (label) {
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", label);
  } else {
    svg.setAttribute("aria-hidden", "true");
  }
  return svg;
}

function pathIcon(name, { size = 16, className = "icon", label = "" } = {}) {
  const path = paths[name];
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.35");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("class", className);
  if (label) {
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", label);
  } else {
    svg.setAttribute("aria-hidden", "true");
  }
  if (!path) {
    throw new Error(`Unknown icon: ${name}`);
  }
  const shape = document.createElementNS("http://www.w3.org/2000/svg", "path");
  shape.setAttribute("d", path);
  svg.append(shape);
  return svg;
}

export function iconButton(name, label, options = {}) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = options.className ?? "icon-button";
  button.title = label;
  button.setAttribute("aria-label", label);
  button.append(icon(name, { size: options.size ?? 16 }));
  return button;
}

let fileIconTablePromise;
let iconThemeSource = () => "vscode-icons";

// shell.js passes the live icons.theme setting; a plain theme draws the outline glyph instead of the table icon.
export function setIconThemeSource(read) {
  iconThemeSource = read;
}

function loadFileIconTable() {
  fileIconTablePromise ??= fetch("/mods/herdr-vscode-icons/icons.json")
    .then((response) => response.ok ? response.json() : null)
    .catch(() => null);
  return fileIconTablePromise;
}

export function fileIcon(path, options = {}) {
  if (resolveIconTheme(iconThemeSource()) === "plain") {
    return icon(options.dir ? "folder" : "file", { size: 16, className: "file-icon" });
  }
  const image = document.createElement("img");
  image.className = "file-icon";
  image.alt = "";
  image.loading = "lazy";
  image.width = 16;
  image.height = 16;
  void loadFileIconTable().then((table) => {
    const resolved = iconFor(table, path, { ...options, light: document.documentElement.dataset.theme === "light" });
    if (resolved) {
      image.src = `/${resolved}`;
    }
  });
  return image;
}

export function resetFileIconTableForTests() {
  fileIconTablePromise = undefined;
}
