import { div, image } from "gpui-kit";
import { v_flex, h_flex, v_virtual_list, Scrollbar, TextView, VirtualListScrollHandle, EditorState, Editor } from "gpui-base";
import { theme, writeTextFile, exec, hc, appHome, shared, setShared, window, focused, panes, spaces } from "herdr";
import { randomUUID } from "crypto";
import { git, bump, changedAt } from "./ws.js";
import { parseBlame, heat, shortAge, NOT_COMMITTED, blameHover } from "./blame-core.js";
import { blameStatusText } from "./gitops-c3-core.js";
import { parseLog, LOG_FORMAT, parseHunks } from "./git-core.js";
import { LexCache, syntaxColors, editorSyntax } from "./syntax-core.js";
import { TEXT, Icon, IconButton, Message, codeFont, codeSize, codeLineHeight, codeWrap, tint } from "./ui.js";
import { editorLine, fileEditors, filePaneIdentity, keptTabs, recordEditorLocation, updateFileEditor, showInViewer, viewerValue, createFileEditor } from "./tabs.js";
import { resourceKey } from "./editor-tabs-core.js";
import { NAV_LINE_KEY, navFileKey, lineAtOffset } from "./nav-core.js";
import { AUTOSAVE_DEFAULT, AUTOSAVE_DELAY_MS, SAVE_ALL_KEY, autoSaveDue, filePreviewKind, isCurrentPreview, previewEditability, previewTextResult, windowDeactivated } from "./fileops-core.js";
import { saveTransform, saveSelection, applyDefaultEol, eolLabel, convertEol, fileLocation, currentFileJump, editorPosition, lineNumbersOn } from "./text-core.js";
import { featureEnabled, getSetting, setSetting, whenSettings } from "./settings.js";
import { logInfo, logError, progress, toast } from "./log.js";
import { EDITOR_RUN_SELECTION_KEY, EDITOR_RUN_SELECTION_MAX_AGE_MS, explicitSelection } from "./terminal-core.js";
import { linksIn, watchLinks, openMarkdownLink, linkedRunChildren, REVEAL_KEY } from "./links.js";
import { editorModeMethods } from "./editor-mode.js";
import { pasteImagePlan } from "./clipboard-render-core.js";
import { findHighlights, findMatches } from "./find-core.js";
import { blockedFeatureCapabilities } from "./blocked-features.js";
import { sendBlockedModalInput, setBlockedEditorDecorations } from "./blocked-wiring-core.js";
import { recordSave } from "./local-history.js";
import { encodeText, encodingLabel, normalizeEncoding } from "./encoding-core.js";
import { execOn, readEncoded, writeEncoded } from "./encoding-io.js";
import { writeRemoteFile } from "./remote-files-core.js";
import { bufferRecoveryKey, recoveryChunks, usesRecovery } from "./buffer-recovery-core.js";
import { latestRecovery, loadRecovery, writeRecovery } from "./local-buffer-recovery.js";
import { trackEditorChanges, fileEditCommandAction } from "./edit-core.js";
import { conflictChoice } from "./explorer-core.js";
import { activeEditorCapability } from "./editor-capability-runtime.js";
import { applyEditorWiringCommand, editorCommandTitles } from "./editor-wiring-core.js";
import { partialEditor } from "./blocked-features.js";
import { editorLinkDecorations, inlineBlameDecoration } from "./partial-feature-core.js";
import { CLOSE_EDITOR_KEY, CLOSE_READY_KEY, DIRTY_EDITORS_KEY, canFinishClose } from "./untitled-core.js";

const MOD = "herdr-vscode-files";
const CURSOR_KEY = "herdr-vscode-files.cursor";
const BLAME_W = 230;
const POLL_MS = 2000;
// The changed-lines gutter reads git (status + diff). Re-read it only when the file text or a repo
// change was seen, or after this long, so an open file costs no git process per poll.
const HUNKS_MAX_AGE_MS = 30000;
const FOLLOW_MS = 100;
const AUTOSAVE_TICK_MS = 250;
// Saves the clipboard's PNG to $PWD/$1 (never over an existing file) and prints "ok"; prints "none" when it holds no image.
const PASTE_IMAGE_SCRIPT = `[ -e "$1" ] && { echo exists; exit 0; }
osascript - "$PWD/$1" <<'APPLESCRIPT'
on run argv
  try
    set pngData to the clipboard as \u00abclass PNGf\u00bb
  on error
    return "none"
  end try
  set fh to open for access POSIX file (item 1 of argv) with write permission
  try
    set eof of fh to 0
    write pngData to fh
  end try
  close access fh
  return "ok"
end run
APPLESCRIPT`;
const MAX_LINES = 20000;
const MAX_CACHE_NAME = 150;
const FILE_HISTORY_COUNT = 100;
const LINE_HISTORY_COUNT = 50;
const MS_PER_SECOND = 1000;
const ISO_DATE_LENGTH = 10;
const SHORT_SHA = 8;
const CONFLICT_SCOPE = "conflict";
const GUTTER_RATIO = 3.6;
const GUTTER_PAD_RATIO = 0.9;
const CHAR_WIDTH_RATIO = 0.62;
const MIN_CODE_WIDTH = 300;
const MIN_BLAME_TEXT = 10;
const ADDED_LINE_ALPHA = "1c";
const SAVED_TOAST_MS = 1500;
const UNSAVED_TOAST_MS = 3000;
const SAVE_ERROR_TOAST_MS = 8000;
const HEAT_STEPS = [[0.9, "ansi1"], [0.7, "ansi3"], [0.45, "ansi2"], [0.2, "ansi4"]];
const DIRTY_KEY = "herdr-vscode.dirty";
// Line ending per open file ({ [abs]: "LF" | "CRLF" }) for the status bar item (ED-26), and the
// file the status bar asked to switch (EOL_TARGET_KEY, then the "eol" command).
export const EOL_KEY = `${MOD}.eol`;
export const EOL_TARGET_KEY = `${MOD}.eolTarget`;
// Before settings.json the blame toggle lived in this mod's localStorage: still the default.
const OLD_BLAME_KEY = "blame";
const HISTORY_FILE = "file";
const HISTORY_LINE = "line";
const UNTRACKED_HUNK = { newStart: 1, fresh: Infinity, kind: "added" };
const NO_BLAME = /no such path|not in the working tree|fatal: no such ref/i;
const STALE_WRITE = /the file changed (?:outside Herdr|while saving)/i;
// $1 source, $2 copy: copy only when different, so an unchanged image never reloads.
const COPY = 'mkdir -p -- "$(dirname -- "$2")" && { cmp -s -- "$1" "$2" || cp -- "$1" "$2"; }';

const fileName = (/** @type {any} */ rel) => rel.split("/").pop();

/** @param {{root: string, rel: string, on?: string}} file @param {unknown} [encoding] shared/encoding-core.js id */
const readDisk = (file, encoding = "utf8") => readEncoded(`${file.root}/${file.rel}`, encoding, { on: file.on }).catch(/** @returns {undefined} */ () => undefined);

const parentFolder = (/** @type {any} */ rel) => (rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "");

const commitDiffValue = (/** @type {any} */ file, /** @type {any} */ sha, /** @type {any} */ subject) => ({ root: file.root, on: file.on ?? null, path: file.rel, scope: "commit", sha, subject });

function cachePathFor(/** @type {any} */ abs) {
  return `mods/${MOD}/cache/${encodeURIComponent(abs).replace(/%/g, "_").slice(-MAX_CACHE_NAME)}`;
}

function markBarColor(/** @type {any} */ t, /** @type {any} */ mark) {
  const colors = /** @type {Record<string, any>} */ ({ added: t.ansi2, changed: t.ansi3, removed: t.ansi1 });
  return colors[mark] ?? null;
}

function blameText(/** @type {any} */ blame) {
  if (NOT_COMMITTED.test(blame.sha)) {
    return "You · Not committed yet";
  }
  return `${blame.author} · ${shortAge(blame.time)} · ${blame.summary}`;
}

function blameErrorText(/** @type {any} */ stderr) {
  if (NO_BLAME.test(stderr)) {
    return "Not committed yet: no blame.";
  }
  return stderr.trim() || "No blame here.";
}

function toolbarLink(/** @type {any} */ t, /** @type {any} */ id, /** @type {any} */ label, /** @type {any} */ onClick, /** @type {any} */ primary) {
  return div().id(id).px(8).h(22).flex().items_center().rounded(5).cursor_pointer().text_size(TEXT.caption)
    .when(primary, (el) => el.bg(t.solid ?? t.accent).text_color(t.solid_foreground ?? t.accent_foreground))
    .when(!primary, (el) => el.text_color(t.muted).hover((style) => style.bg(t.hover)))
    .on_click((_event, cx) => onClick(cx)).child(label);
}

export const previewMethods = /** @type {any} */ ({
  ...editorModeMethods,

  initPreview(/** @type {any} */ initProps, /** @type {any} */ cx) {
    this.initialEditorProps = initProps;
    this.viewSpace = initProps.space;
    this.previewGeneration = 0;
    this.scroller = VirtualListScrollHandle.new();
    this.initFind(cx);
    this.windowActive = window()?.active;
    this.seenSaveAll = shared(SAVE_ALL_KEY);
    cx.timer.every(AUTOSAVE_TICK_MS, (/** @type {any} */ cx) => this.tickSaveCommands(cx));
    // A tab opened directly (herdr-app do tab.new --mod herdr-vscode-files --props {...}) names its file.
    this.propsFile = initProps.file?.root && initProps.file?.rel ? initProps.file : null;
    // A kept tab (props.fixed) shows its own file and never follows the space's preview.
    this.fixed = Boolean(initProps.fixed && this.propsFile);
    this.previewLocked = this.fixed;
    this.mdCode = false;
    this.editorCapabilities = {
      selections: activeEditorCapability("editorSelections", featureEnabled),
      decorations: activeEditorCapability("editorDecorations", featureEnabled),
      viewport: activeEditorCapability("editorViewport", featureEnabled),
      options: activeEditorCapability("editorOptions", featureEnabled),
      caret: activeEditorCapability("editorCaret", featureEnabled),
      clipboardImage: activeEditorCapability("clipboardImage", featureEnabled),
      clipboardRich: activeEditorCapability("clipboardRich", featureEnabled),
      webview: activeEditorCapability("webview", featureEnabled),
    };
    this.availableWiredCommands = editorCommandTitles(this.editorCapabilities);
    this.forceBlame = initProps.blame === true;
    whenSettings(cx, (cx) => {
      const folding = featureEnabled("editorFolding");
      if (this.editorFolding !== folding && this.editor) {
        if (this.saving || this.recoveryLoading || this.conflict?.recovery || this.discarding) {
          return;
        }
        const range = this.editor.selected_range();
        const value = this.editor.value();
        const saved = this.saved;
        this.editor.release();
        this.editor = null;
        this.editorFolding = folding;
        this.startEdit(cx, { auto: true, checkRecovery: false });
        if (this.editor) {
          this.saved = saved;
          this.applyBaselineEdit(this.editor.value(), { text: value, start: range.start, end: range.end }, cx);
        }
      } else {
        this.editorFolding = folding;
      }
    });
    if (initProps.untitled?.name) {
      this.untitledSpec = initProps.untitled;
    }
    // Opened from a path link or `hv` (tools/hv): the Explorer reveals the file too.
    if (initProps.reveal && this.propsFile) {
      setShared(REVEAL_KEY, { abs: `${this.propsFile.root}/${this.propsFile.rel}`, root: this.propsFile.root, at: Date.now() });
    }
    watchLinks(cx);
    if (initProps.history === HISTORY_FILE || initProps.history === HISTORY_LINE) {
      this.wantHistory = initProps.history;
    }
    // The previewed file is cheap to check: follow a click at once, re-read the file every POLL_MS.
    cx.timer.every(FOLLOW_MS, (/** @type {any} */ cx) => this.syncPreview(cx));
    cx.timer.every(POLL_MS, (/** @type {any} */ cx) => {
      if (window()?.visible !== false) {
        this.syncPreview(cx, true);
      }
    });
    cx.timer.every(AUTOSAVE_TICK_MS, (/** @type {any} */ cx) => {
      this.takeFileMenuCommand(cx);
      this.takeEditorCommand(cx);
      this.takeRunSelection(cx);
      this.takeSaveAsAnswer(cx);
      this.takeCloseRequest(cx);
      this.syncFileSettings(cx);
      this.publishEditorStatus();
      this.lspTick(cx);
      this.takeLspRename(cx);
    });
    this.syncPreview(cx);
  },

  takeRunSelection(/** @type {any} */ cx) {
    const request = /** @type {{pane:string,address:string,at:number}|null} */ (shared(EDITOR_RUN_SELECTION_KEY));
    if (!request) {
      return;
    }
    if (Date.now() - request.at > EDITOR_RUN_SELECTION_MAX_AGE_MS) {
      setShared(EDITOR_RUN_SELECTION_KEY, null);
      return;
    }
    if (request.pane !== this.editorPane) {
      return;
    }
    setShared(EDITOR_RUN_SELECTION_KEY, null);
    const text = explicitSelection(request.pane, this.editorPane, this.editor);
    if (!text) {
      toast("herdr-vscode-files", { title: "No text selected in the file editor", level: "warning" });
      return;
    }
    cx.spawn(async () => {
      const stop = progress("herdr-vscode-files", "Sending selected text (waits for any protected draft)");
      try {
        const result = await hc(["send", request.address, "--", text]);
        if (result.code !== 0) {
          toast("herdr-vscode-files", { title: "Couldn't run the selected text", body: (result.stderr || result.stdout).trim(), level: "error" });
        }
      } finally {
        stop();
      }
    });
  },

  syncFileSettings(/** @type {any} */ cx) {
    if (typeof this.text !== "string") return;
    const context = this.settingsContext();
    const wrap = codeWrap(context);
    const indent = this.fileIndent(this.text);
    const appearance = JSON.stringify([codeFont(context), codeSize(context), codeLineHeight(context)]);
    if (wrap !== this.liveWrap || indent !== this.liveIndent || appearance !== this.liveAppearance) {
      this.liveWrap = wrap;
      this.liveIndent = indent;
      this.liveAppearance = appearance;
      this.editor?.set_soft_wrap(wrap);
      this.relayout(cx, false);
      cx.notify();
    }
    const blame = this.blamePick ?? (this.forceBlame || getSetting("files", "blame", localStorage.getItem(OLD_BLAME_KEY) === "1", context) === true);
    if (blame !== this.blameOn) {
      this.blameOn = blame;
      if (blame && !this.untitled && !this.blame) this.loadBlame(cx);
      cx.notify();
    }
  },

  hasEditorCapability(/** @type {keyof NonNullable<any>} */ name) {
    return this.editorCapabilities?.[name] ?? null;
  },

  bindEditor(/** @type {any} */ cx) {
    if (this.editorPane || this.bindingEditor || Date.now() < (this.bindRetryAt ?? 0)) {
      return;
    }
    this.bindingEditor = true;
    const props = this.initialEditorProps;
    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        const pane = await filePaneIdentity(props, null);
        if (!pane) {
          return;
        }
        this.editorPane = pane.pane;
        this.myTab = pane.tab;
        this.viewSpace ??= spaces().find((space) => space.tabs.some((tab) => tab.id === pane.tab))?.id;
        if (!fileEditors()[pane.pane]) {
          const value = this.untitledSpec ? null : this.propsFile ?? keptTabs()[pane.tab]?.value ?? viewerValue(MOD, this.viewSpace);
          updateFileEditor(pane.pane, { token: props.editorToken, preview: props.managed && !props.fixed, value, request: null, isolated: props.isolated || props.reveal || props.history || value?.virtual });
        }
        if (this.untitledSpec) {
          this.initUntitled(cx);
        }
        this.syncPreview(cx);
        this.rememberSavePane();
        cx.notify();
      } finally {
        this.bindingEditor = false;
        this.bindRetryAt = Date.now() + POLL_MS;
      }
    });
  },

  keepTab() {
    const editor = fileEditors()[this.editorPane];
    if (editor?.preview) {
      updateFileEditor(this.editorPane, { preview: false });
      this.fixed = true;
      this.previewLocked = true;
    }
  },

  togglePreviewLock(/** @type {any} */ cx) {
    const editor = fileEditors()[this.editorPane];
    if (!editor || editor.isolated || !resourceKey(this.file) || (this.editor && this.editor.value() !== this.saved)) {
      return;
    }
    updateFileEditor(this.editorPane, { preview: !editor.preview });
    this.syncPreview(cx);
    cx.notify();
  },

  resetFile(/** @type {any} */ value, /** @type {any} */ key) {
    this.previewGeneration += 1;
    this.editor?.release();
    this.editorFocused = false;
    this.defaultEol = undefined;
    this.encoding = undefined;
    this.editorChanges = null;
    this.recoveryLoading = false;
    this.recoveredRevision = null;
    this.conflict = null;
    this.confirmedDisk = undefined;
    this.failedSaveText = undefined;
    this.deferredSaveTransforms = false;
    this.saving = null;
    this.writable = null;
    this.editChecked = false;
    this.editWanted = false;
    this.previewRecoveryChecked = false;
    this.fileKey = key;
    this.file = value;
    this.blamePick = null;
    this.blameOn = undefined;
    this.imageCopy = null;
    this.text = undefined;
    this.problem = null;
    this.lines = null;
    this.truncated = false;
    this.hunks = [];
    this.hunksSeen = null;
    this.mdCode = false;
    this.selLine = null;
    this.selCol = null;
    this.pendingJump = null;
    this.editor = null;
    this.blame = null;
    this.heat = null;
    this.blameError = null;
    if (this.history) {
      this.history = this.history.kind === HISTORY_FILE ? { kind: HISTORY_FILE, items: null } : null;
    }
  },

  syncPreview(/** @type {any} */ cx, poll = false) {
    this.bindEditor(cx);
    if (this.untitled || (this.untitledSpec && !this.myTab)) {
      return;
    }
    const editor = fileEditors()[this.editorPane];
    const value = editor?.value ?? this.propsFile;
    if (editor) {
      this.fixed = this.previewLocked = !editor.preview;
    }
    if (!value?.rel) {
      return;
    }
    const key = navFileKey(value);
    const initial = !this.fileKey && this.propsFile && navFileKey(this.propsFile) === key;
    const switched = key !== this.fileKey;
    if (switched) {
      if (this.saving || this.recoveryLoading || this.conflict?.recovery || (this.editor && this.editor.value() !== this.saved)) {
        return;
      }
      this.resetFile(value, key);
      cx.notify();
    }
    const props = this.initialEditorProps;
    const request = editor?.request ?? (initial ? {
      id: props.editorToken ?? "initial", value: this.propsFile, line: props.line ?? props.file?.line, col: props.col ?? props.file?.col,
    } : null);
    const fresh = request?.value && navFileKey(request.value) === key && request.id !== this.editorRequest;
    const requestedEdit = fresh && request.edit;
    if (fresh) {
      this.editorRequest = request.id;
      this.editWanted = Boolean(requestedEdit);
      const location = fileLocation(request.line, request.col);
      this.pendingJump = location ? { key, generation: this.previewGeneration, ...location } : null;
      if (location && (this.editor || (this.lines && !this.problem))) {
        this.applyJump();
        cx.notify();
      }
    }
    this.publishLine();
    const keyForHistory = !editor?.isolated && resourceKey(value);
    if (fresh && this.viewSpace && keyForHistory && !request.history && focused()?.pane === this.editorPane) {
      recordEditorLocation(this.viewSpace, { key: keyForHistory, value, tab: this.myTab, pane: this.editorPane, name: request.name, line: editorLine(editor) ?? 1 }, Boolean(request.line));
    }
    if (!switched && !poll && !requestedEdit && !(fresh && this.pendingJump)) {
      return;
    }
    this.readPreview(cx);
  },

  /** @param {any} file @param {number} generation */
  currentPreview(file, generation) {
    return isCurrentPreview(generation, this.previewGeneration, file, this.file);
  },

  readPreview(/** @type {any} */ cx) {
    const { file, previewGeneration: generation } = this;
    // Deduplicate polls for this open without making a new open wait for an older read.
    if (!file || this.readingPreview === generation || (this.recoveryLoading && this.problem)) {
      return;
    }
    this.readingPreview = generation;
    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        if (!this.currentPreview(file, generation)) {
          return;
        }
        const kind = filePreviewKind(file.rel);
        if (kind === "image" || kind === "video") {
          this.pendingJump = null;
        }
        if (kind === "image") {
          await this.readImage(file, generation);
          return;
        }
        if (kind === "video") {
          return;
        }
        const readable = await this.readText(file, generation, cx);
        if (!this.currentPreview(file, generation)) {
          return;
        }
        if (readable) {
          cx.notify();
          await this.applyEditWanted(cx, file, generation);
          if (this.currentPreview(file, generation) && this.hunksStale(file)) {
            cx.notify();
            await this.loadHunks(file, generation);
          }
        } else if (!this.editor && this.problem && !this.previewRecoveryChecked && usesRecovery(file)) {
          this.previewRecoveryChecked = true;
          this.startEdit(cx, { auto: true, recoveryOnly: true });
        }
      } finally {
        if (this.currentPreview(file, generation)) {
          this.readingPreview = null;
          cx.notify();
        }
      }
    });
  },

  async readImage(/** @type {any} */ file, /** @type {number} */ generation) {
    if (file.on) {
      this.problem = "Images on another machine can't be shown here.";
      return;
    }
    const abs = `${file.root}/${file.rel}`;
    const copy = cachePathFor(abs);
    const result = await exec("sh", ["-c", COPY, "herdr-vscode-copy", abs, `${appHome()}/${copy}`]).catch(/** @returns {null} */ () => null);
    if (this.currentPreview(file, generation)) {
      this.problem = result?.code === 0 ? null : "Could not load this image.";
      this.imageCopy = result?.code === 0 ? copy : null;
    }
  },

  // showInViewer(..., { edit: true }) opens the file straight in Edit mode.
  // Files open editable like VS Code's: writable, local, not an image, not truncated, not rendered Markdown.
  async applyEditWanted(/** @type {any} */ cx, /** @type {any} */ file, /** @type {number} */ generation) {
    const editable = this.currentPreview(file, generation) && await this.canEdit();
    if (!this.currentPreview(file, generation)) {
      return;
    }
    const wanted = this.editWanted;
    this.editWanted = false;
    if (!editable || this.editor || (this.editChecked && !wanted)) {
      return;
    }
    this.editChecked = true;
    this.startEdit(cx, { auto: !wanted });
  },

  /** @param {any} file @param {boolean|null} [writable] */
  editability(file, writable) {
    return previewEditability({
      kind: filePreviewKind(file.rel), remote: false, markdownSource: Boolean(this.mdCode),
      hasText: typeof this.text === "string" && !this.problem, truncated: Boolean(this.truncated),
      writable: writable === undefined ? this.writable : writable,
    });
  },

  async canEdit() {
    const { file, previewGeneration: generation } = this;
    if (!file || file.untitled || !this.currentPreview(file, generation) || this.editability(file, null) !== "unchecked") {
      return false;
    }
    const check = await execOn("test", ["-w", `${file.root}/${file.rel}`], { on: file.on }).catch(/** @returns {any} */ () => null);
    if (!this.currentPreview(file, generation) || this.editability(file, null) !== "unchecked") {
      return false;
    }
    this.writable = check?.code === 0;
    return this.writable;
  },

  tickSaveCommands(/** @type {any} */ cx) {
    const active = window()?.active;
    const deactivated = windowDeactivated(this.windowActive, active);
    this.windowActive = active;
    const saveAll = shared(SAVE_ALL_KEY);
    if (saveAll !== this.seenSaveAll && !this.saving) {
      this.seenSaveAll = saveAll;
      this.save(cx, { all: true });
    }
    if (deactivated) {
      this.autoSaveTick(cx, "window");
    }
    this.autoSaveTick(cx, "delay");
  },

  autoSaveTick(/** @type {any} */ cx, /** @type {"delay"|"blur"|"window"} */ trigger) {
    if (!this.editor || this.untitled) {
      return;
    }
    const text = this.editor.value();
    if (autoSaveDue({
      mode: getSetting("files", "autoSave", AUTOSAVE_DEFAULT, this.settingsContext()),
      delay: getSetting("files", "autoSaveDelay", AUTOSAVE_DELAY_MS, this.settingsContext()),
      dirty: text !== this.saved, writable: this.writable, blocked: Boolean(this.saving || this.recoveryLoading || this.conflict?.recovery),
      text, failedText: this.failedSaveText, editedAt: this.editedAt ?? 0, now: Date.now(), trigger,
    })) {
      this.save(cx, { trigger });
    }
  },

  // The breadcrumbs (WB-17) show the symbol around the selected line of the space's file.
  shareCursor() {
    if (!this.file || !this.viewSpace) {
      return;
    }
    const all = /** @type {Record<string, unknown>} */ (shared(CURSOR_KEY) ?? {});
    setShared(CURSOR_KEY, { ...all, [this.viewSpace]: { root: this.file.root, rel: this.file.rel, line: this.selLine ?? null } });
  },

  applyJump() {
    const jump = currentFileJump(this.pendingJump, this.fileKey, this.previewGeneration);
    this.pendingJump = null;
    if (!jump) {
      return;
    }
    const text = this.editor?.value() ?? this.text;
    const { line, offset } = editorPosition(text, jump.line, jump.col);
    if (filePreviewKind(this.file.rel) === "markdown") {
      this.mdCode = true;
    }
    this.selLine = this.editor ? line : Math.min(line, this.lines.length);
    this.selCol = jump.col;
    this.shareCursor();
    if (this.editor) {
      this.editor.set_selected_range({ start: offset, end: offset });
    } else {
      this.scroller.scroll_to_item(this.selLine - 1, "center");
    }
  },

  // An open editor follows a jump too (Go to Line, Go Back, a reopened tab).
  cursorToLine() {
    if (!this.editor || !this.selLine) {
      return;
    }
    const at = editorPosition(this.editor.value(), this.selLine, this.selCol).offset;
    this.editor.set_selected_range({ start: at, end: at });
  },

  publishLine() {
    if (!this.editorPane || !this.file?.rel) {
      return;
    }
    const range = this.editor?.selected_range();
    const jump = currentFileJump(this.pendingJump, this.fileKey, this.previewGeneration);
    const line = jump?.line ?? (range ? lineAtOffset(this.editor.value(), range.start) : this.selLine ?? 1);
    const file = navFileKey(this.file);
    const all = /** @type {Record<string, { file: string, line: number | null }>} */ (shared(NAV_LINE_KEY) ?? {});
    if (all[this.editorPane]?.file === file && all[this.editorPane]?.line === line) {
      return;
    }
    setShared(NAV_LINE_KEY, { ...all, [this.editorPane]: { file, line } });
  },

  // Returns false when the file could not be read at all.
  async readText(/** @type {any} */ file, /** @type {number} */ generation, /** @type {any} */ cx) {
    const saved = this.saved;
    let errorMessage;
    const text = await readEncoded(`${file.root}/${file.rel}`, this.fileEncoding(), { on: file.on }).catch(/** @returns {undefined} */ (error) => {
      errorMessage = String(error);
      return undefined;
    });
    if (!this.currentPreview(file, generation) || this.saving || saved !== this.saved) {
      return false;
    }
    const { problem, changed } = previewTextResult(text, this.text, errorMessage);
    this.problem = problem;
    if (problem) {
      this.pendingJump = null;
      if (this.editor && this.editor.value() !== this.saved && !this.conflict?.recovery) {
        this.confirmedDisk = undefined;
        this.conflict = { key: this.fileKey, kind: text === null ? "missing" : "unreadable" };
      }
      return false;
    }
    this.previewRecoveryChecked = false;
    if (this.conflict?.kind === "missing" || this.conflict?.kind === "unreadable") {
      this.conflict = text === this.saved ? null : { key: this.fileKey, kind: "changed" };
    }
    if (this.confirmedDisk !== undefined && this.confirmedDisk !== text) {
      this.confirmedDisk = undefined;
    }
    if (this.conflict?.kind === "changed" && text === this.saved) {
      this.conflict = null;
    }
    if (changed) {
      this.applyText(file, text, cx);
    } else if (this.lines) {
      this.applyJump();
    }
    return true;
  },

  applyText(/** @type {any} */ file, /** @type {any} */ text, /** @type {any} */ cx) {
    this.problem = null;
    if (this.editor && this.editor.value() === this.saved && text !== this.saved && !this.conflict?.recovery) {
      const range = this.editor.selected_range();
      const before = this.saved;
      this.saved = text;
      this.applyBaselineEdit(before, saveSelection(before, text, range), cx);
    }
    this.text = text;
    const blocked = blockedFeatureCapabilities();
    if (this.editor && blocked.editor) {
      setBlockedEditorDecorations(blocked, this.editor, text);
    }
    this.publishEol(file, text);
    const laid = this.layoutText(file, text, MAX_LINES);
    this.lines = laid.lines;
    this.truncated = laid.truncated;
    this.lexed = new LexCache(this.lines, this.lexLanguage());
    if (this.blameOn && !file.untitled) {
      this.loadBlame(cx);
    }
    if (this.history?.kind === HISTORY_FILE && !this.history.items) {
      this.openHistory(HISTORY_FILE, cx);
    }
    this.applyJump();
    if (this.wantHistory) {
      this.openHistory(this.wantHistory, cx);
      this.wantHistory = null;
    }
  },

  /** @param {any} file @param {string} text */
  publishEol(file, text) {
    const abs = `${file.root}/${file.rel}`;
    const all = /** @type {Record<string, string>} */ (shared(EOL_KEY) ?? {});
    const eol = eolLabel(text, this.defaultEol ?? getSetting("files", "eol", "auto"));
    if (all[abs] !== eol) {
      setShared(EOL_KEY, { ...all, [abs]: eol });
    }
  },

  // Change End of Line Sequence (ED-26): rewrites the file with the other line ending. Unsaved
  // edits must be saved first, because the editor keeps its own copy of the text.
  toggleEol(/** @type {any} */ cx) {
    const { editor, file } = this;
    if (!file || file.on || file.untitled || this.saving || this.recoveryLoading || this.conflict?.recovery || typeof this.text !== "string") {
      return;
    }
    if (this.editor && this.editor.value() !== this.saved) {
      toast("herdr-vscode-files", /** @type {any} */ ({ title: "Unsaved changes", body: "Save (⌘S) before you change the line endings.", timeout: UNSAVED_TOAST_MS }));
      return;
    }
    const before = this.text;
    const typed = editor?.value();
    const next = convertEol(before, eolLabel(before, this.defaultEol) === "LF" ? "CRLF" : "LF");
    this.saving = true;
    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        await writeEncoded(`${file.root}/${file.rel}`, next, before, { from: this.fileEncoding(), to: this.fileEncoding() });
        this.saved = next;
        const current = editor?.value();
        if (editor && current === typed) {
          this.applyBaselineEdit(current, saveSelection(current, next, editor.selected_range()), cx);
        } else if (editor) {
          this.finishRecoveryWrite(file, editor, next);
        }
        this.applyText(file, next, cx);
        bump(file.root);
        toast("herdr-vscode-files", /** @type {any} */ ({ title: `Line endings: ${eolLabel(next)}`, level: "success", timeout: SAVED_TOAST_MS }));
      } catch (error) {
        toast("herdr-vscode-files", /** @type {any} */ ({ title: "Line endings not changed", body: String(/** @type {any} */ (error)?.message ?? error), level: "error", timeout: SAVE_ERROR_TOAST_MS }));
      } finally {
        this.saving = false;
        cx.notify();
      }
    });
  },

  // True when the changed-lines gutter must be read again: another file, other text, a repo change, or too old.
  hunksStale(/** @type {any} */ file) {
    const seen = this.hunksSeen;
    return !seen
      || seen.key !== `${file.on ?? ""}|${file.root}/${file.rel}`
      || seen.text !== this.text
      || seen.change !== changedAt()
      || Date.now() - seen.at > HUNKS_MAX_AGE_MS;
  },

  // Changed lines since HEAD; an untracked file is all new.
  async loadHunks(/** @type {any} */ file, /** @type {number} */ generation) {
    const text = this.text;
    const change = changedAt();
    const options = { cwd: file.root, on: file.on };
    const status = await git(["status", "--porcelain", "--", file.rel], options).catch(/** @returns {any} */ () => null);
    if (!this.currentPreview(file, generation)) {
      return;
    }
    /** @type {Array<ReturnType<typeof parseHunks>[number] | typeof UNTRACKED_HUNK>} */
    let hunks = [];
    if (status?.code === 0 && status.stdout.startsWith("??")) {
      hunks = [UNTRACKED_HUNK];
    } else if (status?.code === 0 && status.stdout.trim()) {
      const diff = await git(["diff", "-U0", "--no-ext-diff", "--no-textconv", "--no-color", "HEAD", "--", file.rel], options).catch(/** @returns {any} */ () => null);
      hunks = diff?.code === 0 ? parseHunks(diff.stdout) : [];
    }
    if (!this.currentPreview(file, generation) || this.text !== text) {
      return;
    }
    this.hunks = hunks;
    this.hunksSeen = { key: this.fileKey, text, change, at: Date.now() };
  },

  toggleBlame(/** @type {any} */ cx) {
    this.blameOn = !this.blameOn;
    this.blamePick = this.blameOn;
    setSetting("files", "blame", this.blameOn);
    if (this.blameOn) {
      this.loadBlame(cx);
    }
    cx.notify();
  },

  loadBlame(/** @type {any} */ cx) {
    const file = this.file;
    if (!file) {
      return;
    }
    cx.spawn(async (/** @type {any} */ cx) => {
      const result = await git(["blame", "--porcelain", "--", file.rel], { cwd: file.root, on: file.on }).catch(/** @returns {any} */ () => null);
      if (this.file !== file) {
        return;
      }
      if (result?.code === 0) {
        this.blame = parseBlame(result.stdout);
        this.heat = heat(this.blame);
        this.blameError = null;
      } else {
        this.blame = null;
        this.blameError = blameErrorText(result?.stderr ?? "");
      }
      cx.notify();
    });
  },

  // kind "file": commits that touched this file (following renames); "line": the selected line.
  openHistory(/** @type {any} */ kind, /** @type {any} */ cx) {
    const file = this.file;
    if (!file || (kind === HISTORY_LINE && !this.selLine)) {
      return;
    }
    const line = this.selLine;
    this.history = { kind, line, items: null };
    cx.notify();
    const args = kind === HISTORY_LINE
      ? ["log", "-n", String(LINE_HISTORY_COUNT), LOG_FORMAT, "--no-patch", `-L${line},${line}:${file.rel}`]
      : ["log", "-n", String(FILE_HISTORY_COUNT), "--follow", LOG_FORMAT, "--", file.rel];
    cx.spawn(async (/** @type {any} */ cx) => {
      const result = await git(args, { cwd: file.root, on: file.on }).catch(/** @returns {any} */ () => null);
      if (!this.history || this.history.kind !== kind || this.history.line !== line) {
        return;
      }
      const ok = result?.code === 0;
      this.history.items = ok ? parseLog(result.stdout) : [];
      this.history.error = ok ? null : (result?.stderr ?? "").trim() || "git log failed";
      cx.notify();
    });
  },

  toggleFileHistory(/** @type {any} */ cx) {
    if (this.history?.kind !== HISTORY_FILE) {
      this.openHistory(HISTORY_FILE, cx);
      return;
    }
    this.history = null;
    cx.notify();
  },

  heatColor(/** @type {any} */ t, /** @type {any} */ level) {
    if (level === undefined) {
      return null;
    }
    const step = HEAT_STEPS.find(([threshold]) => level >= threshold);
    return step ? t[step[1]] : t.border;
  },

  historyEntry(/** @type {any} */ t, /** @type {any} */ file, /** @type {any} */ commit) {
    return v_flex().id(`h-${commit.hash}`).flex_none().mx(4).px(8).py(4).gap(1).rounded(6).cursor_pointer().hover((style) => style.bg(t.hover))
      .on_click(() => showInViewer("herdr-vscode-changes", commitDiffValue(file, commit.hash, commit.subject), fileName(file.rel)))
      .child(div().truncate().text_size(TEXT.small).text_color(t.foreground).child(commit.subject))
      .child(h_flex().gap(6).text_size(TEXT.caption).text_color(t.dim)
        .child(div().font_family(codeFont()).child(commit.short)).child(div().flex_1().truncate().child(commit.author)).child(div().child(shortAge(commit.at))));
  },

  historyList(/** @type {any} */ t) {
    const history = this.history;
    const list = v_flex().id("pv-hist-list").flex_1().min_h(0).overflow_y_scrollbar().py(4);
    if (history.error) {
      return list.child(Message(history.error, true));
    }
    if (!history.items) {
      return list.child(Message("Loading…"));
    }
    if (!history.items.length) {
      return list.child(Message("No commits."));
    }
    return list.children(history.items.map((/** @type {any} */ commit) => this.historyEntry(t, this.file, commit)));
  },

  historyDrawer(/** @type {any} */ t) {
    const history = this.history;
    const title = history.kind === HISTORY_LINE ? `Line ${history.line} history` : "File history";
    return v_flex().id("pv-history").w(320).flex_none().h_full().border_l(1).border_color(t.border).bg(t.chrome)
      .child(h_flex().h(30).flex_none().px(10).gap(6).items_center().border_b(1).border_color(t.border).text_size(TEXT.small)
        .child(Icon("history", 13).text_color(t.accent))
        .child(div().flex_1().min_w(0).truncate().font_medium().child(title))
        .child(IconButton({
          id: "pv-hist-close", icon: "x", label: "Close", size: 20,
          onClick: (cx) => {
            this.history = null;
            cx.notify();
          },
        })))
      .child(this.historyList(t));
  },

  lineMark(/** @type {any} */ lineNumber) {
    for (const hunk of this.hunks ?? []) {
      if (hunk.kind === "removed") {
        if (lineNumber === hunk.newStart + 1) {
          return "removed";
        }
        continue;
      }
      if (lineNumber >= hunk.newStart && lineNumber < hunk.newStart + hunk.fresh) {
        return hunk.kind;
      }
    }
    return null;
  },

  blameCells(/** @type {any} */ t, /** @type {any} */ i, /** @type {any} */ size, /** @type {any} */ selected) {
    const blame = this.blame?.[i];
    const first = blame && (i === 0 || this.blame[i - 1]?.sha !== blame.sha);
    return [
      div().w(4).h_full().flex_none().bg(this.heatColor(t, this.heat?.[i]) ?? t.background),
      div().w(BLAME_W).flex_none().px(8).truncate().text_size(Math.max(MIN_BLAME_TEXT, size - 3)).text_color(selected ? t.muted : t.dim)
        .when(i > 0 && Boolean(first), (el) => el.border_t(1).border_color(t.border))
        .when(Boolean(blame), (el) => el.id(`blame-${i}`).tooltip(blameHover(blame)))
        .child(first ? blameText(blame) : ""),
    ];
  },

  codeRow(/** @type {any} */ t, /** @type {any} */ i, /** @type {any} */ layout) {
    const lineNumber = i + 1;
    const mark = this.lineMark(lineNumber);
    const bar = markBarColor(t, mark);
    const runs = this.lexed.runsAt(i);
    const selected = this.selLine === lineNumber;
    return h_flex().id(`l${i}`).h(layout.height).w_full().items_center()
      .when(selected, (el) => el.bg(t.selected))
      .when(!selected && (mark === "added" || mark === "changed"), (el) => el.bg(/** @type {any} */ (tint(bar, ADDED_LINE_ALPHA))))
      .when(layout.blameOn, (el) => el.children(this.blameCells(t, i, layout.size, selected)))
      .child(div().w(3).h_full().flex_none().when(Boolean(bar), (el) => el.bg(bar)))
      .child(div().w(layout.size * GUTTER_RATIO).pr(layout.size * GUTTER_PAD_RATIO).flex_none().text_right().text_color(t.dim).child(String(lineNumber)))
      .child(h_flex().flex_1().min_w(0).whitespace_nowrap()
        .children(linkedRunChildren(runs, layout.where ? linksIn(layout.lines[i], layout.where) : [], {
          colorOf: (run) => (run.kind ? layout.colors[run.kind] : t.foreground), linkColor: t.accent,
        })));
  },

  // Relative paths in this file resolve against its folder, then its repo root.
  linkBase() {
    if (!this.file || this.file.on) {
      return null;
    }
    const abs = `${this.file.root}/${this.file.rel}`;
    return { fileDir: abs.slice(0, abs.lastIndexOf("/")), root: this.file.root };
  },

  clickLine(/** @type {any} */ key, /** @type {any} */ cx) {
    const lineNumber = Number(key.slice(1)) + 1;
    this.selLine = this.selLine === lineNumber ? null : lineNumber;
    this.selCol = null;
    this.shareCursor();
    if (this.history?.kind === HISTORY_LINE && this.selLine) {
      this.openHistory(HISTORY_LINE, cx);
    }
    cx.notify();
  },

  codeRows(/** @type {any} */ t) {
    const context = this.settingsContext();
    const size = codeSize(context);
    const lines = this.lines ?? [];
    const blameOn = Boolean(this.blameOn && this.blame);
    const layout = {
      colors: syntaxColors(t), size, height: Math.round(size * codeLineHeight(context)), lines, lang: this.lexLanguage(), blameOn,
      where: this.linkBase(),
    };
    // Lexed lazily: only up to the last row shown, each line once.
    if (this.lexed?.lines !== lines || this.lexed.lang !== layout.lang) {
      this.lexed = new LexCache(lines, layout.lang);
    }
    const listId = `pv-${this.fileKey}`;
    const widest = lines.reduce((/** @type {any} */ longest, /** @type {any} */ line) => Math.max(longest, line.length), 0);
    const minWidth = Math.max(MIN_CODE_WIDTH, (widest * CHAR_WIDTH_RATIO + 6) * size + (blameOn ? BLAME_W + 4 : 0));
    const renderRange = (/** @type {any} */ range) => {
      const out = [];
      for (let i = range.start; i < range.end; i++) {
        out.push(this.codeRow(t, i, layout));
      }
      return out;
    };
    return div().id("pv-code").flex_1().min_w(0).h_full().min_h(0).relative().font_family(codeFont(context)).text_size(size)
      .child(div().id("pv-x").size_full().overflow_x_scrollbar()
        .child(div().h_full().min_w(minWidth)
          .child(v_virtual_list(listId, lines.length, layout.height, (i) => `l${i}`, renderRange)
            .track_scroll(this.scroller).on_item_click((key, cx) => this.clickLine(key, cx)).size_full())))
      .child(Scrollbar.vertical(listId).viewport_from_layout().absolute().inset_0());
  },

  dirtyKey() {
    if (this.untitled) {
      return this.untitledDirtyKey();
    }
    return this.file ? `${this.file.root}/${this.file.rel}` : null;
  },

  setDirty(/** @type {any} */ on) {
    const key = this.dirtyKey();
    if (!key) {
      return;
    }
    const pane = this.editorPane ?? this.ownEditorPane();
    if (pane) {
      const entries = /** @type {Record<string, string>} */ (shared(DIRTY_EDITORS_KEY) ?? {});
      if (on ? entries[pane] !== key : entries[pane] === key) {
        const next = { ...entries };
        if (on) {
          next[pane] = key;
        } else {
          delete next[pane];
        }
        setShared(DIRTY_EDITORS_KEY, next);
      }
    }
    const all = /** @type {any} */ (shared(DIRTY_KEY)) ?? {};
    if (Boolean(all[key]) === on) {
      return;
    }
    const next = { ...all };
    if (on) {
      next[key] = true;
    } else {
      delete next[key];
    }
    setShared(DIRTY_KEY, next);
  },

  isActiveSaveEditor() {
    const pane = focused()?.pane;
    return Boolean(this.editor && pane && (this.editorPane ?? this.ownEditorPane()) === pane);
  },

  receivesActiveFileCommand() {
    if (!this.editor) {
      return false;
    }
    return this.isActiveSaveEditor();
  },

  rememberSavePane() {
    if (this.editorPane && this.editor) {
      this.setDirty(this.editor.value() !== this.saved || Boolean(this.conflict?.recovery));
    }
  },

  ownEditorPane() {
    return this.editorPane ?? null;
  },

  takeCloseRequest(/** @type {any} */ cx) {
    const request = /** @type {any} */ (shared(CLOSE_EDITOR_KEY));
    const pane = this.editorPane ?? this.ownEditorPane();
    if (!request || !pane || request.pane !== pane || !this.editor || request.key !== this.dirtyKey() || !panes().some((candidate) => candidate.pane === pane && candidate.tab === request.tab)) {
      return;
    }
    setShared(CLOSE_EDITOR_KEY, null);
    if (this.saving || this.recoveryLoading || this.discarding || this.saveAsToken) {
      return;
    }
    const finish = (/** @type {boolean} */ succeeded) => {
      if (canFinishClose(request.action, succeeded, this.editor.value() !== this.saved)) {
        setShared(CLOSE_READY_KEY, request);
      }
    };
    if (request.action === "save") {
      if (this.editor.value() === this.saved && !this.conflict?.recovery) {
        finish(true);
      } else {
        this.save(cx, { onComplete: finish });
      }
    } else if (request.action === "discard") {
      this.discarding = true;
      cx.notify();
      cx.spawn(async (/** @type {any} */ cx) => {
        const cleared = await this.clearBufferRecovery(this.file);
        if (cleared) {
          this.setDirty(false);
        } else {
          this.discarding = false;
          toast(MOD, { title: "Draft not discarded", body: "The tab is still open. Try again after reviewing the draft.", level: "error", timeout: SAVE_ERROR_TOAST_MS });
        }
        finish(cleared);
        cx.notify();
      });
    }
  },

  clearBufferRecovery(/** @type {any} */ file) {
    const path = bufferRecoveryKey(file);
    if (!path) {
      return Promise.resolve(true);
    }
    const latest = latestRecovery(path);
    const expected = latest?.owner === this.recoveryOwner ? latest : this.recoveredRevision ?? this.conflict?.recovery;
    return expected ? writeRecovery(path, this.recoveryOwner, null, expected) : Promise.resolve(!latest);
  },

  applyBaselineEdit(/** @type {string} */ before, /** @type {{text: string, start: number, end: number}} */ edit, /** @type {any} */ cx) {
    this.applyEdit(before, edit, cx, { baselineOnly: true });
    this.findRefresh(cx);
  },

  queueSaveRecovery(/** @type {any} */ file, /** @type {any} */ editor, /** @type {string} */ saved, /** @type {string} */ text) {
    const path = bufferRecoveryKey(file);
    if (!path || this.conflict?.recovery) {
      return;
    }
    const owner = this.recoveryOwner;
    const latest = latestRecovery(path);
    if (text === saved) {
      const expected = latest?.owner === owner ? latest : this.recoveredRevision;
      if (expected) {
        void writeRecovery(path, owner, null, expected);
      }
    } else if (this.editor === editor && this.file === file) {
      void writeRecovery(path, owner, { saved, text, at: Date.now() });
    }
  },

  finishRecoveryWrite(/** @type {any} */ file, /** @type {any} */ editor, /** @type {string} */ saved) {
    const current = editor.value();
    const path = bufferRecoveryKey(file);
    const owner = this.recoveryOwner;
    const latest = path ? latestRecovery(path) : null;
    if (current === saved || !latest || latest.owner === owner || latest.revision === this.recoveredRevision?.revision) {
      this.queueSaveRecovery(file, editor, saved, current);
    }
    this.setDirty(current !== saved);
  },

  recordEditorChange(/** @type {string} */ text, /** @type {any} */ cx) {
    const { file, editor, saved } = this;
    if (this.recoveryLoading || this.conflict?.recovery) {
      return;
    }
    const dirty = text !== saved;
    this.editedAt = Date.now();
    this.deferredSaveTransforms = false;
    if (dirty) {
      this.keepTab();
    }
    this.queueSaveRecovery(file, editor, saved, text);
    this.setDirty(dirty);
    this.findRefresh(cx);
    cx.notify();
  },

  // A paste with no text (paste_other): a Markdown file gets the clipboard image saved next to it and a link.
  pasteClipboardImage(/** @type {any} */ editor, /** @type {any} */ cx) {
    const file = this.file;
    if (!file || file.on || file.untitled || filePreviewKind(file.rel) !== "markdown" || !featureEnabled("markdownPasteImages")) {
      return;
    }
    const plan = pasteImagePlan(file.rel, new Date());
    cx.spawn(async (/** @type {any} */ cx) => {
      const result = await exec("sh", ["-c", PASTE_IMAGE_SCRIPT, "herdr-vscode-paste-image", plan.rel], { cwd: file.root }).catch(/** @returns {null} */ () => null);
      if (!result || result.code !== 0 || result.stdout.trim() !== "ok") {
        return;
      }
      if (this.editor === editor && this.file === file) {
        editor.replace(plan.markdown);
        bump(file.root);
        cx.notify();
      }
    });
  },

  activateEditorCapabilities(/** @type {any} */ cx) {
    if (!this.editor) {
      return;
    }
    applyEditorWiringCommand(this.editorCapabilities ?? {}, this.editor, "bracketPairColorizer", { tabSize: this.fileIndent(this.text ?? "").tabSize });
    applyEditorWiringCommand(this.editorCapabilities ?? {}, this.editor, "indentGuides", { tabSize: this.fileIndent(this.text ?? "").tabSize });
    applyEditorWiringCommand(this.editorCapabilities ?? {}, this.editor, "renderWhitespace", { mode: getSetting("editor", "renderWhitespace", "selection", this.settingsContext()) });
    applyEditorWiringCommand(this.editorCapabilities ?? {}, this.editor, "toggleMinimap", { width: 64, height: 400, lineHeight: 2 });
    if (this.editorCapabilities?.viewport && !this.viewportUnsubscribe) {
      this.viewportUnsubscribe = this.editorCapabilities.viewport.onVisibleRangeChange(this.editor, () => {
        applyEditorWiringCommand(this.editorCapabilities, this.editor, "stickyScroll");
        cx.notify();
      });
      applyEditorWiringCommand(this.editorCapabilities, this.editor, "stickyScroll");
    }
  },

  startEdit(/** @type {any} */ cx, { auto = false, checkRecovery = true, recoveryOnly = false } = {}) {
    const file = this.file;
    if (!file || (!file.untitled && checkRecovery && !recoveryOnly && this.editability(file) !== "editable")) {
      return;
    }
    const disk = this.problem ? undefined : this.text;
    const initial = disk ?? "";
    if (!auto) {
      this.keepTab();
    }
    const colors = syntaxColors(/** @type {any} */ (theme()));
    const context = this.settingsContext();
    this.editor = EditorState.new({
      language: this.editorLanguage(), ...this.editorIndentOptions(), value: initial, font_family: codeFont(context), font_size: codeSize(context), soft_wrap: codeWrap(context), line_numbers: lineNumbersOn(getSetting("editor", "lineNumbers", "on", context)), folding: featureEnabled("editorFolding"),
      syntax: editorSyntax(colors),
    });
    this.saved = initial;
    this.defaultEol = eolLabel(initial, getSetting("files", "eol", "auto"));
    this.publishEol(file, initial);
    this.recoveryOwner ??= randomUUID();
    const editor = this.editor;
    const changes = this.editorChanges = trackEditorChanges(editor.value());
    editor.on("change", (/** @type {any} */ _event, /** @type {any} */ cx) => {
      if (this.editor !== editor || this.discarding) {
        return;
      }
      const before = changes.consume(editor.value());
      if (before === null || this.recoveryLoading || this.conflict?.recovery) {
        return;
      }
      this.applyTypingAssist(before, cx);
      this.recordEditorChange(editor.value(), cx);
    });
    editor.on("paste_other", (/** @type {any} */ _event, /** @type {any} */ cx) => this.pasteClipboardImage(editor, cx));
    this.editor.on("focus", () => {
      this.editorFocused = true;
      this.rememberSavePane();
    });
    this.editor.on("blur", (/** @type {any} */ _event, /** @type {any} */ cx) => {
      this.editorFocused = false;
      this.autoSaveTick(cx, "blur");
    });
    this.activateEditorCapabilities(cx);
    this.cursorToLine();
    const recoveryKey = bufferRecoveryKey(file);
    if (checkRecovery && recoveryKey) {
      this.recoveryLoading = true;
      cx.spawn(async (/** @type {any} */ cx) => {
        const recovery = await loadRecovery(recoveryKey, disk);
        if (this.editor !== editor || this.file !== file) {
          return;
        }
        this.recoveryLoading = false;
        if (recovery && (recovery.diskChanged || this.saved !== initial || this.problem)) {
          this.keepTab();
          this.conflict = { key: this.fileKey, recovery };
          this.setDirty(true);
        } else if (recovery) {
          this.restoreRecovery(recovery, initial, cx);
        } else if (recoveryOnly || this.problem) {
          this.editChecked = false;
          this.setDirty(false);
          this.stopEdit(cx);
        } else {
          this.setDirty(false);
        }
        if (!auto && this.editor === editor && !this.conflict?.recovery) {
          editor.focus();
        }
        cx.notify();
      });
    } else if (!auto) {
      editor.focus();
    }
    cx.notify();
  },

  stopEdit(/** @type {any} */ cx) {
    if (this.saving || this.recoveryLoading || this.conflict?.recovery) {
      return;
    }
    if (this.editor && this.editor.value() !== this.saved) {
      toast("herdr-vscode-files", /** @type {any} */ ({ title: "Unsaved changes", body: "Save (⌘S) or Revert first.", timeout: UNSAVED_TOAST_MS }));
      return;
    }
    this.viewportUnsubscribe?.();
    this.viewportUnsubscribe = null;
    this.editorCapabilities?.caret?.closeCaretPopup(this.editor);
    this.editorCapabilities?.decorations?.clearEditorDecorations(this.editor);
    this.editor?.release();
    this.editor = null;
    this.editorFocused = false;
    this.setDirty(false);
    cx.notify();
  },

  // The palette command reaches every open viewer: only the one with the focus acts.
  editCommand(/** @type {any} */ cx) {
    const action = fileEditCommandAction({ focusedPane: focused()?.pane, viewerPane: this.editorPane ?? this.ownEditorPane(), editing: Boolean(this.editor) });
    if (action === "stop") {
      this.stopEdit(cx);
    } else if (action === "start") {
      this.startEdit(cx);
    }
  },

  revert(/** @type {any} */ cx) {
    const { editor, file } = this;
    if (!editor || !file || this.saving || this.recoveryLoading || this.conflict?.recovery) {
      return;
    }
    const text = editor.value();
    cx.spawn(async (/** @type {any} */ cx) => {
      const disk = this.untitled ? this.saved : await readDisk(file, this.fileEncoding());
      if (this.editor !== editor || this.file !== file || this.saving || editor.value() !== text) {
        return;
      }
      if (disk == null || disk.includes("\0")) {
        this.saveFailure(text, disk === null ? "missing" : "unreadable");
      } else {
        this.saved = disk;
        this.applyBaselineEdit(text, saveSelection(text, disk, editor.selected_range()), cx);
        this.applyText(file, disk, cx);
        this.confirmedDisk = undefined;
        this.conflict = null;
        this.failedSaveText = undefined;
        this.deferredSaveTransforms = false;
        this.finishRecoveryWrite(file, editor, disk);
      }
      cx.notify();
    });
  },

  /** The encoding this file is read and saved in: the one chosen with Reopen or Save with Encoding, else files.encoding. */
  fileEncoding() {
    return this.encoding ?? normalizeEncoding(getSetting("files", "encoding", "utf8", this.settingsContext()));
  },

  // Reopen with Encoding: reads the file again in `encoding`. Unsaved edits would be lost, so it refuses them.
  reopenWithEncoding(/** @type {any} */ cx, /** @type {string} */ encoding) {
    const { editor, file } = this;
    if (!editor || !file || file.untitled || this.saving || this.recoveryLoading || this.conflict?.recovery) {
      return;
    }
    const target = normalizeEncoding(encoding);
    const text = editor.value();
    if (text !== this.saved) {
      toast(MOD, { title: "Unsaved changes", body: "Save or revert your edits before you reopen the file with another encoding.", level: "warning", timeout: UNSAVED_TOAST_MS });
      return;
    }
    cx.spawn(async (/** @type {any} */ cx) => {
      const disk = await readDisk(file, target);
      if (this.editor !== editor || this.file !== file || this.saving || editor.value() !== text) {
        return;
      }
      if (typeof disk !== "string" || disk.includes("\0")) {
        toast(MOD, { title: "Not reopened", body: `${fileName(file.rel)} cannot be read as ${encodingLabel(target)}.`, level: "error", timeout: SAVE_ERROR_TOAST_MS });
        return;
      }
      this.encoding = target;
      this.saved = disk;
      this.applyBaselineEdit(text, saveSelection(text, disk, editor.selected_range()), cx);
      this.applyText(file, disk, cx);
      this.confirmedDisk = undefined;
      this.conflict = null;
      this.failedSaveText = undefined;
      toast(MOD, { title: `Reopened ${fileName(file.rel)}`, body: `Encoding: ${encodingLabel(target)}`, level: "success", timeout: SAVED_TOAST_MS });
      cx.notify();
    });
  },

  saveFailure(/** @type {string} */ text, /** @type {string} */ kind, /** @type {any} */ error = null) {
    this.failedSaveText = text;
    this.confirmedDisk = undefined;
    if (kind !== "error") {
      this.conflict = { key: this.fileKey, kind };
    }
    const body = kind === "missing" ? "The file was deleted. Save explicitly to recreate it."
      : kind === "unreadable" ? "The disk copy could not be read. Your edits are still open."
      : kind === "changed" ? "The file changed on disk. Compare or Overwrite in the bar above the editor."
      : String(error?.message ?? error);
    logError(MOD, "save failed", `${this.file.rel}: ${body}`);
    toast(MOD, { title: "Not saved", body, level: "error", timeout: SAVE_ERROR_TOAST_MS });
  },

  save(/** @type {any} */ cx, /** @type {{trigger?: string, withoutFormatting?: boolean, overwrite?: boolean, all?: boolean, encoding?: string, onComplete?: (saved: boolean) => void}} */ { trigger, withoutFormatting = false, overwrite = false, all = false, encoding, onComplete } = {}) {
    const { editor, file, saved } = this;
    if (!editor || !file || this.saving || this.discarding || this.recoveryLoading || this.conflict?.recovery) {
      return;
    }
    const typed = editor.value();
    if (this.untitled) {
      if (!all || (typed !== saved && this.isActiveSaveEditor())) {
        this.openSaveAs({ withoutFormatting, onComplete });
      }
      return;
    }
    const from = this.fileEncoding();
    // Save with Encoding writes the file in the chosen encoding even when the text is unchanged.
    const to = encoding ? normalizeEncoding(encoding) : from;
    if (typed === saved && to === from && (trigger || all || (!this.deferredSaveTransforms && !this.problem))) {
      return;
    }
    const path = `${file.root}/${file.rel}`;
    const quiet = Boolean(trigger);
    const confirmed = this.confirmedDisk;
    const selection = editor.selected_range();
    this.saving = true;
    cx.spawn(async (/** @type {any} */ cx) => {
      let succeeded = false;
      try {
        const disk = await readDisk(file, from);
        const choice = conflictChoice(disk, saved, { explicit: !quiet && !all, overwrite, confirmed });
        if (choice.kind === "confirm") {
          this.confirmedDisk = choice.expected;
          return;
        }
        if (choice.kind === "unchanged") {
          this.confirmedDisk = undefined;
          this.conflict = null;
          toast(MOD, { title: "Overwrite cancelled", body: "The disk copy matches the original again. Save normally.", level: "warning", timeout: UNSAVED_TOAST_MS });
          return;
        }
        if (choice.kind !== "write") {
          this.saveFailure(typed, choice.kind);
          return;
        }
        const formatted = await this.formatForSave(file, typed, quiet || withoutFormatting, cx);
        const activeLine = trigger === "delay" && this.editorFocused
          ? lineAtOffset(typed, this.editor === editor && editor.value() === typed ? editor.selected_range().end : selection.end) : undefined;
        const options = this.saveTransformOptions();
        // The native editor inserts LF. Apply the default only before the file has line endings.
        const prepared = applyDefaultEol(formatted, saved, this.defaultEol);
        const next = saveTransform(prepared, { ...options, activeLine });
        if (file.on) {
          // The conflict check above compared the remote copy with the one read; the file goes over as bytes.
          await writeRemoteFile((command, args) => execOn(command, args, { on: file.on }), path, encodeText(next, to));
        } else {
          await writeEncoded(path, next, choice.expected, { from, to });
        }
        this.encoding = to;
        succeeded = true;
        logInfo(MOD, quiet ? "auto saved" : "saved", path);
        this.saved = next;
        this.conflict = null;
        this.confirmedDisk = undefined;
        this.failedSaveText = undefined;
        if (editor.value() === typed && next !== typed) {
          this.applyBaselineEdit(typed, saveSelection(typed, next, editor.selected_range()), cx);
        }
        const current = editor.value();
        this.deferredSaveTransforms = current === next && activeLine !== undefined && saveTransform(prepared, options) !== next;
        this.applyText(file, next, cx);
        this.finishRecoveryWrite(file, editor, next);
        bump(file.root);
        if (!file.on) {
          recordSave(path, next, quiet ? "autosave" : "save").then((entry) => entry && bump(file.root));
        }
        if (!quiet) {
          toast("herdr-vscode-files", /** @type {any} */ ({ title: `Saved ${fileName(file.rel)}`, body: to === from ? undefined : `Encoding: ${encodingLabel(to)}`, level: "success", timeout: SAVED_TOAST_MS }));
        }
      } catch (error) {
        this.saveFailure(typed, STALE_WRITE.test(String(error)) ? "changed" : "error", error);
      } finally {
        this.saving = false;
        onComplete?.(succeeded);
        cx.notify();
      }
    });
  },

  saveTransformOptions() {
    return {
      trimTrailingWhitespace: getSetting("files", "trimTrailingWhitespace", false, this.settingsContext()),
      insertFinalNewline: getSetting("files", "insertFinalNewline", false, this.settingsContext()),
      trimFinalNewlines: getSetting("files", "trimFinalNewlines", false, this.settingsContext()),
      defaultEol: this.defaultEol,
    };
  },

  // The unsaved text goes to a temp file; the Changes viewer shows disk (left) against it (right).
  compareConflict(/** @type {any} */ cx) {
    const file = this.file;
    if (!this.editor || !file || file.on) {
      return;
    }
    const recovery = this.conflict?.recovery;
    const text = recovery?.text ?? this.editor.value();
    const problem = this.problem;
    cx.spawn(async () => {
      try {
        if (recovery && problem) {
          throw new Error("The disk copy is missing or cannot be read.");
        }
        const made = await exec("mktemp", ["-d", "-t", "herdr-vscode-conflict"]);
        if (made.code !== 0) {
          throw new Error(made.stderr.trim() || "mktemp failed");
        }
        const mine = `${made.stdout.trim()}/draft-${fileName(file.rel)}`;
        const chunks = recoveryChunks(text);
        if (chunks.length <= 1) {
          await writeTextFile(mine, text, null);
        } else {
          const parts = [];
          for (const [index, chunk] of chunks.entries()) {
            const part = `${made.stdout.trim()}/part-${index}`;
            await writeTextFile(part, chunk, null);
            parts.push(part);
          }
          const joined = await exec("sh", ["-c", 'target=$1; shift; cat "$@" > "$target"', "herdr-vscode-compare", mine, ...parts]);
          if (joined.code !== 0) {
            throw new Error(joined.stderr.trim() || "Could not assemble the draft.");
          }
        }
        showInViewer("herdr-vscode-changes", { root: file.root, on: null, path: file.rel, scope: CONFLICT_SCOPE, base: mine }, `${fileName(file.rel)} (disk ↔ unsaved)`);
      } catch (error) {
        logError(MOD, "compare failed", String(error));
        toast("herdr-vscode-files", /** @type {any} */ ({ title: "Can't compare", body: String(/** @type {any} */ (error)?.message ?? error), level: "error", timeout: SAVE_ERROR_TOAST_MS }));
      }
    });
  },

  restoreRecovery(/** @type {any} */ recovery, /** @type {string|null} */ disk, /** @type {any} */ cx) {
    const { editor, file } = this;
    const current = editor.value();
    this.saved = disk === recovery.text ? disk : recovery.saved;
    this.recoveredRevision = { revision: recovery.revision };
    this.conflict = disk === this.saved ? null : { key: this.fileKey, kind: "changed" };
    this.applyBaselineEdit(current, { text: recovery.text, start: 0, end: 0 }, cx);
    this.failedSaveText = recovery.text;
    this.keepTab();
    this.setDirty(editor.value() !== this.saved);
    toast(MOD, { title: "Recovered unsaved edits", body: fileName(file.rel), level: "warning", timeout: UNSAVED_TOAST_MS });
  },

  chooseRecovery(/** @type {any} */ cx, /** @type {boolean} */ restore) {
    const { editor, file } = this;
    const recovery = this.conflict?.recovery;
    if (!recovery || this.recoveryLoading) {
      return;
    }
    const path = bufferRecoveryKey(file);
    if (!path) {
      return;
    }
    this.recoveryLoading = true;
    cx.spawn(async (/** @type {any} */ cx) => {
      const disk = file.untitled ? "" : await readDisk(file, this.fileEncoding());
      const readable = typeof disk === "string" && !disk.includes("\0");
      if (latestRecovery(path)?.revision !== recovery.revision) {
        const latest = await loadRecovery(path, readable ? disk : undefined);
        if (latest) {
          this.conflict = { key: this.fileKey, recovery: latest };
        } else {
          this.conflict = null;
        }
      } else if (restore) {
        this.restoreRecovery(recovery, readable ? disk : null, cx);
        if (readable) {
          this.applyText(file, disk, cx);
        } else {
          this.conflict = { key: this.fileKey, kind: disk === null ? "missing" : "unreadable" };
        }
        editor.focus();
      } else if (await writeRecovery(path, this.recoveryOwner, null, recovery)) {
        this.conflict = null;
        this.setDirty(false);
        if (readable) {
          this.saved = disk;
          const before = editor.value();
          this.applyBaselineEdit(before, saveSelection(before, disk, editor.selected_range()), cx);
          this.applyText(file, disk, cx);
        }
      }
      this.recoveryLoading = false;
      if (!this.conflict && !readable && this.problem) {
        this.stopEdit(cx);
      }
      cx.notify();
    });
  },

  overwriteConflict(/** @type {any} */ cx) {
    this.save(cx, { overwrite: true });
  },

  saveConflictBar(/** @type {any} */ t, /** @type {any} */ file) {
    const kind = this.conflict.kind;
    const confirm = this.confirmedDisk !== undefined;
    const message = this.conflict.recovery ? "The disk copy changed. Review the recovered draft or discard it."
      : kind === "missing" ? "The file was deleted. Save to recreate it."
      : kind === "unreadable" ? "The disk copy is unreadable. Your edits are still open."
      : confirm ? "Click Confirm overwrite to replace this disk copy."
      : "The file changed on disk. Your changes are not saved.";
    return h_flex().h(30).flex_none().px(10).gap(8).items_center().border_b(1).border_color(t.border).bg(/** @type {any} */ (tint(t.ansi3, "22"))).text_size(TEXT.caption)
      .child(Icon("alert", 12).text_color(t.ansi3))
      .child(div().flex_1().min_w(0).truncate().child(message))
      .when(!file.on && !this.problem && kind !== "missing" && kind !== "unreadable", (el) => el
        .child(toolbarLink(t, "pv-conflict-compare", "Compare", (/** @type {any} */ cx) => this.compareConflict(cx), false))
        .when(!this.conflict.recovery, (el) => el.child(toolbarLink(t, "pv-conflict-overwrite", confirm ? "Confirm overwrite" : "Overwrite", (/** @type {any} */ cx) => this.overwriteConflict(cx), true))))
      .when(Boolean(this.conflict.recovery && !this.recoveryLoading), (el) => el
        .child(toolbarLink(t, "pv-recovery-discard", "Discard Draft", (/** @type {any} */ cx) => this.chooseRecovery(cx, false), false))
        .child(toolbarLink(t, "pv-recovery-restore", "Restore Draft", (/** @type {any} */ cx) => this.chooseRecovery(cx, true), true)));
  },

  setMdCode(/** @type {any} */ on, /** @type {any} */ cx) {
    this.mdCode = on;
    if (!on && this.editor && !this.saving && !this.recoveryLoading && !this.conflict?.recovery && this.editor.value() === this.saved) {
      this.editor.release();
      this.editor = null;
    }
    if (on) {
      this.editChecked = false;
      const { file, previewGeneration: generation } = this;
      cx.spawn(async (/** @type {any} */ cx) => {
        if (this.currentPreview(file, generation)) {
          await this.applyEditWanted(cx, file, generation);
          if (this.currentPreview(file, generation)) {
            cx.notify();
          }
        }
      });
    }
    cx.notify();
  },

  codeTools(/** @type {any} */ t, /** @type {any} */ el) {
    const lineLabel = this.selLine ? `History of line ${this.selLine}` : "Click a line, then show its history";
    return el
      .when(Boolean(this.selLine), (/** @type {any} */ row) => row.child(div().text_size(TEXT.caption).text_color(t.dim).child(`line ${this.selLine}`)))
      .child(IconButton({ id: "pv-find", icon: "search", label: "Find (⌘F)", active: Boolean(this.findOpen), onClick: (cx) => this.openFind(cx), size: 22 }))
      .child(IconButton({ id: "pv-blame", icon: "blame", label: this.blameOn ? "Hide blame" : "Blame (author · age per line, heatmap)", active: Boolean(this.blameOn), onClick: (cx) => this.toggleBlame(cx), size: 22 }))
      .child(IconButton({ id: "pv-hist", icon: "history", label: "File history", active: this.history?.kind === HISTORY_FILE, onClick: (cx) => this.toggleFileHistory(cx), size: 22 }))
      .child(IconButton({ id: "pv-lhist", icon: "line-history", label: lineLabel, disabled: !this.selLine, active: this.history?.kind === HISTORY_LINE, onClick: (cx) => this.openHistory(HISTORY_LINE, cx), size: 22 }));
  },

  editTools(/** @type {any} */ t, /** @type {any} */ el) {
    const unsaved = Boolean(this.editor) && this.editor?.value() !== this.saved;
    return el
      .when(unsaved || (this.editor && (this.deferredSaveTransforms || this.conflict?.kind === "missing")), (/** @type {any} */ row) => row
        .when(unsaved, (/** @type {any} */ row) => row.child(toolbarLink(t, "pv-revert", "Revert", (/** @type {any} */ cx) => this.revert(cx), false)))
        .child(toolbarLink(t, "pv-save", this.untitled ? "Save As ⌘S" : "Save ⌘S", (/** @type {any} */ cx) => this.save(cx), true)));
  },

  previewToolbar(/** @type {any} */ t, /** @type {any} */ file, /** @type {any} */ isMarkdown) {
    const abs = `${file.root}/${file.rel}`;
    const kind = filePreviewKind(file.rel);
    const showsCode = kind === "source" || (isMarkdown && this.mdCode);
    const editability = this.editability(file);
    const readOnly = editability === "read-only";
    const real = !file.untitled;
    return h_flex().h(30).flex_none().px(10).gap(8).items_center().border_b(1).border_color(t.border).text_size(TEXT.small)
      .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(parentFolder(file.rel)))
      .when(real && readOnly, (el) => el.child(div().text_color(t.dim).child(file.on ? "Read-only (remote)" : "Read-only")))
      .when(isMarkdown, (el) => el
        .child(IconButton({ id: "pv-md", icon: "eye", label: "Rendered", active: !this.mdCode, onClick: (cx) => this.setMdCode(false, cx), size: 22 }))
        .child(IconButton({ id: "pv-code", icon: "file", label: "Code", active: this.mdCode, onClick: (cx) => this.setMdCode(true, cx), size: 22 }))
        .when(Boolean(resourceKey(this.file) && this.editorPane && !fileEditors()[this.editorPane]?.isolated), (toolbar) => toolbar.child(IconButton({ id: "pv-lock", icon: "lock", label: this.previewLocked ? "Unlock Preview" : "Lock Preview", active: Boolean(this.previewLocked), onClick: (cx) => this.togglePreviewLock(cx), size: 22 }))))
      .when(showsCode && real, (el) => this.codeTools(t, el))
      .when(Boolean(this.editor), (el) => this.editTools(t, el))
      .when(!file.on && real, (el) => el.child(IconButton({ id: "pv-open", icon: "external", label: "Open Externally", onClick: () => exec("open", ["--", abs]).catch(() => {}), size: 22 })))
      .when(real, (el) => el.child(IconButton({ id: "pv-side", icon: "file", label: "Open Preview to the Side", onClick: (cx) => this.openToSide(file, cx), size: 22 })));
  },

  // Open Preview to the Side: the same file in a new pane to the right of this one.
  openToSide(/** @type {any} */ file, /** @type {any} */ cx) {
    const value = { root: file.root, on: file.on ?? null, rel: file.rel };
    cx.spawn(async () => {
      const pane = this.editorPane ?? undefined;
      await createFileEditor("pane.split", { direction: "right", pane }, { file: value, fixed: true, managed: true }, { value, preview: false });
    });
  },

  // The selected line's full blame, like GitLens' current-line annotation.
  selectedBlameBar(/** @type {any} */ t, /** @type {any} */ file, /** @type {any} */ blame) {
    const uncommitted = NOT_COMMITTED.test(blame.sha);
    const date = blame.time ? new Date(blame.time * MS_PER_SECOND).toISOString().slice(0, ISO_DATE_LENGTH) : "";
    return h_flex().h(24).flex_none().px(10).gap(8).items_center().border_b(1).border_color(t.border).bg(t.chrome).text_size(TEXT.caption).text_color(t.muted)
      .child(Icon("git-commit", 11).text_color(t.accent))
      .child(div().font_family(codeFont()).child(uncommitted ? "uncommitted" : blame.sha.slice(0, SHORT_SHA)))
      .child(div().child(uncommitted ? "You" : blame.author))
      .child(div().child(date))
      .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).tooltip(blameStatusText(blame)).child(uncommitted ? "Not committed yet" : blame.summary))
      .when(!uncommitted, (el) => el.child(h_flex().id("pv-sb-open").px(6).h(18).items_center().rounded(4).cursor_pointer().text_color(t.accent).hover((style) => style.bg(t.hover))
        .on_click(() => showInViewer("herdr-vscode-changes", commitDiffValue(file, blame.sha, blame.summary), fileName(file.rel)))
        .child("open commit diff")));
  },

  previewBody(/** @type {any} */ t, /** @type {any} */ file, /** @type {any} */ isMarkdown) {
    if (this.discarding) {
      return Message("Discarding unsaved changes…");
    }
    if (this.recoveryLoading) {
      return Message("Checking draft recovery…");
    }
    if (this.conflict?.recovery) {
      return Message(this.problem ?? "Choose Restore Draft to edit the recovered text, or Discard Draft to keep the disk copy.");
    }
    const retainedEditor = this.editor && this.editor.value() !== this.saved;
    if (this.problem && !retainedEditor) {
      return Message(this.problem);
    }
    const kind = filePreviewKind(file.rel);
    if (!this.editor && kind === "image") {
      return this.imageCopy ? h_flex().flex_1().min_h(0).p(16).justify_center().items_center().child(image(this.imageCopy).max_w_full().max_h_full()) : Message("Loading…");
    }
    if (!this.editor && kind === "video") {
      return v_flex().flex_1().min_h(0).items_center().justify_center().gap(12)
        .child(Icon("play", 32).text_color(t.accent))
        .child(div().text_size(TEXT.title).font_medium().child("Video preview"))
        .child(div().max_w(460).px(24).text_center().text_size(TEXT.small).text_color(t.muted)
          .child("This Herdr version has no embedded video renderer. Open the file in its default app to preview it."))
        .child(toolbarLink(t, "pv-external", "Open Preview", () => exec("open", ["--", `${file.root}/${file.rel}`]).catch(() => {}), true));
    }
    if (this.text === undefined && !retainedEditor) {
      return Message("Loading…");
    }
    if (isMarkdown && !this.mdCode && !retainedEditor) {
      // Matches are painted on the rendered text; the bar sits above it (the source is searched when shown).
      const hits = this.findOpen ? findMatches(this.text ?? "", this.findPattern().pattern, undefined, this.findScope) : [];
      const active = this.findCurrent();
      let view = TextView.markdown(`md-${this.fileKey}`, this.text).w_full().text_size(TEXT.title).selectable(true).scrollable(false)
        .on_link_click((url) => { void openMarkdownLink(url, this.linkBase() ?? {}); });
      for (const hit of findHighlights(hits, active)) {
        view = view.highlight_range(hit.start, hit.end, /** @type {any} */ (hit.current ? tint(t.accent, "99") : tint(t.accent, "40")));
      }
      const body = div().id("pv-md-body").flex_1().min_h(0).overflow_y_scrollbar().px(28).py(18).child(view);
      if (this.editorCapabilities?.webview) {
        const embedded = div().id("pv-md-embedded").flex_none();
        this.markdownExtendedRender = applyEditorWiringCommand(this.editorCapabilities, { value: () => this.text, selected_range: () => ({ start: 0, end: 0 }) }, "renderMarkdownExtensions", { container: embedded });
        body.child(embedded);
      }
      if (!this.findOpen) {
        return body;
      }
      return v_flex().flex_1().min_h(0).child(this.findBar(t)).child(body);
    }
    if (this.editor && (this.untitled || !this.blameOn || retainedEditor)) {
      const editor = div().id("pv-editor").flex_1().min_h(0).font_family(codeFont(this.settingsContext()))
        .on_mouse_down("right", (event) => this.openFileMenu(event.position))
        .on_key_down((event, cx) => {
          if (event.key === "s" && event.modifiers?.platform) {
            cx.stop_propagation();
            this.save(cx);
            return;
          }
          const blocked = blockedFeatureCapabilities();
          if (blocked.modalInput && sendBlockedModalInput(blocked, blocked.modalInput.state(), event.key) !== null) {
            cx.stop_propagation();
            return;
          }
          this.findKey(event, cx);
        })
        .child(Editor.new(this.editor).size_full());
      if (!this.findOpen) {
        return editor;
      }
      return v_flex().flex_1().min_h(0).child(this.findBar(t)).child(editor);
    }
    return null;
  },

  renderPreview() {
    const t = /** @type {any} */ (theme());
    const file = this.file;
    const root = v_flex().id("herdr-vscode-preview").size_full().min_w(0).min_h(0).overflow_hidden().bg(t.background).text_color(t.foreground).text_size(TEXT.body);
    if (!file) {
      return root.child(Message("Pick a file in Files to preview it here."));
    }
    const isMarkdown = filePreviewKind(file.rel) === "markdown";
    root.child(this.previewToolbar(t, file, isMarkdown));
    if (this.conflict?.key === this.fileKey && this.editor) {
      root.child(this.saveConflictBar(t, file));
    }
    const mergeBar = this.conflictBar(t);
    if (mergeBar) {
      root.child(mergeBar);
    }
    if (this.blameOn && this.blameError && !isMarkdown) {
      root.child(div().px(10).py(4).text_size(TEXT.caption).text_color(t.dim).child(this.blameError));
    }
    const selectedBlame = this.blameOn && this.selLine ? this.blame?.[this.selLine - 1] : null;
    if (selectedBlame && featureEnabled("statusBlame")) {
      root.child(this.selectedBlameBar(t, file, selectedBlame));
      inlineBlameDecoration(partialEditor(), this.text ?? "", this.selLine);
    }
    editorLinkDecorations(partialEditor(), this.text ?? "", file.rel);
    const body = this.previewBody(t, file, isMarkdown);
    if (body) {
      return root.child(body);
    }
    root.child(h_flex().id("pv-code-area").flex_1().min_h(0).on_mouse_down("right", (event) => this.openFileMenu(event.position)).child(this.codeRows(t)).when(Boolean(this.history), (el) => el.child(this.historyDrawer(t))));
    if (this.editability(file) === "truncated") {
      root.child(Message(`Read-only preview. Showing the first ${MAX_LINES.toLocaleString()} lines.`));
    }
    return root;
  },
});
