// The Settings editor (VS Code's Settings UI) in an editor tab: a search box, sections from
// shared/settings-schema.js, and a control per setting that writes settings.json at once.
import { div } from "gpui-kit";
import { v_flex, h_flex, Input, InputState, ScrollHandle } from "gpui-base";
import { theme, exec, readTextFile, writeTextFile, checking, fonts } from "herdr";
import { SETTINGS, settingId } from "./settings-schema.js";
import { filterSettings, groupBySection, isModified, effectiveValue, parseValue, formatValue, settingTitle, MODIFIED_FILTER, workspaceSettingContexts, workspaceOverrides, fontSuggestions } from "./settings-editor-core.js";
import { allSettings, exportUserSettings, importUserSettings, setSetting, setSettings, settingsDir, settingsPath, SETTINGS_BACKUP_FILE, whenSettings, loadSettings, featureEnabled, workspaceSettings } from "./settings.js";
import { baseName, parentOf } from "./ws-core.js";
import { showInViewer } from "./tabs.js";
import { Icon, IconButton, TEXT } from "./ui.js";
import { logError, toast } from "./log.js";
import { partialSettingsSync } from "./blocked-features.js";
import { partialFeatureWiring } from "./partial-feature-core.js";

export function applyFutureSettingsSync(action) {
  const prepared = partialFeatureWiring("ST-05", partialSettingsSync());
  return prepared.apply ? prepared.apply(action) : false;
}

const SYNC_MS = 500;
// The search box is mounted on the first render, after init: focus again once it exists.
const QUERY_FOCUS_RETRY_MS = 300;
const TOC_WIDTH = 170;
const CONTENT_MAX_WIDTH = 760;
const FIELD_WIDTH = 320;
const MODIFIED_BAR_PX = 2;
const MKDIR_TIMEOUT_MS = 5000;
const SETTINGS_FILE = "settings.json";
const TEXT_TYPES = ["number", "string", "array", "object"];
// editor.fontFamily takes an installed font name, so its field lists the installed fonts as suggestions.
const isFontField = (/** @type {SettingSpec} */ spec) => spec.section === "editor" && spec.key === "fontFamily";

/** @typedef {import("./settings-schema.js").SettingSpec} SettingSpec */

// Opens ~/.config/herdr-vscode/settings.json in the file editor, made first when missing.
export async function openSettingsJson() {
  const text = await readTextFile(settingsPath()).catch(/** @returns {null} */ () => null);
  if (text === null) {
    try {
      await exec("mkdir", ["-p", settingsDir()], { timeout: MKDIR_TIMEOUT_MS });
      await writeTextFile(settingsPath(), "{}\n", null);
    } catch (error) {
      logError("herdr-vscode-activity", "could not create settings.json", String(/** @type {Error} */ (error)?.message ?? error));
    }
  }
  showInViewer("herdr-vscode-files", { root: settingsDir(), on: null, rel: SETTINGS_FILE, edit: true }, SETTINGS_FILE);
}

export async function exportSettingsJson() {
  const error = await exportUserSettings();
  if (error) {
    return logError("herdr-vscode-activity", "could not export settings", error);
  }
  showInViewer("herdr-vscode-files", { root: settingsDir(), on: null, rel: SETTINGS_BACKUP_FILE, edit: true }, SETTINGS_BACKUP_FILE);
}

export async function importSettingsJson() {
  const error = await importUserSettings();
  if (error) {
    logError("herdr-vscode-activity", "could not import settings", error);
  }
}

async function syncSettings(direction) {
  if (!featureEnabled("settingsSync")) {
    return;
  }
  const repo = String(allSettings().settingsSync?.repo ?? "").trim();
  if (!repo) {
    toast("herdr-vscode-activity", { title: "Settings sync has no repository", body: "Set settingsSync.repo first.", level: "warning" });
    return;
  }
  const target = `${repo}/settings.json`;
  if (direction === "pull") {
    const pulled = await exec("git", ["pull", "--ff-only"], { cwd: repo, timeout: 120000 });
    if (pulled.code !== 0) {
      return toast("herdr-vscode-activity", { title: "Settings sync pull failed", body: pulled.stderr.trim(), level: "error" });
    }
    const text = await readTextFile(target);
    const expected = await readTextFile(settingsPath());
    if (text === null) {
      return toast("herdr-vscode-activity", { title: "Settings sync file is missing", body: target, level: "error" });
    }
    await writeTextFile(settingsPath(), text, expected);
    await loadSettings({ force: true });
    toast("herdr-vscode-activity", { title: "Settings synced from Git", body: target, level: "success" });
    return;
  }
  const current = await readTextFile(settingsPath());
  if (current === null) {
    return toast("herdr-vscode-activity", { title: "Settings file is missing", body: settingsPath(), level: "error" });
  }
  const expected = await readTextFile(target);
  await writeTextFile(target, current, expected);
  const committed = await exec("git", ["add", "settings.json"], { cwd: repo });
  if (committed.code !== 0) {
    return toast("herdr-vscode-activity", { title: "Settings sync add failed", body: committed.stderr.trim(), level: "error" });
  }
  const commit = await exec("git", ["commit", "-m", "Sync herdr-vscode settings"], { cwd: repo });
  if (commit.code !== 0 && !/nothing to commit/u.test(`${commit.stdout}\n${commit.stderr}`)) {
    return toast("herdr-vscode-activity", { title: "Settings sync commit failed", body: commit.stderr.trim(), level: "error" });
  }
  const pushed = await exec("git", ["push"], { cwd: repo, timeout: 120000 });
  toast("herdr-vscode-activity", { title: pushed.code === 0 ? "Settings synced to Git" : "Settings sync push failed", body: (pushed.stderr || pushed.stdout).trim(), level: pushed.code === 0 ? "success" : "error" });
}

export const syncSettingsPush = () => syncSettings("push");
export const syncSettingsPull = () => syncSettings("pull");

export function switchProfile(/** @type {string} */ name) {
  const profiles = allSettings().profiles?.items;
  if (name && (!profiles || typeof profiles !== "object" || !profiles[name])) {
    return logError("herdr-vscode-activity", "profile not found", name);
  }
  setSetting("profiles", "active", name);
}

/** @param {string} id */
const elementId = (id) => id.replace(/[^a-zA-Z0-9]/g, "-");

/** @type {Object<string, any>} */
export const settingsEditorMethods = {
  /** @param {any} cx */
  initSettingsEditor(cx) {
    this.query = InputState.new({ placeholder: "Search settings" });
    this.query.on("change", (/** @type {any} */ _e, /** @type {any} */ cx) => cx.notify());
    this.query.focus();
    cx.timer.after(QUERY_FOCUS_RETRY_MS, () => this.query.focus());
    this.scroll = ScrollHandle.new();
    /** @type {Map<string, any>} */
    this.fields = new Map();
    /** @type {Map<string, string>} */
    this.synced = new Map();
    /** @type {Map<string, string>} */
    this.errors = new Map();
    this.editing = null;
    this.installedFonts = fonts() ?? [];
    for (const spec of SETTINGS.filter((entry) => TEXT_TYPES.includes(entry.type))) {
      const id = settingId(spec);
      const state = InputState.new({ placeholder: spec.default === null ? "default" : formatValue(spec, spec.default) });
      state.on("focus", () => {
        this.editing = id;
      });
      state.on("blur", (/** @type {any} */ _e, /** @type {any} */ cx) => {
        this.editing = null;
        this.commitField(spec, cx);
      });
      state.on("submit", (/** @type {any} */ _e, /** @type {any} */ cx) => this.commitField(spec, cx));
      if (isFontField(spec)) {
        state.on("change", (/** @type {any} */ _e, /** @type {any} */ cx) => cx.notify());
      }
      this.fields.set(id, state);
    }
    whenSettings(cx, () => this.syncFields());
    if (!checking()) {
      cx.timer.every(SYNC_MS, (/** @type {any} */ cx) => {
        const layers = JSON.stringify(workspaceSettings());
        const changed = layers !== this.workspaceSettingsSeen;
        this.workspaceSettingsSeen = layers;
        if (this.syncFields() || changed) {
          cx.notify();
        }
      });
    }
  },

  // Copies the file's values into the text fields not being edited; true when one changed.
  syncFields() {
    let changed = false;
    for (const [id, state] of this.fields) {
      const spec = SETTINGS.find((entry) => settingId(entry) === id);
      const stored = isModified(allSettings(), spec) ? effectiveValue(allSettings(), spec) : null;
      const text = formatValue(spec, stored);
      if (id !== this.editing && this.synced.get(id) !== text) {
        state.set_value(text);
        this.synced.set(id, text);
        this.errors.delete(id);
        changed = true;
      }
    }
    return changed;
  },

  /** @param {SettingSpec} spec @param {string} name */
  applyFont(spec, name) {
    const id = settingId(spec);
    this.fields.get(id).set_value(name);
    this.synced.set(id, name);
    this.errors.delete(id);
    setSetting(spec.section, spec.key, name);
  },

  /** @param {SettingSpec} spec @param {any} cx */
  commitField(spec, cx) {
    const id = settingId(spec);
    const text = this.fields.get(id).value();
    if (text === this.synced.get(id)) {
      return;
    }
    const parsed = parseValue(spec, text);
    if (parsed.error) {
      this.errors.set(id, parsed.error);
      cx.notify();
      return;
    }
    this.errors.delete(id);
    this.synced.set(id, text);
    if (parsed.reset || (spec.type === "string" && parsed.value === "")) {
      this.resetSetting(spec);
    } else {
      setSetting(spec.section, spec.key, parsed.value);
    }
    cx.notify();
  },

  // VS Code's "Reset Setting": the key leaves settings.json, so the default applies.
  /** @param {SettingSpec} spec */
  resetSetting(spec) {
    setSettings(spec.section, { [spec.key]: undefined });
    this.synced.delete(settingId(spec));
  },

  /** @param {any} t @param {SettingSpec} spec */
  settingControl(t, spec) {
    const id = settingId(spec);
    const value = effectiveValue(allSettings(), spec);
    if (spec.type === "boolean") {
      const on = value === true;
      return h_flex().id(`set-${elementId(id)}-check`).gap(8).items_center().cursor_pointer()
        .on_click(() => setSetting(spec.section, spec.key, !on))
        .child(div().size(16).flex_none().flex().items_center().justify_center().rounded(3).border_1()
          .border_color(on ? t.accent : t.input ?? t.border).bg(on ? t.accent : t.background).text_color(t.accent_foreground ?? t.background)
          .when(on, (/** @type {any} */ el) => el.child(Icon("check", 12))))
        .child(div().text_color(t.muted).child(on ? "On" : "Off"));
    }
    if (spec.type === "enum") {
      return h_flex().gap(4).flex_wrap().children((spec.enum ?? []).map((option) => div().id(`set-${elementId(id)}-${elementId(option)}`)
        .px(8).h(24).flex().items_center().rounded(4).border_1().cursor_pointer()
        .border_color(option === value ? t.accent : t.border).bg(option === value ? t.selected : t.background)
        .text_color(option === value ? t.foreground : t.muted).hover((/** @type {any} */ style) => style.bg(t.hover))
        .on_click(() => setSetting(spec.section, spec.key, option))
        .child(option === spec.default ? `${option} (default)` : option)));
    }
    if (TEXT_TYPES.includes(spec.type)) {
      const error = this.errors.get(id);
      const suggestions = isFontField(spec) ? fontSuggestions(this.installedFonts, this.fields.get(id).value()) : [];
      return v_flex().gap(4)
        .child(div().w(FIELD_WIDTH).h(26).px(6).flex().items_center().rounded(3).border_1().border_color(error ? t.ansi1 : t.input ?? t.border).bg(t.background)
          .child(Input.new(this.fields.get(id)).flex_1().h(24).text_size(TEXT.small)))
        .when(suggestions.length > 0, (/** @type {any} */ el) => el.child(h_flex().w(FIELD_WIDTH).gap(4).flex_wrap()
          .children(suggestions.map((name) => div().id(`set-${elementId(id)}-font-${elementId(name)}`).px(6).h(20).flex().items_center().rounded(3).border_1().cursor_pointer()
            .border_color(t.border).bg(t.background).text_color(t.muted).text_size(TEXT.caption).hover((/** @type {any} */ style) => style.bg(t.hover))
            .on_click(() => this.applyFont(spec, name)).child(name)))))
        .when(Boolean(error), (/** @type {any} */ el) => el.child(div().text_size(TEXT.caption).text_color(t.ansi1).child(error)));
    }
    return h_flex().gap(8).items_center()
      .child(div().max_w(FIELD_WIDTH).truncate().text_color(t.muted).font_family("monospace").child(formatValue(spec, value) || "(layout default)"))
      .child(div().id(`set-${elementId(id)}-json`).text_color(t.accent).cursor_pointer().hover((/** @type {any} */ style) => style.underline())
        .on_click(() => openSettingsJson()).child("Edit in settings.json"));
  },

  /** @param {any} t @param {SettingSpec} spec @param {string} sectionTitle
   * @param {ReturnType<typeof workspaceOverrides>} overrides */
  settingRow(t, spec, sectionTitle, overrides) {
    const id = settingId(spec);
    const modified = isModified(allSettings(), spec);
    return h_flex().id(`set-row-${elementId(id)}`).w_full().flex_none().py(10).pr(12).gap(10).items_start().rounded(4)
      .hover((/** @type {any} */ style) => style.bg(t.hover))
      .child(div().w(MODIFIED_BAR_PX).self_stretch().flex_none().bg(modified ? t.accent : "#00000000"))
      .child(v_flex().flex_1().min_w(0).gap(4)
        .child(h_flex().gap(6).items_center()
          .child(div().text_color(t.muted).child(`${sectionTitle}: `))
          .child(div().font_semibold().text_color(t.foreground).child(settingTitle(spec)))
          .when(modified, (/** @type {any} */ el) => el.child(div().text_size(TEXT.caption).text_color(t.dim).child("(Modified)"))
            .child(IconButton({ id: `set-reset-${elementId(id)}`, icon: "discard", label: "Reset Setting", size: 20, onClick: () => this.resetSetting(spec) }))))
        .child(div().text_size(TEXT.caption).text_color(t.dim).child(id))
        .child(div().whitespace_normal().text_color(t.muted).child(spec.description.replace(/`/g, "")))
        .when(spec.applied === false, (/** @type {any} */ el) => el.child(div().whitespace_normal().text_size(TEXT.caption).text_color(t.dim).child("Not applied: this setting has no effect in herdr-vscode.")))
        .children(overrides.map(({ label, value, sources }, index) => v_flex().gap(2)
          .child(div().whitespace_normal().text_size(TEXT.small).text_color(t.muted).child(`${label} override: ${formatValue(spec, value)}`))
          .children(sources.map(({ path, on }, sourceIndex) => {
            const location = on ? `${on}:${path}` : path;
            return div().id(`set-source-${elementId(id)}-${index}-${sourceIndex}`).cursor_pointer().text_size(TEXT.small).text_color(t.accent)
              .tooltip(location).on_click(() => showInViewer("herdr-vscode-files", { root: parentOf(path) || "/", rel: baseName(path), on, edit: !on }, baseName(path)))
              .child(`Open ${location}`);
          }))))
        .child(div().pt(4).child(this.settingControl(t, spec))));
  },

  renderSettingsEditor() {
    const t = /** @type {any} */ (theme());
    const values = allSettings();
    const layers = workspaceSettings();
    const contexts = workspaceSettingContexts(layers);
    const groups = groupBySection(filterSettings(this.query.value(), values, SETTINGS.filter((spec) => !spec.hidden)));
    const found = groups.reduce((sum, group) => sum + group.specs.length, 0);
    const modifiedOnly = this.query.value().split(/\s+/).includes(MODIFIED_FILTER);
    /** @type {any[]} */
    const items = [];
    /** @type {Map<string, number>} */
    const headerAt = new Map();
    for (const group of groups) {
      headerAt.set(group.section, items.length);
      items.push(div().id(`set-head-${group.section}`).flex_none().pt(18).pb(6).text_size(TEXT.title + 4).font_semibold().text_color(t.foreground).child(group.title));
      items.push(...group.specs.map((spec) => this.settingRow(t, spec, group.title, workspaceOverrides(values, layers, contexts, spec))));
    }
    const toggleModified = () => {
      const words = this.query.value().split(/\s+/).filter((/** @type {string} */ word) => word && word !== MODIFIED_FILTER);
      this.query.set_value((modifiedOnly ? words : [MODIFIED_FILTER, ...words]).join(" "));
    };
    return v_flex().id("herdr-vscode-settings").size_full().bg(t.background).text_color(t.foreground).text_size(TEXT.body)
      .child(v_flex().flex_none().px(24).pt(14).pb(8).gap(8).border_b_1().border_color(t.border)
        .child(h_flex().gap(6).items_center()
          .child(h_flex().flex_1().h(30).px(8).gap(6).items_center().rounded(3).border_1().border_color(t.input ?? t.border).bg(t.chrome)
            .child(Icon("search", 14)).child(Input.new(this.query).flex_1().h(26).text_size(TEXT.body)))
          .child(IconButton({ id: "set-modified", icon: "pencil", label: "Show Modified Settings (@modified)", active: modifiedOnly, onClick: (/** @type {any} */ cx) => { toggleModified(); cx.notify(); } }))
          .child(IconButton({ id: "set-json", icon: "file-code", label: "Open Settings (JSON)", onClick: () => openSettingsJson() })))
        .child(div().text_size(TEXT.caption).text_color(t.dim).child(`User Settings · ~/.config/herdr-vscode/settings.json${this.query.value().trim() ? ` · ${found} found` : ""}`)))
      .child(h_flex().flex_1().min_h(0)
        .child(v_flex().id("set-toc").w(TOC_WIDTH).flex_none().h_full().py(10).overflow_y_scrollbar()
          .children(groups.map((group) => div().id(`set-toc-${group.section}`).px(16).h(24).flex_none().flex().items_center().cursor_pointer()
            .text_color(t.muted).hover((/** @type {any} */ style) => style.text_color(t.foreground))
            .on_click((/** @type {any} */ _e, /** @type {any} */ cx) => { this.scroll.scroll_to_item(headerAt.get(group.section) ?? 0); cx.notify(); })
            .child(`${group.title} (${group.specs.length})`))))
        .child(v_flex().id("set-list").flex_1().min_w(0).h_full().px(16).pb(24).max_w(CONTENT_MAX_WIDTH).overflow_y_scrollbar().track_scroll(this.scroll)
          .children(items.length ? items : [div().pt(24).text_color(t.dim).child("No Settings Found")])));
  },
};
