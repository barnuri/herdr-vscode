import { View, div, image } from "gpui-kit";
import { v_flex, h_flex, Input, InputState } from "gpui-base";
import { theme, props, openOverlay, closeOverlay, exec, home, checking, nextCommand, layout } from "herdr";
import { ctx, contextKey, repoTop } from "./ws.js";
import { TEXT, Icon, IconButton, codeFont, viewRoot } from "./ui.js";
import { SectionHead, sectionOpen } from "./side-sections.js";
import { PM_ICON, store, save, findProject, pmOf, keyOf, allScripts, chosenOf, runScript } from "./scripts.js";
import { TaskCommands, TasksPicker } from "./tasks-picker.js";
import { PollPacer } from "./poll-core.js";
import { findNode } from "./layout-core.js";
import { featureEnabled, livePoll } from "./settings.js";

/** @typedef {{root: string, name: string, on?: string|null, detected?: string, declared?: boolean, installed: string[], groups: ScriptGroup[], pm?: string, chosen?: Record<string, string>, recent?: Record<string, string[]>}} ScriptProject */
/** @typedef {{dir: string, name: string, rel?: string|null, scripts: ScriptInfo[]}} ScriptGroup */
/** @typedef {{name: string, cmd: string}} ScriptInfo */
/** @typedef {{g: ScriptGroup, s: ScriptInfo, key: string}} ScriptEntry */
/** @typedef {{foreground?: string, accent?: string, ansi1?: string, ansi2?: string, ansi3?: string, ansi4?: string, ansi5?: string, ansi6?: string, selected?: string, muted?: string, dim?: string, background?: string, border?: string, chrome?: string, hover?: string, raised?: string, input?: string, solid_foreground?: string}} Theme */

export default class HerdrVscodeScripts extends View {
  /** @type {ScriptProject|null} */
  project = null;

  static MOD = "herdr-vscode-scripts";
  static HOST_BLOCK = "scripts-host";
  static DETECT_MS = 400;
  static DETECT_MAX_MS = 2000;
  static REDETECT_MS = 15000;
  static TRANSPARENT = "#00000000";
  static MENU_WIDTH = 420;
  static MENU_CHROME_HEIGHT = 112;
  static MENU_ROW_HEIGHT = 36;
  static MENU_MAX_ROWS = 16;
  static LIST_ROW_HEIGHT = 37;
  static LIST_MIN_HEIGHT = 60;
  static LIST_MAX_HEIGHT = 440;
  static NO_SCRIPTS = "No package.json with scripts in this repo.";

  /** @param {any} _e @param {any} cx */
  static stopPropagation(_e, cx) {
    cx.stop_propagation();
  }

  /** @param {Record<string, unknown>|null|undefined} given @param {any} cx */
  init(given, cx) {
    const initProps = props() ?? given ?? {};
    this.tops = new Map();
    if (initProps.tasks) {
      this.tasksPicker = new TasksPicker(/** @type {any} */ (initProps.tasks), initProps.overlay);
      return;
    }
    if (initProps.menu || initProps.overlay) {
      this.initMenu(initProps, cx);
      return;
    }
    if (initProps.host) {
      // The layout's always-shown copy (block "scripts-host"): it only takes the task commands, so
      // they exist at start whatever Explorer section or sidebar view is shown.
      this.host = true;
      if (!checking()) {
        HerdrVscodeScripts.listenForTasks(cx);
      }
      return;
    }
    if (initProps.section) {
      this.section = initProps.block ?? "npm";
    }
    if (checking()) {
      return;
    }
    // Tasks: Run Task / Run Build Task / Run Test Task arrive here (mod.json palette, keys.json).
    // A layout with a host copy lets the host take them, so one command opens one picker.
    if (!findNode(/** @type {any} */ (layout()), HerdrVscodeScripts.HOST_BLOCK)) {
      HerdrVscodeScripts.listenForTasks(cx);
    }
    this.detectPacer = new PollPacer({ baseMs: HerdrVscodeScripts.DETECT_MS, maxMs: HerdrVscodeScripts.DETECT_MAX_MS });
    this.scheduleDetect(cx);
    livePoll(cx, "scripts", "scriptsMs", HerdrVscodeScripts.REDETECT_MS, (/** @type {any} */ timerCx) => {
      this.key = null;
      this.detect(timerCx);
    });
  }

  /** @param {any} cx */
  static listenForTasks(cx) {
    const taskCommands = new TaskCommands();
    cx.spawn(async (/** @type {any} */ loopCx) => {
      for (;;) {
        taskCommands.handle(await nextCommand(), loopCx);
      }
    });
  }

  // One timer chain, not a fixed interval: the context check backs off while the focused context
  // stays the same, and snaps back to DETECT_MS when it changes.
  /** @param {any} cx @returns {void} */
  scheduleDetect(cx) {
    cx.timer.after(this.detectPacer.nextMs(), (/** @type {any} */ cx) => {
      if (featureEnabled("scripts")) {
        this.detect(cx, false, () => this.scheduleDetect(cx));
      } else {
        this.scheduleDetect(cx);
      }
    });
  }

  // The list opens from the control (props.menu) or straight from mod.open.
  /** @param {Record<string, unknown>} initProps @param {any} cx */
  initMenu(initProps, cx) {
    this.isMenu = true;
    this.project = /** @type {ScriptProject|null} */ (/** @type {any} */ (initProps.menu)?.project ?? null);
    this.filter = InputState.new({ placeholder: "Filter scripts" });
    this.filter.on("change", (/** @type {any} */ _e, /** @type {any} */ cx) => cx.notify());
    this.filter.focus();
    if (!this.project && !checking()) {
      this.detect(cx, true);
    }
  }

  /** @param {any} cx @param {boolean} once @param {() => void} done */
  detect(cx, once = false, done = () => {}) {
    const context = ctx();
    const key = contextKey(context);
    if (this.busy) {
      done();
      return;
    }
    if (!once && key === this.key) {
      this.detectPacer?.note({ changed: false, tookMs: 0 });
      done();
      return;
    }
    this.key = key;
    this.busy = true;
    const startedAt = Date.now();
    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        const top = context.cwd ? await repoTop(this.tops, context.cwd, context.on) : null;
        const fromCwd = context.source === "focus" || context.source === "repo";
        const start = fromCwd ? context.cwd : top ?? context.cwd;
        const project = start ? await findProject(start, context.on) : null;
        if (JSON.stringify(project) !== JSON.stringify(this.project)) {
          this.project = project;
        }
        if (once && !project) {
          this.none = true;
        }
        cx.notify();
      } finally {
        this.busy = false;
        this.detectPacer?.note({ changed: true, tookMs: Date.now() - startedAt });
        done();
      }
    });
  }

  openMenu() {
    const rows = Math.min(HerdrVscodeScripts.MENU_MAX_ROWS, allScripts(this.project).length + this.project.groups.length);
    const height = HerdrVscodeScripts.MENU_CHROME_HEIGHT + rows * HerdrVscodeScripts.MENU_ROW_HEIGHT;
    openOverlay({ mod: HerdrVscodeScripts.MOD, kind: "popup", width: HerdrVscodeScripts.MENU_WIDTH, height, props: { menu: { project: this.project } } });
  }

  close() {
    closeOverlay(props()?.overlay);
  }

  /** @param {Theme} t @param {ScriptProject} project @param {ScriptEntry} entry @param {string} id @returns {any} */
  scriptRow(t, project, entry, id) {
    const pm = pmOf(project);
    const chosen = chosenOf(project);
    const iconButton = (/** @type {string} */ suffix) => div().id(`${id}-${suffix}`).size(24).flex().items_center().justify_center().rounded(5);
    return h_flex().id(id).h(36).flex_none().px(8).gap(8).items_center().rounded(6).cursor_pointer()
      .bg(chosen?.key === entry.key ? /** @type {any} */ (t.selected) : HerdrVscodeScripts.TRANSPARENT).hover((style) => style.bg(/** @type {any} */ (t.hover)))
      .tooltip(`${pm} run ${entry.s.name}${entry.g.rel ? `  (in ${entry.g.rel})` : ""}`)
      .on_click(() => {
        save({ chosen: { .../** @type {{chosen?: Record<string, string>, pm?: Record<string, string>, recent?: Record<string, string[]>}} */ (store()).chosen, [project.root]: entry.key } });
        this.close();
      })
      .child(v_flex().flex_1().min_w(0)
        .child(div().truncate().text_size(TEXT.small).text_color(/** @type {any} */ (t.foreground)).child(entry.s.name))
        .child(div().truncate().text_size(TEXT.caption).font_family(codeFont()).text_color(/** @type {any} */ (t.dim)).child(entry.s.cmd)))
      .child(iconButton("split").text_color(/** @type {any} */ (t.dim)).hover((style) => style.bg(/** @type {any} */ (t.raised)).text_color(/** @type {any} */ (t.foreground)))
        .tooltip("Run beside the focused pane").on_click((_e, cx) => {
          cx.stop_propagation();
          this.close();
          runScript(project, entry, true);
        })
        .child(Icon("split", 12)))
      .child(iconButton("run").text_color(/** @type {any} */ (t.ansi2)).hover((style) => style.bg(/** @type {any} */ (t.raised)))
        .tooltip("Run in a new tab").on_click((_e, cx) => {
          cx.stop_propagation();
          this.close();
          runScript(project, entry);
        })
        .child(Icon("play", 11)));
  }

  /** @param {Theme} t @param {string} text @param {string|null|undefined} sub @returns {any} */
  groupHead(t, text, sub) {
    return h_flex().h(22).flex_none().px(8).gap(6).items_center().text_size(TEXT.caption).text_color(/** @type {any} */ (t.dim))
      .child(div().child(text.toUpperCase())).when(Boolean(sub), (el) => el.child(div().truncate().text_color(/** @type {any} */ (t.dim)).child(sub)));
  }

  /** @param {Theme} t @param {ScriptProject} project @param {string} query @returns {any} */
  scriptList(t, project, query) {
    const matches = (/** @type {ScriptEntry} */ entry) => !query || [entry.s.name, entry.s.cmd, entry.g.rel ?? ""].some((text) => text.toLowerCase().includes(query));
    const recentKeys = /** @type {{chosen?: Record<string, string>, pm?: Record<string, string>, recent?: Record<string, string[]>}} */ (store()).recent?.[project.root] ?? [];
    const all = allScripts(project);
    const showRecent = recentKeys.length && !query;
    // A popup sizes to its content, so the list states its own height and scrolls past it.
    const shownRows = all.filter(matches).length + (showRecent ? recentKeys.length + 1 : 0) + project.groups.length;
    const height = Math.max(HerdrVscodeScripts.LIST_MIN_HEIGHT, Math.min(HerdrVscodeScripts.LIST_MAX_HEIGHT, shownRows * HerdrVscodeScripts.LIST_ROW_HEIGHT));
    const list = v_flex().id("sc-list").flex_none().h(height).overflow_y_scrollbar().gap(1);
    const recent = recentKeys.map((/** @type {string} */ key) => all.find((/** @type {ScriptEntry} */ entry) => entry.key === key)).filter(Boolean).filter(matches);
    if (recent.length && !query) {
      list.child(this.groupHead(t, "Recent", null));
      list.children(recent.map((/** @type {ScriptEntry} */ entry) => this.scriptRow(t, project, entry, `r-${entry.key}`)));
    }
    for (const group of project.groups) {
      const entries = group.scripts.map((/** @type {ScriptInfo} */ script) => ({ g: group, s: script, key: keyOf(group, script) })).filter(matches);
      if (!entries.length) {
        continue;
      }
      list.child(this.groupHead(t, group.rel ? group.name : `${group.name} · ${group.scripts.length} scripts`, group.rel ?? null));
      list.children(entries.map((/** @type {ScriptEntry} */ entry) => this.scriptRow(t, project, entry, `a-${entry.key}`)));
    }
    return list;
  }

  /** @param {Theme} t @param {ScriptProject} project @param {string} name @returns {any} */
  pmChip(t, project, name) {
    const pm = pmOf(project);
    const selected = name === pm;
    const detected = name === project.detected;
    return h_flex().id(`pm-${name}`).h(22).px(7).gap(4).items_center().rounded(11).cursor_pointer().text_size(TEXT.caption)
      .bg(selected ? /** @type {any} */ (t.selected) : HerdrVscodeScripts.TRANSPARENT).text_color(selected ? /** @type {any} */ (t.foreground) : /** @type {any} */ (t.dim)).border_1().border_color(selected ? /** @type {any} */ (t.border) : HerdrVscodeScripts.TRANSPARENT)
      .hover((style) => style.bg(/** @type {any} */ (t.hover)))
      .tooltip(detected ? `${name} (detected from ${project.declared ? "packageManager" : "the lockfile"})` : `Use ${name} for this project`)
      .on_click((_e, cx) => {
        save({ pm: { ...(/** @type {{chosen?: Record<string, string>, pm?: Record<string, string>, recent?: Record<string, string[]>}} */ (store()).pm), [project.root]: name } });
        cx.notify();
      })
      .child(image(PM_ICON(name)).size(12)).child(detected ? `${name} ✓` : name);
  }

  /** @param {ScriptProject} project */
  openPackageJson(project) {
    this.close();
    if (!project.on) {
      exec("open", [`${project.root}/package.json`]).catch(() => {});
    }
  }

  /** @returns {any} */
  renderMenu() {
    const t = theme();
    const project = this.project;
    const shell = v_flex().id("herdr-vscode-scripts-menu").size_full().p(8).gap(6).bg(/** @type {any} */ (t.popover ?? t.surface)).text_color(/** @type {any} */ (t.foreground));
    if (!project) {
      return shell.child(div().p(8).text_size(TEXT.small).text_color(/** @type {any} */ (t.dim)).child(this.none ? HerdrVscodeScripts.NO_SCRIPTS : "Looking for package.json…"));
    }
    const pm = pmOf(project);
    const query = this.filter.value().trim().toLowerCase();
    return shell
      .child(h_flex().h(28).flex_none().px(4).gap(6).items_center()
        .child(image(PM_ICON(pm)).size(16).flex_none())
        .child(div().flex_1().truncate().font_medium().text_size(TEXT.small).child(project.name))
        .children(project.installed.map((/** @type {string} */ name) => this.pmChip(t, project, name))))
      .child(h_flex().h(28).flex_none().px(8).gap(6).items_center().rounded(6).border_1().border_color(/** @type {any} */ (t.border)).bg(/** @type {any} */ (t.input) ?? /** @type {any} */ (t.background))
        .child(Icon("search", 12).text_color(/** @type {any} */ (t.dim))).child(Input.new(this.filter).flex_1().h(26).text_size(TEXT.small))
        .child(div().text_size(TEXT.caption).text_color(/** @type {any} */ (t.dim)).child(`${allScripts(project).length}`)))
      .child(this.scriptList(t, project, query))
      .child(h_flex().h(22).flex_none().px(4).gap(8).items_center().text_size(TEXT.caption).text_color(/** @type {any} */ (t.dim))
        .child(div().flex_1().truncate().child(project.root.replace(home(), "~")))
        .child(div().id("sc-open").text_color(/** @type {any} */ (t.accent)).cursor_pointer().on_click(() => this.openPackageJson(project)).child("open package.json")));
  }

  /** @param {Theme} t @param {ScriptProject} project @param {ScriptEntry} entry @param {number} indent @returns {any} */
  sectionRow(t, project, entry, indent) {
    const pm = pmOf(project);
    const script = entry.s;
    return h_flex().id(`npm-${entry.key}`).h(22).flex_none().pl(indent).pr(6).gap(6).items_center().cursor_pointer()
      .hover((style) => style.bg(/** @type {any} */ (t.hover))).tooltip(`${pm} run ${script.name}\n${script.cmd}`)
      .on_click(() => runScript(project, entry))
      .child(Icon("terminal", 12).text_color(/** @type {any} */ (t.dim)))
      .child(div().flex_none().max_w(150).truncate().text_size(TEXT.small).child(script.name))
      .child(div().flex_1().min_w(0).truncate().text_size(TEXT.caption).font_family(codeFont()).text_color(/** @type {any} */ (t.dim)).child(script.cmd))
      .child(div().id(`npm-run-${entry.key}`).size(18).flex_none().flex().items_center().justify_center().rounded(4).text_color(/** @type {any} */ (t.ansi2))
        .hover((style) => style.bg(/** @type {any} */ (t.raised))).tooltip("Run in a new tab").on_click((_e, cx) => {
          cx.stop_propagation();
          runScript(project, entry);
        })
        .child(Icon("play", 10)));
  }

  /** @param {Theme} t @param {ScriptProject} project @returns {any[]} */
  sectionRows(t, project) {
    const pm = pmOf(project);
    const grouped = project.groups.length > 1;
    const rows = [];
    for (const group of project.groups.filter((/** @type {ScriptGroup} */ candidate) => candidate.scripts.length)) {
      if (grouped) {
        rows.push(h_flex().id(`npm-g-${group.dir}`).h(22).flex_none().pl(14).gap(6).items_center().text_size(TEXT.caption).text_color(/** @type {any} */ (t.dim))
          .child(image(PM_ICON(pm)).size(12)).child(div().truncate().child(group.rel ?? group.name)));
      }
      for (const script of group.scripts) {
        rows.push(this.sectionRow(t, project, { g: group, s: script, key: keyOf(group, script) }, grouped ? 30 : 20));
      }
    }
    return rows;
  }

  /** @returns {any} */
  renderSection() {
    const t = theme();
    const project = this.project;
    const open = sectionOpen(this.section);
    const filterButton = project ? IconButton({ id: "npm-all", icon: "search", label: "Filter scripts…", size: 18, onClick: () => this.openMenu() }) : null;
    const root = v_flex().id("herdr-vscode-npm").size_full().bg(/** @type {any} */ (t.chrome)).text_color(/** @type {any} */ (t.foreground)).overflow_hidden()
      .child(SectionHead(t, {
        block: this.section,
        title: project ? `NPM Scripts · ${project.name}` : "NPM Scripts",
        open,
        count: project ? allScripts(project).length : null,
        right: [filterButton],
      }));
    if (!open) {
      return root;
    }
    if (!project) {
      return root.child(div().px(20).py(6).text_size(TEXT.small).text_color(/** @type {any} */ (t.dim)).child(HerdrVscodeScripts.NO_SCRIPTS));
    }
    return root.child(v_flex().id("npm-rows").flex_1().min_h(0).overflow_y_scrollbar().children(this.sectionRows(t, project)));
  }

  /** @returns {any} */
  render() {
    if (this.tasksPicker) {
      return this.tasksPicker.render();
    }
    if (this.host) {
      return div().id("herdr-vscode-scripts-host").size_full();
    }
    if (this.isMenu) {
      return this.renderMenu();
    }
    if (this.section) {
      return this.renderSection();
    }
    const t = theme();
    const project = this.project;
    const root = viewRoot(HerdrVscodeScripts.MOD, "NPM Scripts", "region", h_flex).size_full().px(8).gap(2).items_center().justify_end().bg(/** @type {any} */ (t.chrome)).border_b(1).border_color(/** @type {any} */ (t.border));
    if (!project) {
      return root;
    }
    const chosen = chosenOf(project);
    const pm = pmOf(project);
    const total = allScripts(project).length;
    return root
      .child(h_flex().id("sc-pick").h(26).max_w(170).px(7).gap(5).items_center().rounded_l(6).border_1().border_color(/** @type {any} */ (t.border)).bg(/** @type {any} */ (t.background))
        .cursor_pointer().hover((style) => style.bg(/** @type {any} */ (t.hover))).tooltip(`${project.name}: ${total} scripts · ${pm}\n${pm} run ${chosen.s.name}\n${chosen.s.cmd}`)
        .on_mouse_down("left", HerdrVscodeScripts.stopPropagation)
        .on_click(() => this.openMenu())
        .child(image(PM_ICON(pm)).size(13).flex_none())
        .child(div().truncate().text_size(TEXT.small).text_color(/** @type {any} */ (t.foreground)).child(chosen.s.name))
        .child(Icon("chevron-down", 11).text_color(/** @type {any} */ (t.dim))))
      .child(div().id("sc-run").h(26).w(28).flex().items_center().justify_center().rounded_r(6).border_1().border_color(/** @type {any} */ (t.border)).bg(/** @type {any} */ (t.background))
        .text_color(/** @type {any} */ (t.ansi2)).cursor_pointer().hover((style) => style.bg(/** @type {any} */ (t.hover))).tooltip(`Run ${chosen.s.name} in a new tab`)
        .on_mouse_down("left", HerdrVscodeScripts.stopPropagation)
        .on_click(() => runScript(project, chosen))
        .child(Icon("play", 11)));
  }
}
