import { View } from "gpui-kit";
import { TextareaState, InputState } from "gpui-base";
import { props, checking, nextCommand, window } from "herdr";
import { PollPacer, configuredPollMs } from "./poll-core.js";
import { panelMethods } from "./panel.js";
import { diffMethods } from "./diff.js";
import { diffConflictMethods } from "./diff-conflicts.js";
import { sectionMethods } from "./sections.js";
import { scmPopupMethods } from "./scm-popups.js";
import { confirmMethods } from "./actions.js";
import { loadIcons } from "./icons.js";
import { RepoMenu } from "./repo-picker.js";
import { ConfirmView } from "./ui.js";
import { featureEnabled, getSetting } from "./settings.js";
import { isGitWatched } from "./ws.js";
import * as blockedHost from "herdr";
import { blockedEditorNavigation, installBlockedFeatureHost, installBlockedFeatureToggle } from "./blocked-features.js";
import { preparedReviewRuntime } from "./blocked-feature-wiring.js";
import { blockedFeatureCapabilities } from "./blocked-features.js";
import { runBlockedCommand } from "./blocked-wiring-core.js";

/** @typedef {{repoMenu?: any, confirm?: any, overlay?: any, scmMenu?: any, scmAsk?: any, mode?: string, part?: string}} ViewOptions */

class HerdrVscodeChanges extends View {
  static FOLLOW_MS = 400;
  static REFRESH_MS = 10000;
  static WATCHED_REFRESH_MS = 60000;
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
    Object.assign(this.prototype, panelMethods, diffMethods, diffConflictMethods, sectionMethods, scmPopupMethods, confirmMethods);
  }

  /** @type {Record<string, string>} */
  static VIEW_COMMANDS = { viewAsTree: "tree", viewAsList: "flat" };
  // F7 and ⌥F5 move to the next or previous change in the diff view (goHunk).
  /** @type {Record<string, number>} */
  static CHANGE_STEPS = { nextChange: 1, prevChange: -1 };

  /** @param {ViewOptions} given @param {any} cx @returns {void} */
  init(given, cx) {
    const options = props() ?? given ?? {};
    loadIcons(/** @type {any} */ (this), cx);
    if (options.repoMenu) {
      this.repoMenu = options.repoMenu;
      return;
    }
    if (options.confirm) {
      this.initConfirm(options, cx);
      return;
    }
    if (options.scmMenu || options.scmAsk) {
      /** @type {any} */ (this).initScmPopup(options, cx);
      return;
    }
    if (options.mode === HerdrVscodeChanges.VIEW_MODE) {
      this.mode = HerdrVscodeChanges.VIEW_MODE;
      const blocked = blockedFeatureCapabilities();
      if (blocked.merge) {
        runBlockedCommand(blocked, { command: "view.mergeEditor", groupId: options.groupId, layout: options.layout });
      }
      if (!checking()) {
        /** @type {any} */ (this).initDiff(options, cx);
        installBlockedFeatureToggle(featureEnabled);
        installBlockedFeatureHost("editorInlineUi", blockedHost);
        const navigation = blockedEditorNavigation();
        if (navigation && featureEnabled("reviewDecorations")) {
          preparedReviewRuntime(navigation, options.reviews ?? []);
        }
        cx.spawn(async (/** @type {any} */ cx) => {
          for (;;) {
            const step = HerdrVscodeChanges.CHANGE_STEPS[/** @type {string} */ (await nextCommand())];
            if (step) {
              /** @type {any} */ (this).goHunk(step, cx);
            }
          }
        });
      }
      return;
    }
    this.part = options.part === HerdrVscodeChanges.HISTORY_PART ? HerdrVscodeChanges.HISTORY_PART : HerdrVscodeChanges.CHANGES_PART;
    /** @type {any} */ (this).initPanelView(cx);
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
    const state = TextareaState.new({ placeholder: `Message (Enter to commit, Alt+Enter for a new line${where})`, rows: HerdrVscodeChanges.MESSAGE_ROWS });
    state.set_auto_grow(HerdrVscodeChanges.MESSAGE_MIN_ROWS, HerdrVscodeChanges.MESSAGE_MAX_ROWS);
    return state;
  }

  /** @returns {void} */
  syncPlaceholder() {
    if (this.placeholderBranch === /** @type {any} */ (this).branch || this.message.value()) {
      return;
    }
    this.placeholderBranch = /** @type {any} */ (this).branch;
    this.message = HerdrVscodeChanges.messageState(/** @type {any} */ (this).branch);
    this.message.on("change", (/** @type {any} */ e, /** @type {any} */ cx) => /** @type {any} */ (this).onMessageChange(e, cx));
  }

  // One timer chain: the next read waits for the last one and backs off while the repo is
  // unchanged or git is slow. A hidden window reads nothing.
  /** @param {any} cx @returns {void} */
  scheduleRefresh(cx) {
    // A watched repo is refreshed by its file watcher: the timer is only a safety net, once a minute.
    const configuredMs = configuredPollMs(getSetting("polling", "sourceControlMs", HerdrVscodeChanges.REFRESH_MS), HerdrVscodeChanges.REFRESH_MS);
    this.pollPacer.baseMs = isGitWatched(/** @type {any} */ (this).root) ? Math.max(configuredMs, HerdrVscodeChanges.WATCHED_REFRESH_MS) : configuredMs;
    this.pollPacer.maxMs = Math.max(this.pollPacer.baseMs, HerdrVscodeChanges.REFRESH_MAX_MS);
    cx.timer.after(this.pollPacer.nextMs(), (/** @type {any} */ cx) => {
      if (window()?.visible !== false) {
        /** @type {any} */ (this).refresh(cx, true);
      }
      this.scheduleRefresh(cx);
    });
  }

  /** @param {any} cx @returns {void} */
  initPanelView(cx) {
    this.message = HerdrVscodeChanges.messageState(null);
    this.search = InputState.new({ placeholder: "Search commits" });
    /** @type {any} */ (this).initPanel(cx);
    /** @type {any} */ (this).initSections();
    if (checking()) {
      return;
    }
    cx.timer.every(HerdrVscodeChanges.FOLLOW_MS, (/** @type {any} */ cx) => /** @type {any} */ (this).followPanel(cx));
    cx.timer.every(HerdrVscodeChanges.COMMAND_MS, (/** @type {any} */ cx) => /** @type {any} */ (this).takeScmCommand(cx));
    this.pollPacer = new PollPacer({ baseMs: HerdrVscodeChanges.REFRESH_MS, maxMs: HerdrVscodeChanges.REFRESH_MAX_MS });
    this.scheduleRefresh(cx);
    // Key bindings and `herdr-app do herdr-vscode-changes.viewAsTree` (or .viewAsList).
    cx.spawn(async (/** @type {any} */ cx) => {
      for (;;) {
        const view = HerdrVscodeChanges.VIEW_COMMANDS[/** @type {string} */ (await nextCommand())];
        if (view) {
          /** @type {any} */ (this).setView(view, cx);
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
    if (/** @type {any} */ (this).scmMenu) {
      return /** @type {any} */ (this).renderScmMenu();
    }
    if (/** @type {any} */ (this).scmAsk) {
      return /** @type {any} */ (this).renderScmAsk();
    }
    return this.mode === HerdrVscodeChanges.VIEW_MODE ? /** @type {any} */ (this).renderDiff() : /** @type {any} */ (this).renderPanel();
  }
}

export default HerdrVscodeChanges;
