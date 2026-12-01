// The right-click menu of the Running view, drawn by a popup copy of herdr-vscode-running (props().menu)
// and the pane actions the view and the menu share. Menu items are plain data, so they cross
// into the popup copy: { label, icon, danger?, act: { type, ... } }.
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, run, props, closeOverlay, openOverlay, setShared, panes, spaces, hc } from "herdr";
import { setActive } from "./ws.js";
import { askConfirm } from "./actions.js";
import { terminalsInPanel } from "./settings.js";
import { TEXT, Icon } from "./ui.js";
import { findShownPane, interruptArgs, terminalAddress } from "./running-web-core.js";
import { markHidden } from "./hidden.js";
import { agentSlashCommand, aiReviewPrompt, harnessOf } from "./ai-core.js";
import { featureEnabled } from "./settings.js";

/** @param {string|null|undefined} tab @returns {string|null} */
const spaceOfTab = (tab) => spaces()?.find((/** @type {any} */ space) => space.tabs?.some((/** @type {any} */ candidate) => candidate.id === tab))?.id ?? null;

class RunningMenu {
  static MOD = "herdr-vscode-running";
  static attaching = new Map();
  static ATTACH_GUARD_MS = 5000;
  static STACK = "sidebar-views";
  static SCM_VIEW = "scm";
  static SIDEBAR = "sidebar";
  static SHOW_KEY = "herdr-vscode.panel.show";
  static WIDTH = 240;
  static ROW_PX = 26;
  static HEAD_PX = 44;
  static PAD_PX = 8;
  static ICON_PX = 13;

  // Ending the terminal closes its pane, and its tab and space when it was the last one, so
  // closing many panes never stops on a "close the space?" question.
  /** @param {any[]} rows @returns {{doing: string, done: string, steps: any[]}} */
  static closeAction(rows) {
    return {
      doing: "Closing",
      done: "Closed",
      steps: rows.map((row) => (row.terminal ? { command: "terminal.kill", args: { terminal: row.terminal }, hide: row.terminal } : { command: "pane.close", args: { pane: row.pane }, hide: row.pane })),
    };
  }

  // Kills the rows at once, with no dialog (the duplicate button).
  /** @param {any[]} rows @returns {void} */
  static killNow(rows) {
    RunningMenu.closeAction(rows).steps.forEach((step) => {
      markHidden([step.hide]);
      run(step.command, step.args);
    });
  }

  // One pane (or a whole folder, `direct`) closes at once unless confirmKill; bulk closes ask.
  /** @param {string} title @param {any[]} rows @param {boolean} confirmKill @param {boolean} direct @returns {void} */
  static closeRows(title, rows, confirmKill, direct = false) {
    if (rows.length === 0) {
      return;
    }
    if ((rows.length === 1 || direct) && !confirmKill) {
      RunningMenu.closeAction(rows).steps.forEach((step) => {
        markHidden([step.hide]);
        run(step.command, step.args);
      });
      return;
    }
    askConfirm(RunningMenu.MOD, /** @type {any} */ ({
      title,
      detail: rows.map((row) => `${row.label}${row.title ? `: ${row.title}` : ""}`).join(", "),
      label: "Close",
      danger: true,
      action: RunningMenu.closeAction(rows),
    }));
  }

  /** @param {any} row @returns {void} */
  static focusRow(row) {
    if (row.attachOnly) {
      // A terminal that already has a pane is focused, not attached again. The guard stops a repeat
      // click from opening a second pane before the new one shows in panes().
      const shown = findShownPane(panes(), row.terminal);
      if (shown) {
        RunningMenu.focusRow({ ...row, attachOnly: false, pane: shown.pane, tab: shown.tab, space: row.space ?? spaceOfTab(shown.tab) });
        return;
      }
      const address = terminalAddress(row.terminal);
      const last = RunningMenu.attaching.get(address);
      if (last !== undefined && Date.now() - last < RunningMenu.ATTACH_GUARD_MS) {
        return;
      }
      RunningMenu.attaching.set(address, Date.now());
      run("terminal.open", { argv: ["hc", "attach", row.terminal], folder: row.cwd });
      return;
    }
    if (row.space) {
      run("space.select", { id: row.space });
    }
    // Terminals live in the bottom panel: ask it to show this one, so the terminal's tab never opens in the editor.
    if (terminalsInPanel() && row.terminal) {
      setShared(RunningMenu.SHOW_KEY, { id: `${Date.now()}-${Math.random()}`, terminal: row.terminal, space: row.space });
      return;
    }
    if (row.tab) {
      run("tab.select", { id: row.tab });
    }
    run("pane.focus", row.tab ? { pane: row.pane } : { terminal: row.terminal });
  }

  /** @param {string} folder @param {string|null|undefined} space @returns {void} */
  static newTab(folder, space) {
    run("tab.new", space ? { folder, space } : { folder });
  }

  /** @param {any} row @param {"model"|"sessions"|"tools"|"review"} command @returns {Promise<void>} */
  static async agentCommand(row, command) {
    if (!featureEnabled("ai") || !row.terminal) {
      return;
    }
    const text = command === "review"
      ? aiReviewPrompt({ root: row.cwd ?? "" })
      : agentSlashCommand({ harness: harnessOf(row.app ?? row.program?.name ?? row.label), command });
    const result = await hc(["send", row.terminal, `${text} `]);
    if (result.code === 0) {
      RunningMenu.focusRow(row);
    }
  }

  /** @param {any} row @param {any[]} items @returns {any[]} */
  static agentItems(row, items) {
    if (!featureEnabled("ai")) {
      return items;
    }
    return [
      ...items,
      { label: "Choose model…", icon: "settings", act: { type: "agentCommand", row: RunningMenu.brief(row), command: "model" } },
      { label: "Agent sessions…", icon: "history", act: { type: "agentCommand", row: RunningMenu.brief(row), command: "sessions" } },
      { label: "Tools and MCP…", icon: "extensions", act: { type: "agentCommand", row: RunningMenu.brief(row), command: "tools" } },
      { label: "Review AI changes", icon: "search", act: { type: "agentCommand", row: RunningMenu.brief(row), command: "review" } },
    ];
  }

  /** @param {any} row */
  static async interrupt(row) {
    const result = await hc(interruptArgs(row));
    if (result.code === 0) {
      RunningMenu.focusRow(row);
    }
  }

  /** @param {string} path @param {string} name @returns {void} */
  static showChanges(path, name) {
    setActive({ path, name });
    run("layout.select", { stack: RunningMenu.STACK, child: RunningMenu.SCM_VIEW });
    run("layout.show", { id: RunningMenu.SIDEBAR });
  }

/** @param {any} row @returns {any} */
  static brief(row) {
    return { pane: row.pane, terminal: row.terminal, tab: row.tab, space: row.space, label: row.label, title: row.title, status: row.status, attachOnly: row.attachOnly, cwd: row.cwd, app: row.app, program: row.program };
  }

  /** @param {any} row @param {any} folder @returns {any[]} */
  static attachItems(row, folder) {
    const items = /** @type {any[]} */ ([{ label: "Attach in new pane", icon: "terminal", act: { type: "focus", row: RunningMenu.brief(row) } }]);
    if (folder.isRepo) {
      items.push({ label: "Show git changes", icon: "branch", act: { type: "scm", path: folder.path, name: folder.name } });
    }
    return items;
  }

  /** @param {any} row @param {any} folder @param {boolean} confirmKill @returns {any[]} */
  static paneItems(row, folder, confirmKill) {
    const items = /** @type {any[]} */ ([
      { label: row.attachOnly ? "Attach in new pane" : "Focus", icon: row.attachOnly ? "terminal" : "eye", act: { type: "focus", row: RunningMenu.brief(row) } },
      { label: "New tab here", icon: "plus", act: { type: "newTab", folder: folder.path, space: row.space } },
    ]);
    if (folder.isRepo) {
      items.push({ label: "Show git changes", icon: "branch", act: { type: "scm", path: folder.path, name: folder.name } });
    }
    if (row.status === "working") {
      items.push({ label: "Interrupt", icon: "stop", act: { type: "interrupt", row: RunningMenu.brief(row) } });
    }
    if (!row.attachOnly) {
      items.push({ label: "Close", icon: "x", danger: true, act: { type: "close", title: `Close ${row.label}?`, rows: [RunningMenu.brief(row)], confirmKill } });
    }
    return items;
  }

  /** @param {any} folder @param {boolean} confirmKill @returns {any[]} */
  static folderItems(folder, confirmKill) {
    const space = folder.rows.find((/** @type {any} */ row) => row.space)?.space ?? null;
    const items = /** @type {any[]} */ ([{ label: "New tab here", icon: "plus", act: { type: "newTab", folder: folder.path, space } }]);
    if (folder.isRepo) {
      items.push({ label: "Show git changes", icon: "branch", act: { type: "scm", path: folder.path, name: folder.name } });
    }
    const closableRows = folder.rows.filter((/** @type {any} */ row) => !row.attachOnly);
    if (closableRows.length > 0) {
      items.push({
        label: "Close all", icon: "trash", danger: true,
        act: { type: "close", title: `Close everything in ${folder.name}?`, rows: closableRows.map(RunningMenu.brief), confirmKill, direct: true },
      });
    }
    return items;
  }

  /** @param {string} title @param {string} subtitle @param {any[]} items @returns {void} */
  static open(title, subtitle, items) {
    const height = RunningMenu.HEAD_PX + items.length * RunningMenu.ROW_PX + RunningMenu.PAD_PX;
    openOverlay({ mod: RunningMenu.MOD, kind: "popup", width: RunningMenu.WIDTH, height, props: { menu: { title, subtitle, items } } });
  }

  /** @param {any} act @returns {void} */
  static fire(act) {
    const actions = /** @type {Record<string, () => void>} */ ({
      focus: () => RunningMenu.focusRow(act.row),
      newTab: () => RunningMenu.newTab(act.folder, act.space),
      scm: () => RunningMenu.showChanges(act.path, act.name),
      agentCommand: () => void RunningMenu.agentCommand(act.row, act.command),
      interrupt: () => void RunningMenu.interrupt(act.row),
      close: () => RunningMenu.closeRows(act.title, act.rows, act.confirmKill, act.direct),
    });
    actions[act.type]?.();
  }

/** @param {any} menu @param {any} cx */
  constructor(menu, cx) {
    this.menu = menu;
    this.selected = 0;
    this.focus = cx.focus_handle();
    this.focus.focus();
  }

  /** @param {number} index @returns {void} */
  choose(index) {
    const item = this.menu.items[index];
    closeOverlay(props()?.overlay);
    if (item) {
      RunningMenu.fire(item.act);
    }
  }

  /** @param {{key: string}} event @param {any} cx @returns {void} */
  onKey(event, cx) {
    const last = this.menu.items.length - 1;
    const moves = /** @type {Record<string, number>} */ ({ down: 1, up: -1 });
    if (event.key in moves) {
      this.selected = Math.min(last, Math.max(0, this.selected + moves[event.key]));
      cx.stop_propagation();
      cx.notify();
      return;
    }
    if (event.key === "enter") {
      this.choose(this.selected);
    }
    if (event.key === "escape") {
      closeOverlay(props()?.overlay);
    }
  }

  /** @param {Record<string, `#${string}`>} t @param {any} item @param {number} index @returns {any} */
  row(t, item, index) {
    const color = item.danger ? t.ansi1 : t.foreground;
    return h_flex().id(`menu-${index}`).h(RunningMenu.ROW_PX).px(8).gap(8).items_center().rounded(6).cursor_pointer()
      .when(index === this.selected, (/** @type {any} */ el) => el.bg(t.selected))
      .hover((/** @type {any} */ style) => style.bg(t.hover))
      .on_click(() => this.choose(index))
      .child(Icon(item.icon, RunningMenu.ICON_PX).text_color(item.danger ? t.ansi1 : t.muted))
      .child(div().flex_1().truncate().text_size(TEXT.body).text_color(color).child(item.label));
  }

  /** @returns {any} */
  render() {
    const t = /** @type {Record<string, `#${string}`>} */ (theme());
    return v_flex().id("running-menu").size_full().p(4).bg(t.popover ?? t.surface).text_color(t.foreground)
      .track_focus(this.focus)
      .on_key_down((/** @type {{key: string}} */ event, /** @type {any} */ cx) => this.onKey(event, cx))
      .child(v_flex().px(8).pt(4).pb(6)
        .child(div().truncate().text_size(TEXT.small).font_semibold().child(this.menu.title ?? ""))
        .when(Boolean(this.menu.subtitle), (/** @type {any} */ el) => el.child(div().truncate().text_size(TEXT.caption).text_color(t.dim).child(this.menu.subtitle))))
      .children(this.menu.items.map((/** @type {any} */ item, /** @type {number} */ index) => this.row(t, item, index)));
  }
}

export default RunningMenu;
