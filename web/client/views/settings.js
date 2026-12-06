import { SETTINGS, settingId } from "/shared/settings-schema.js";
import { effectiveValue, filterSettings, formatValue, groupBySection, isModified, parseValue, settingTitle } from "/shared/settings-editor-core.js";
import { WEB_APP_ONLY } from "/shared/web-settings-coverage.js";
import { icon as svgIcon } from "../icons.js";
import { text } from "./shared-dom.js";

export const id = "settings";
export const title = "Settings";
export const icon = "settings";

// The server shares the real settings.json path under this key (web/server/host-node.js).
export const SETTINGS_PATH_KEY = "herdr-vscode.settingsPath";

// The shell's openFile hook (host.openFile) opens only a path inside the repo root, or the settings.json file.
// Any other absolute path, a relative path, or a path with "." or ".." segments is refused.
export function canOpenHostPath(file, { root, settingsPath }) {
  if (typeof file !== "string" || !file.startsWith("/") || file.split("/").some((part) => part === "." || part === "..")) {
    return false;
  }
  if (typeof settingsPath === "string" && settingsPath !== "" && file === settingsPath) {
    return true;
  }
  const base = typeof root === "string" ? root.replace(/\/+$/u, "") : "";
  return base !== "" && file.startsWith(`${base}/`);
}

const FORM_SETTINGS = SETTINGS.filter((spec) => !spec.hidden);

// The stored values as { section: { key: value } }, read through the host so a server push shows up.
const storedValues = (host) => {
  /** @type {Record<string, Record<string, unknown>>} */
  const values = {};
  for (const spec of SETTINGS) {
    const stored = host.settings.get(spec.section, spec.key, undefined);
    if (stored !== undefined) {
      values[spec.section] = { ...values[spec.section], [spec.key]: stored };
    }
  }
  return values;
};

function control(spec, value, save) {
  if (spec.type === "boolean") {
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = Boolean(value);
    input.addEventListener("change", () => save(input.checked));
    return input;
  }
  if (spec.type === "enum") {
    const select = document.createElement("select");
    for (const option of spec.enum ?? []) {
      select.append(new Option(option, option, false, option === value));
    }
    select.addEventListener("change", () => save(select.value));
    return select;
  }
  const input = document.createElement("input");
  input.className = "view-input";
  input.type = spec.type === "number" ? "number" : "text";
  if (spec.type === "number") {
    for (const [attribute, bound] of [["min", spec.min], ["max", spec.max], ["step", spec.step]]) {
      if (bound !== undefined) input.setAttribute(attribute, String(bound));
    }
  }
  input.value = formatValue(spec, value);
  input.addEventListener("change", () => {
    const parsed = parseValue(spec, input.value);
    if (parsed.error) {
      save(undefined, parsed.error);
    } else {
      save(parsed.reset ? undefined : parsed.value);
    }
  });
  return input;
}

export function mount(root, host, context = {}) {
  root.classList.add("mod-view");
  let query = "";
  let disposed = false;
  // The form's own writes redraw their row, so the change listener skips them.
  let writing = 0;
  // The stored values at the last draw (JSON text).
  let drawn = "";

  root.classList.add("settings-view");
  const header = document.createElement("div");
  header.className = "view-header settings-header";
  const search = document.createElement("input");
  search.className = "view-search";
  search.type = "search";
  search.placeholder = "Search settings (@modified shows changed ones)";
  search.setAttribute("aria-label", "Search settings");
  search.addEventListener("input", () => {
    query = search.value;
    drawList();
  });
  const openJson = document.createElement("button");
  openJson.type = "button";
  openJson.className = "view-chip";
  openJson.dataset.action = "open-settings-json";
  openJson.append(svgIcon("file-code", { size: 16 }));
  openJson.title = "Edit the settings file in an editor tab";
  openJson.setAttribute("aria-label", "Open settings.json");
  const jsonError = text("small", "", "view-error");
  jsonError.hidden = true;
  openJson.addEventListener("click", () => {
    const file = host.shared.get(SETTINGS_PATH_KEY);
    jsonError.hidden = typeof file === "string" && typeof context.openFile === "function";
    if (jsonError.hidden) {
      context.openFile({ path: file, title: "settings.json", preview: false });
    } else {
      jsonError.textContent = "The settings file path is not known yet.";
    }
  });
  header.append(text("strong", "Settings"), search, openJson, jsonError);
  const list = document.createElement("div");
  list.className = "view-list";
  list.style.flex = "1";
  list.style.minWidth = "0";
  // The TOC lists the sections shown and scrolls to a section's heading. It is hidden under 720 px.
  const toc = document.createElement("nav");
  toc.setAttribute("aria-label", "Settings sections");
  toc.className = "setting-toc";
  toc.style.cssText = "flex: 0 0 180px; position: sticky; top: 0; align-self: flex-start; flex-direction: column; gap: 2px; padding: 6px 10px; max-height: 100vh; overflow-y: auto;";
  const narrow = matchMedia("(max-width: 720px)");
  const fitToc = () => { toc.hidden = narrow.matches; toc.style.display = narrow.matches ? "none" : "flex"; };
  narrow.addEventListener("change", fitToc);
  fitToc();
  const body = document.createElement("div");
  body.style.cssText = "display: flex; align-items: flex-start; flex: 1; min-height: 0;";
  body.append(toc, list);
  root.replaceChildren(header, body);

  function drawRow(spec) {
    const row = document.createElement("article");
    row.className = "view-card setting-row";
    row.dataset.setting = settingId(spec);
    const values = storedValues(host);
    const modified = isModified(values, spec);
    const message = text("small", "", "view-error");
    message.hidden = true;
    const save = async (value, error = null) => {
      if (error) {
        message.textContent = error;
        message.hidden = false;
        return;
      }
      writing++;
      try {
        await host.settings.set(spec.section, spec.key, value);
        drawn = JSON.stringify(storedValues(host));
        if (!disposed) row.replaceWith(drawRow(spec));
      } catch (failure) {
        message.textContent = String(failure?.message ?? failure);
        message.hidden = false;
      } finally {
        writing--;
      }
    };
    const label = document.createElement("label");
    label.append(text("strong", `${settingTitle(spec)}${modified ? " (modified)" : ""}`), text("small", settingId(spec), "muted"));
    row.append(label, text("p", spec.description, "muted"));
    if (spec.applied === false) row.append(text("small", "Not applied", "muted"));
    if (WEB_APP_ONLY.has(settingId(spec))) row.append(text("small", "App only: the web does not apply this setting", "muted"));
    const field = control(spec, effectiveValue(values, spec), save);
    field.setAttribute("aria-label", settingId(spec));
    field.classList.add("setting-control");
    row.append(field);
    if (modified) {
      const reset = document.createElement("button");
      reset.type = "button";
      reset.className = "setting-reset";
      reset.title = "Reset setting";
      reset.setAttribute("aria-label", `Reset ${settingId(spec)}`);
      reset.append(svgIcon("discard", { size: 16 }));
      reset.addEventListener("click", () => void save(undefined));
      row.append(reset);
    }
    row.append(message);
    return row;
  }

  function drawList() {
    const found = filterSettings(query, storedValues(host), FORM_SETTINGS);
    if (found.length === 0) {
      toc.replaceChildren();
      list.replaceChildren(text("div", "No settings match.", "view-empty"));
      return;
    }
    const groups = groupBySection(found);
    const headings = groups.map((group) => {
      const heading = text("h3", group.title);
      heading.id = `setting-section-${group.section}`;
      return heading;
    });
    toc.replaceChildren(...groups.map((group, index) => {
      const entry = document.createElement("button");
      entry.type = "button";
      entry.className = "view-chip";
      entry.dataset.section = group.section;
      entry.style.cssText = "justify-content: flex-start; text-align: left; min-height: 24px;";
      entry.textContent = `${group.title} (${group.specs.length})`;
      entry.addEventListener("click", () => headings[index].scrollIntoView({ block: "start" }));
      return entry;
    }));
    list.replaceChildren(...groups.flatMap((group, index) => [headings[index], ...group.specs.map(drawRow)]));
  }

  // The settings file changed on disk (an edit saved in the settings.json tab, or another writer): redraw when a stored value differs from the last draw.
  const drawIfChanged = () => {
    const now = JSON.stringify(storedValues(host));
    if (now !== drawn) {
      drawn = now;
      drawList();
    }
  };
  let unsubscribe = () => {};
  void host.settings.whenReady().then(() => {
    if (disposed) return;
    drawn = JSON.stringify(storedValues(host));
    drawList();
    unsubscribe = host.settings.on(() => {
      if (!disposed && writing === 0) drawIfChanged();
    });
  });
  return () => {
    disposed = true;
    unsubscribe();
    narrow.removeEventListener("change", fitToc);
    root.replaceChildren();
  };
}

export default { id, title, icon, mount };
