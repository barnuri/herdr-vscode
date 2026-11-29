import { View } from "gpui-kit";
import { TextareaState, InputState } from "gpui-base";
import { props, checking, nextCommand, window } from "herdr";
import { PollPacer } from "./poll-core.js";
import { panelMethods } from "./panel.js";
import { diffMethods } from "./diff.js";
import { sectionMethods } from "./sections.js";
import { scmPopupMethods } from "./scm-popups.js";
import { confirmMethods } from "./actions.js";
import { loadIcons } from "./icons.js";
import { RepoMenu } from "./repo-picker.js";
import { ConfirmView } from "./ui.js";

/** @typedef {{repoMenu?: any, confirm?: any, overlay?: any, scmMenu?: any, scmAsk?: any, mode?: string, part?: string}} ViewOptions */

class HerdrVscodeChanges extends View {
  static FOLLOW_MS = 400;
  static REFRESH_MS = 10000;
  // An unchanged repo backs off to this; a slow git call stretches it further.
  static REFRESH_MAX_MS = 60000;
  static COMMAND_MS = 50;
  static VIEW_MODE = "view";
  static MESSAGE_ROWS = 1;
  static MESSAGE_MIN_ROWS = 1;
  static MESSAGE_MAX_ROWS = 10;

  static HISTORY_PART = "history";
  static CHANGES_PART = "changes";

  static {
    Object.assign(this.prototype, panelMethods, diffMethods, sectionMethods, scmPopupMethods, confirmMethods);
  }

  static VIEW_COMMANDS = { viewAsTree: "tree", viewAsList: "flat" };

  /** @param {ViewOptions} given @param {any} cx @returns {void} */
  init(given, cx) {
    const options = props() ?? given ?? {};
    loadIcons(this, cx);
    if (options.repoMenu) {
      this.repoMenu = options.repoMenu;
      return;
    }
    if (options.confirm) {
      this.initConfirm(options, cx);
      return;
    }
    if (options.scmMenu || options.scmAsk) {
      this.initScmPopup(options, cx);
      return;
    }
    if (options.mode === HerdrVscodeChanges.VIEW_MODE) {
      this.mode = HerdrVscodeChanges.VIEW_MODE;
      if (!checking()) {
        this.initDiff(options, cx);
      }
      return;
    }
    this.part = options.part === HerdrVscodeChanges.HISTORY_PART ? HerdrVscodeChanges.HISTORY_PART : HerdrVscodeChanges.CHANGES_PART;
    this.initPanelView(cx);
  }

  /** @param {ViewOptions} options @param {any} cx @returns {void} */
  initConfirm(options, cx) {
    this.confirmSpec = options.confirm;
    this.confirmOverlay = options.overlay;
    this.confirmFocus = cx.focus_handle();
    this.confirmFocus.focus();
  }

  // VS Code's placeholder names the branch. A placeholder is fixed, so a new branch makes a new
  // (still empty) message box.
  /** @param {string|null} branch @returns {any} */
  static messageState(branch) {
    const where = branch ? ` on "${branch}"` : "";
    const state = TextareaState.new({ placeholder: `Message (⌘Enter to commit${where})`, rows: HerdrVscodeChanges.MESSAGE_ROWS });
    state.set_auto_grow(HerdrVscodeChanges.MESSAGE_MIN_ROWS, HerdrVscodeChanges.MESSAGE_MAX_ROWS);
    return state;
  }

  /** @returns {void} */
  syncPlaceholder() {
    if (this.placeholderBranch === this.branch || this.message.value()) {
      return;
    }
    this.placeholderBranch = this.branch;
    this.message = HerdrVscodeChanges.messageState(this.branch);
    this.message.on("change", (_e, cx) => cx.notify());
  }

  // One timer chain: the next read waits for the last one and backs off while the repo is
  // unchanged or git is slow. A hidden window reads nothing.
  /** @param {any} cx @returns {void} */
  scheduleRefresh(cx) {
    cx.timer.after(this.pollPacer.nextMs(), (cx) => {
      if (window()?.visible !== false) {
        this.refresh(cx, true);
      }
      this.scheduleRefresh(cx);
    });
  }

  /** @param {any} cx @returns {void} */
  initPanelView(cx) {
    this.message = HerdrVscodeChanges.messageState(null);
    this.search = InputState.new({ placeholder: "Search commits" });
    this.initPanel(cx);
    this.initSections();
    if (checking()) {
      return;
    }
    cx.timer.every(HerdrVscodeChanges.FOLLOW_MS, (cx) => this.followPanel(cx));
    cx.timer.every(HerdrVscodeChanges.COMMAND_MS, (cx) => this.takeScmCommand(cx));
    this.pollPacer = new PollPacer({ baseMs: HerdrVscodeChanges.REFRESH_MS, maxMs: HerdrVscodeChanges.REFRESH_MAX_MS });
    this.scheduleRefresh(cx);
    // Key bindings and `herdr-app do herdr-vscode-changes.viewAsTree` (or .viewAsList).
    cx.spawn(async (cx) => {
      for (;;) {
        const view = HerdrVscodeChanges.VIEW_COMMANDS[await nextCommand()];
        if (view) {
          this.setView(view, cx);
        }
      }
    });
  }

  /** @returns {any} */
  render() {
    if (this.repoMenu) {
      return RepoMenu(this);
    }
    if (this.confirmSpec) {
      return ConfirmView(this);
    }
    if (this.scmMenu) {
      return this.renderScmMenu();
    }
    if (this.scmAsk) {
      return this.renderScmAsk();
    }
    return this.mode === HerdrVscodeChanges.VIEW_MODE ? this.renderDiff() : this.renderPanel();
  }
}

export default HerdrVscodeChanges;
