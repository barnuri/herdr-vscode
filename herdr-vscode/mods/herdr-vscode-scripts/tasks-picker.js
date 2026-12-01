// Tasks: Run Task / Run Build Task / Run Test Task. `TaskCommands` handles the palette and key
// commands in a shown copy (the Explorer's NPM Scripts section); `TasksPicker` is the popup list.
import { div } from "gpui-kit";
import { v_flex, h_flex, Input, InputState } from "gpui-base";
import { theme, openOverlay, closeOverlay, home } from "herdr";
import { ctx, repoTop } from "./ws.js";
import { TEXT, Icon, codeFont } from "./ui.js";
import { toast } from "./log.js";
import { findTasks, recentTasks, runTask, restartTask } from "./scripts.js";
import { pickGroupTask, filterTasks, taskSections } from "./tasks-core.js";

const MOD = "herdr-vscode-scripts";
const WIDTH = 520;
const CHROME_PX = 84;
const ROW_PX = 36;
const HEAD_PX = 22;
const MAX_ROWS = 14;
const LIST_MIN_PX = 60;
const LIST_MAX_PX = 480;
const TRANSPARENT = "#00000000";

/** @type {Record<string, { title: string, placeholder: string, none: string }>} */
const MODES = {
  all: { title: "Run Task", placeholder: "Select the task to run", none: "No task to run found." },
  build: { title: "Run Build Task", placeholder: "Select the build task to run", none: "No build task to run found." },
  test: { title: "Run Test Task", placeholder: "Select the test task to run", none: "No test task to run found." },
};
/** @type {Record<string, "all" | "build" | "test">} */
export const TASK_COMMANDS = { runTask: "all", buildTask: "build", testTask: "test" };

/** @typedef {import("./tasks-core.js").Task} Task */
/** @typedef {{ root: string, on?: string | null, project: any, tasks: Task[] }} FoundTasks */

/** @param {FoundTasks} found @param {Task[]} tasks @param {string} mode */
function openPicker(found, tasks, mode) {
  const rows = Math.min(MAX_ROWS, tasks.length + 2);
  openOverlay({ mod: MOD, kind: "popup", width: WIDTH, height: CHROME_PX + rows * ROW_PX, props: { tasks: { found: { ...found, tasks }, mode } } });
}

export class TaskCommands {
  /** @type {Map<string, string>} */
  tops = new Map();
  busy = false;

  // Runs a palette / key command: "runTask", "buildTask" or "testTask".
  /** @param {string} command @param {any} cx */
  handle(command, cx) {
    if (command === "restartTask") {
      cx.spawn(async () => {
        if (!(await restartTask())) {
          toast(MOD, /** @type {any} */ ({ title: "No task to restart", body: "Run a task first (Tasks: Run Task)." }));
        }
      });
      return;
    }
    const mode = TASK_COMMANDS[command];
    if (!mode || this.busy) {
      return;
    }
    const context = ctx();
    if (!context.cwd) {
      toast(MOD, /** @type {any} */ ({ title: MODES[mode].none, body: "Pick a repo in the Explorer, or focus a terminal inside one." }));
      return;
    }
    this.busy = true;
    cx.spawn(async () => {
      try {
        const top = await repoTop(this.tops, context.cwd, context.on);
        const fromCwd = context.source === "focus" || context.source === "repo";
        const found = await findTasks(fromCwd ? context.cwd : top ?? context.cwd, top, context.on);
        TaskCommands.act(found, mode);
      } finally {
        this.busy = false;
      }
    });
  }

  /** @param {FoundTasks} found @param {"all" | "build" | "test"} mode */
  static act(found, mode) {
    if (mode === "all") {
      if (!found.tasks.length) {
        toast(MOD, /** @type {any} */ ({ title: MODES.all.none, body: `No package.json scripts, Makefile, justfile, Cargo.toml or go.mod in ${found.root.replace(home(), "~")}.` }));
        return;
      }
      openPicker(found, found.tasks, mode);
      return;
    }
    const pick = pickGroupTask(found.tasks, mode);
    if ("run" in pick) {
      runTask(found, pick.run);
    } else if ("choose" in pick) {
      openPicker(found, pick.choose, mode);
    } else {
      toast(MOD, /** @type {any} */ ({ title: MODES[mode].none, body: `No ${mode} task in ${found.root.replace(home(), "~")}: a script or target named like "${mode}".` }));
    }
  }
}

export class TasksPicker {
  /** @param {{ found: FoundTasks, mode: string }} spec @param {any} overlay */
  constructor(spec, overlay) {
    this.found = spec.found;
    this.mode = MODES[spec.mode] ? spec.mode : "all";
    this.overlay = overlay;
    this.selected = 0;
    this.filter = InputState.new({ placeholder: MODES[this.mode].placeholder });
    this.filter.on("change", (/** @type {any} */ _e, /** @type {any} */ cx) => {
      this.selected = 0;
      cx.notify();
    });
    this.filter.on("submit", () => this.runSelected());
    this.filter.focus();
  }

  /** @returns {{ title: string, tasks: Task[] }[]} */
  sections() {
    const query = this.filter.value();
    const shown = filterTasks(this.found.tasks, query);
    return query.trim() ? [{ title: "", tasks: shown }] : taskSections(shown, recentTasks(this.found.root));
  }

  /** @returns {Task[]} */
  ordered() {
    return this.sections().flatMap((section) => section.tasks);
  }

  /** @param {Task} task */
  run(task) {
    closeOverlay(this.overlay);
    runTask(this.found, task);
  }

  runSelected() {
    const task = this.ordered()[this.selected];
    if (task) {
      this.run(task);
    }
  }

  /** @param {any} event @param {any} cx */
  onKey(event, cx) {
    /** @type {Record<string, number>} */
    const moves = { down: 1, up: -1 };
    if (!(event.key in moves)) {
      return;
    }
    const last = Math.max(0, this.ordered().length - 1);
    this.selected = Math.min(last, Math.max(0, this.selected + moves[event.key]));
    cx.stop_propagation();
    cx.notify();
  }

  /** @param {any} t @param {Task} task @param {number} index @param {string} prefix @returns {any} */
  row(t, task, index, prefix) {
    return h_flex().id(`${prefix}-${task.id}`).h(ROW_PX).flex_none().px(8).gap(8).items_center().rounded(6).cursor_pointer()
      .bg(index === this.selected ? t.selected : TRANSPARENT).hover((style) => style.bg(t.hover))
      .tooltip(`${task.argv.join(" ")}\nin ${task.cwd.replace(home(), "~")}`)
      .on_click(() => this.run(task))
      .child(Icon("play", 11).text_color(t.ansi2))
      .child(v_flex().flex_1().min_w(0)
        .child(div().truncate().text_size(TEXT.small).text_color(t.foreground).child(task.label))
        .child(div().truncate().text_size(TEXT.caption).font_family(codeFont()).text_color(t.dim).child(task.dependsOn?.length ? `depends on ${task.dependsOn.join(task.dependsOrder === "parallel" ? " + " : " → ")}` : task.detail)))
      .when(Boolean(task.group), (el) => el.child(div().flex_none().text_size(TEXT.caption).text_color(t.dim).child(task.group)));
  }

  /** @returns {any} */
  render() {
    const t = /** @type {any} */ (theme());
    const sections = this.sections();
    const rowCount = sections.reduce((sum, section) => sum + section.tasks.length, 0);
    const height = Math.max(LIST_MIN_PX, Math.min(LIST_MAX_PX, rowCount * ROW_PX + sections.length * HEAD_PX));
    const list = v_flex().id("tk-list").flex_none().h(height).overflow_y_scrollbar().gap(1);
    let index = 0;
    for (const section of sections) {
      if (section.title) {
        list.child(h_flex().h(HEAD_PX).flex_none().px(8).items_center().text_size(TEXT.caption).text_color(t.dim).child(section.title));
      }
      list.children(section.tasks.map((task) => this.row(t, task, index++, section.title || "q")));
    }
    if (!rowCount) {
      list.child(div().p(8).text_size(TEXT.small).text_color(t.dim).child("No matching tasks"));
    }
    return v_flex().id("herdr-vscode-tasks-menu").size_full().p(8).gap(6).bg(t.popover ?? t.surface).text_color(t.foreground)
      .on_key_down((event, cx) => this.onKey(event, cx))
      .child(h_flex().h(28).flex_none().px(8).gap(6).items_center().rounded(6).border_1().border_color(t.border).bg(t.input ?? t.background)
        .child(Icon("search", 12).text_color(t.dim)).child(Input.new(this.filter).flex_1().h(26).text_size(TEXT.small))
        .child(div().text_size(TEXT.caption).text_color(t.dim).child(`${rowCount}`)))
      .child(list)
      .child(h_flex().h(22).flex_none().px(4).gap(8).items_center().text_size(TEXT.caption).text_color(t.dim)
        .child(div().flex_1().truncate().child(`${MODES[this.mode].title} · ${this.found.root.replace(home(), "~")}`))
        .child(div().child("Enter: run")));
  }
}
