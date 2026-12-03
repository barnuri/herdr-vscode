import { openOverlay, shared, setShared, spaces, panes, run, exec, writeTextFile } from "herdr";
import { randomUUID } from "crypto";
import { SAVE_AS_KEY, untitledDirtyKey, untitledFile, matchesUntitledBuffer, finishSaveAs } from "./untitled-core.js";
import { editorFileKey } from "./editor-status-core.js";
import { applyDefaultEol, saveSelection, saveTransform } from "./text-core.js";
import { keptTabs, UNTITLED_PENDING_KEY } from "./tabs.js";
import { logError, toast } from "./log.js";
import { bump } from "./ws.js";
import { recordSave } from "./local-history.js";

const MOD = "herdr-vscode-files";
const KEPT_KEY = "herdr-vscode.tabs.kept";
const DIALOG_WIDTH = 540;
const DIALOG_HEIGHT = 190;
const SAVED_TOAST_MS = 1500;

/** @type {Object<string, any>} */
export const untitledMethods = {
  /** @param {any} cx */
  initUntitled(cx) {
    const spec = this.untitledSpec;
    const kept = keptTabs();
    const allSpaces = spaces();
    const filePanes = panes().filter((pane) => pane.mod === MOD);
    const pane = filePanes.find((candidate) => matchesUntitledBuffer(kept[candidate.tab]?.value, spec.id ?? candidate.tab))
      ?? filePanes.find((candidate) => !kept[candidate.tab] && allSpaces.some((space) => (!this.viewSpace || space.id === this.viewSpace) && space.tabs.some((tab) => tab.id === candidate.tab && tab.name === spec.name)));
    if (!pane) {
      return;
    }
    this.myTab = pane.tab;
    this.editorPane = pane.pane;
    this.fixed = true;
    this.previewLocked = true;
    const previous = kept[pane.tab]?.value;
    if (previous && !previous.untitled) {
      this.propsFile = previous;
      this.mdCode = true;
      return;
    }
    this.untitled = { ...spec, id: spec.id ?? pane.tab };
    this.file = previous ?? untitledFile(this.untitled);
    this.fileKey = editorFileKey(this.file);
    setShared(KEPT_KEY, { ...kept, [pane.tab]: { mod: MOD, value: this.file } });
    const pending = /** @type {{id: string}|null} */ (shared(UNTITLED_PENDING_KEY));
    if (spec.id && pending?.id === spec.id) {
      setShared(UNTITLED_PENDING_KEY, null);
    }
    this.text = "";
    this.lines = [""];
    this.hunks = [];
    this.startEdit(cx);
  },

  untitledDirtyKey() {
    return this.untitled ? untitledDirtyKey(this.untitled.id) : null;
  },

  /** @param {{withoutFormatting: boolean, onComplete?: (saved: boolean) => void}} options */
  openSaveAs(options) {
    if (this.saveAsToken) {
      return;
    }
    this.saveAsToken = `${this.untitled.id}:${randomUUID()}`;
    this.saveAsOptions = options;
    const spec = { token: this.saveAsToken, folder: this.untitled.folder, suggested: this.untitled.name };
    openOverlay({ mod: MOD, kind: "dialog", width: DIALOG_WIDTH, height: DIALOG_HEIGHT, props: { saveAs: spec } });
  },

  /** @param {any} cx */
  takeSaveAsAnswer(cx) {
    if (!this.saveAsToken || !this.untitled) {
      return;
    }
    const answers = /** @type {Record<string, string|null>} */ (shared(SAVE_AS_KEY) ?? {});
    const token = this.saveAsToken;
    if (!Object.hasOwn(answers, token)) {
      return;
    }
    const path = answers[token];
    delete answers[token];
    const { withoutFormatting, onComplete } = this.saveAsOptions;
    this.saveAsToken = null;
    this.saveAsOptions = null;
    setShared(SAVE_AS_KEY, answers);
    if (!path) {
      onComplete?.(false);
      return;
    }
    this.saving = true;
    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        const saved = await this.writeUntitled(path, withoutFormatting, cx);
        onComplete?.(saved);
      } finally {
        this.saving = false;
        cx.notify();
      }
    });
  },

  /** @param {string} path @param {boolean} withoutFormatting @param {any} cx */
  async writeUntitled(path, withoutFormatting, cx) {
    const { editor, file, saved } = this;
    const typed = editor.value();
    const cut = path.lastIndexOf("/");
    const value = { root: path.slice(0, cut) || "/", rel: path.slice(cut + 1), on: /** @type {null} */ (null), bufferId: file.bufferId };
    let written;
    try {
      const mkdir = await exec("mkdir", ["-p", value.root]);
      if (mkdir.code !== 0) {
        throw new Error(mkdir.stderr.trim() || "Could not create the destination folder.");
      }
      const formatted = await this.formatForSave(value, typed, withoutFormatting);
      written = saveTransform(applyDefaultEol(formatted, saved, this.defaultEol), this.saveTransformOptions());
      // A null expected value requires the destination not to exist.
      await writeTextFile(path, written, null);
    } catch (error) {
      this.saveFailure(typed, "error", error);
      return false;
    }
    const current = editor.value();
    const transition = finishSaveAs(typed, current, written);
    const draft = this.clearBufferRecovery(file);
    this.setDirty(false);
    const mode = this.modePick();
    setShared(KEPT_KEY, { ...keptTabs(), [this.myTab]: { mod: MOD, value } });
    run("tab.rename", { id: this.myTab, name: value.rel });
    this.untitled = null;
    this.propsFile = value;
    this.file = value;
    this.fileKey = editorFileKey(value);
    this.setModePick(mode);
    this.saved = written;
    this.mdCode = true;
    this.failedSaveText = undefined;
    this.recoveredRevision = null;
    this.writable = true;
    if (transition.replace) {
      this.applyBaselineEdit(current, saveSelection(current, written, editor.selected_range()), cx);
    }
    this.applyText(value, written, cx);
    this.finishRecoveryWrite(value, editor, written);
    this.publishEditorStatus();
    bump(value.root);
    void recordSave(path, written, "save").then((entry) => entry && bump(value.root));
    const cleared = await draft;
    logErrorIfDraftRemains(cleared, file.rel);
    toast(MOD, { title: `Saved ${value.rel}`, body: path, level: "success", timeout: SAVED_TOAST_MS });
    return true;
  },
};

/** @param {boolean} cleared @param {string} name */
function logErrorIfDraftRemains(cleared, name) {
  if (!cleared) {
    logError(MOD, "Could not clear the Untitled draft after Save As", name);
  }
}
