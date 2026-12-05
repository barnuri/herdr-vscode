import * as herdr from "herdr";
import { View, div } from "gpui-kit";
import { InputState } from "gpui-base";
import { props, checking, nextCommand, window, shared } from "herdr";
import { PollPacer } from "./poll-core.js";
import { treeMethods } from "./tree.js";
import { previewMethods, EOL_TARGET_KEY } from "./preview.js";
import { timelineMethods } from "./timeline.js";
import { openEditorsMethods } from "./open-editors.js";
import { loadIcons } from "./icons.js";
import { findMethods } from "./find.js";
import { untitledMethods } from "./untitled.js";
import { fileMenuMethods } from "./file-menu.js";
import { conflictMethods } from "./conflicts.js";
import { editMethods } from "./edit.js";
import SaveAsDialog from "./save-as-dialog.js";
import { lspMethods } from "./lsp.js";
import { debugMethods } from "./debug.js";
import { featureEnabled, getSetting, setSetting, whenSettings } from "./settings.js";
import * as blockedHost from "herdr";
import { blockedEditorNavigation, blockedInlineAi, blockedLanguageService, blockedLanguageUi, blockedSemanticTokens, installBlockedFeatureHost, installBlockedFeatureToggle } from "./blocked-features.js";
import { languageRegistrations, preparedLanguageRuntime, preparedPeekRuntime } from "./blocked-feature-wiring.js";
import { preparedCommandRuntime } from "./blocked-feature-palettes.js";
import { blockedOwnerRegistration } from "./blocked-features.js";
import { encodingCommand } from "./encoding-core.js";
import { openFilePicker } from "./link.js";

class HerdrVscodeFiles extends View {
  static FOLLOW_MS = 400;
  static REFRESH_MS = 10000;
  static REFRESH_MAX_MS = 60000;
  static MODE_VIEW = "view";
  static MODE_TIMELINE = "timeline";
  static MODE_OPEN_EDITORS = "openEditors";
  static MODE_DEBUG = "debug";

  /** @param {any} given @param {any} cx */
  init(given, cx) {
    const initProps = props() ?? given ?? {};
    whenSettings(cx);
    if (initProps.fileMenu) {
      this.fileMenu = initProps.fileMenu;
      return;
    }
    if (initProps.menu) {
      this.menu = initProps.menu;
      return;
    }
    if (/** @type {any} */ (this).initLspPopup(initProps)) {
      return;
    }
    if (initProps.saveAs) {
      this.saveAs = new SaveAsDialog(initProps.saveAs, cx);
      return;
    }
    loadIcons(/** @type {any} */ (this), cx);
    if (initProps.section === HerdrVscodeFiles.MODE_OPEN_EDITORS) {
      this.mode = HerdrVscodeFiles.MODE_OPEN_EDITORS;
      /** @type {any} */ (this).initOpenEditors(initProps, cx);
      return;
    }
    if (initProps.section === HerdrVscodeFiles.MODE_DEBUG) {
      this.mode = HerdrVscodeFiles.MODE_DEBUG;
      if (!checking()) {
        /** @type {any} */ (this).initDebug(initProps, cx);
      }
      return;
    }
    if (initProps.section === HerdrVscodeFiles.MODE_TIMELINE) {
      this.initTimelineMode(initProps, cx);
      return;
    }
    if (initProps.mode === HerdrVscodeFiles.MODE_VIEW) {
      this.initViewMode(initProps, cx);
      return;
    }
    this.initTreeMode(cx);
  }

  /** @param {any} initProps @param {any} cx */
  initTimelineMode(initProps, cx) {
    this.mode = HerdrVscodeFiles.MODE_TIMELINE;
    if (!checking()) {
      /** @type {any} */ (this).initTimeline(initProps, cx);
    }
  }

  /** @param {any} initProps @param {any} cx */
  initViewMode(initProps, cx) {
    this.mode = HerdrVscodeFiles.MODE_VIEW;
    installBlockedFeatureToggle(featureEnabled);
    installBlockedFeatureHost("languageIntelligence", blockedHost);
    installBlockedFeatureHost("editorInlineUi", blockedHost);
    installBlockedFeatureHost("inlineAi", blockedHost);
    const service = blockedLanguageService();
    const ui = blockedLanguageUi("popup") ?? blockedLanguageUi("hover") ?? blockedLanguageUi("inlineWidget") ?? blockedLanguageUi("decoration") ?? blockedLanguageUi("ghostText");
    this.blockedLanguage = languageRegistrations({ service, ui }).length ? { service, ui } : null;
    this.blockedLanguageNavigation = blockedEditorNavigation();
    this.blockedInlineAi = blockedInlineAi();
    this.blockedSemanticTokens = blockedSemanticTokens();
    if (checking()) {
      return;
    }
    /** @type {any} */ (this).initPreview(initProps, cx);
    cx.spawn(async (/** @type {any} */ cx) => {
      for (;;) {
        this.handleCommand(await nextCommand(), cx);
        cx.notify();
      }
    });
  }

  /** @param {string} command @param {any} cx */
  handleCommand(command, cx) {
    if (command === "focus") {
      if (this.mode === HerdrVscodeFiles.MODE_VIEW) {
        /** @type {any} */ (this).rememberSavePane();
      }
      return;
    }
    if (command === "save" || command === "saveWithoutFormatting" || command === "revertFile") {
      const view = /** @type {any} */ (this);
      if (view.receivesActiveFileCommand()) {
        if (command === "revertFile") {
          view.revert(cx);
        } else {
          view.save(cx, { withoutFormatting: command === "saveWithoutFormatting" });
        }
      }
      return;
    }
    if (this.mode === HerdrVscodeFiles.MODE_VIEW && /** @type {any} */ (this).debugPalette(command, cx)) {
      return;
    }
    const encoded = encodingCommand(command);
    if (encoded) {
      const view = /** @type {any} */ (this);
      if (view.receivesActiveFileCommand()) {
        if (encoded.action === "reopen") {
          view.reopenWithEncoding(cx, encoded.encoding);
        } else {
          view.save(cx, { encoding: encoded.encoding });
        }
      }
      return;
    }
    const editor = blockedOwnerRegistration("editorIntegrations", herdr, featureEnabled);
    if (editor?.commands.some((item) => item.id === command)) {
      /** @type {any} */ (this).preparedEditorCommand = { command, at: Date.now() };
      cx.notify();
      return;
    }
    const notebook = blockedOwnerRegistration("notebooks", herdr, featureEnabled);
    if (notebook?.commands.some((item) => item.id === command)) {
      /** @type {any} */ (this).preparedNotebookCommand = { command, at: Date.now() };
      cx.notify();
      return;
    }
    if (command === "openFile") {
      openFilePicker();
      return;
    }
    if (command === "edit") {
      /** @type {any} */ (this).editCommand(cx);
    }
    if (this.mode === HerdrVscodeFiles.MODE_VIEW && /** @type {any} */ (this).isLspCommand(command)) {
      /** @type {any} */ (this).lspCommand(command, cx);
    }
    if (this.blockedLanguage && languageRegistrations(this.blockedLanguage).some((entry) => entry.id === command)) {
      const capability = preparedCommandRuntime(command);
      if (capability) {
        preparedLanguageRuntime({ service: this.blockedLanguage.service, ui: capability }, this.editor, /** @type {any} */ (this).blockedLanguageRequest ?? {});
      }
    }
    if (command === "showPeek" && this.blockedLanguageNavigation) {
      preparedPeekRuntime(this.blockedLanguageNavigation, /** @type {any} */ (this).blockedPeekRows ?? []);
    }
    const file = /** @type {any} */ (this).file;
    if (command === "eol" && file && shared(EOL_TARGET_KEY) === `${file.root}/${file.rel}`) {
      /** @type {any} */ (this).toggleEol(cx);
    }
    if (this.mode === HerdrVscodeFiles.MODE_VIEW && (command === "find" || command === "replace")) {
      /** @type {any} */ (this).openFind(cx, { replace: command === "replace" });
    }
    if (command === "toggleWordWrap") {
      setSetting("editor", "wordWrap", getSetting("editor", "wordWrap", false) !== true);
    }
    if (this.mode === HerdrVscodeFiles.MODE_VIEW && (command === "findNext" || command === "findPrev")) {
      if (this.findOpen) {
        /** @type {any} */ (this).findStep(cx, command === "findPrev");
      } else {
        /** @type {any} */ (this).openFind(cx);
      }
    }
    if (this.mode === HerdrVscodeFiles.MODE_VIEW) {
      if (!/** @type {any} */ (this).conflictCommand(command, cx)) {
        /** @type {any} */ (this).runEditCommand(command, cx, {});
      }
    }
  }

  /** @param {any} cx */
  initTreeMode(cx) {
    this.filterState = InputState.new({ placeholder: "Filter files" });
    /** @type {any} */ (this).initTree(cx);
    if (checking()) {
      return;
    }
    cx.timer.every(HerdrVscodeFiles.FOLLOW_MS, (/** @type {any} */ cx) => {
      if (featureEnabled("explorer")) {
        /** @type {any} */ (this).followTree(cx);
      }
    });
    this.reloadPacer = new PollPacer({ baseMs: HerdrVscodeFiles.REFRESH_MS, maxMs: HerdrVscodeFiles.REFRESH_MAX_MS });
    this.scheduleReload(cx);
  }

  // One timer chain: the next reload waits for the last one and backs off while the tree and its git
  // marks are unchanged or git is slow. A hidden window reloads nothing.
  /** @param {any} cx */
  scheduleReload(cx) {
    cx.timer.after(this.reloadPacer.nextMs(), (/** @type {any} */ cx) => {
      if (featureEnabled("explorer") && window()?.visible !== false) {
        /** @type {any} */ (this).reload(cx, true);
      }
      this.scheduleReload(cx);
    });
  }

  async close() {
    this.saveAs?.close();
  }

  render() {
    if (/** @type {any} */ (this).lspList || /** @type {any} */ (this).lspRename) {
      return /** @type {any} */ (this).renderLspPopup();
    }
    if (this.saveAs) {
      return this.saveAs.render();
    }
    if (this.fileMenu) {
      return /** @type {any} */ (this).renderFileMenu();
    }
    if (this.menu) {
      return /** @type {any} */ (this).renderMenu();
    }
    if (this.mode === HerdrVscodeFiles.MODE_VIEW) {
      const notebook = blockedOwnerRegistration("notebooks", herdr, featureEnabled);
      const file = /** @type {any} */ (this).file;
      if (notebook && file?.rel?.endsWith(".ipynb")) {
        return div().id("notebook-editor").size_full().child(notebook.views[0].title);
      }
      return /** @type {any} */ (this).renderPreview();
    }
    if (this.mode === HerdrVscodeFiles.MODE_OPEN_EDITORS) {
      return /** @type {any} */ (this).renderOpenEditors();
    }
    if (this.mode === HerdrVscodeFiles.MODE_DEBUG) {
      return /** @type {any} */ (this).renderDebug();
    }
    if (this.mode === HerdrVscodeFiles.MODE_TIMELINE) {
      return /** @type {any} */ (this).renderTimeline();
    }
    return /** @type {any} */ (this).renderTree();
  }
}

Object.assign(HerdrVscodeFiles.prototype, treeMethods, previewMethods, findMethods, timelineMethods, openEditorsMethods, untitledMethods, fileMenuMethods, conflictMethods, editMethods, lspMethods, debugMethods);
export default HerdrVscodeFiles;
