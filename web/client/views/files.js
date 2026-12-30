import { autoSaveOnBlur, autoSaveTimerDelay, createFilesVm, fileEditorText, fileViewKey, imageMimeType } from "/shared/web-views-core.js";
import { ENCODINGS } from "/shared/encoding-core.js";
import { resolveSaveAs } from "/shared/untitled-core.js";
import { buildPattern, findHighlights, findMatches, matchIndexAt, nextMatchIndex } from "/shared/find-core.js";
import { parseBlame } from "/shared/blame-core.js";
import { blameRows, findStatus, highlightHtml, isMarkdownPath, renderMarkdown, tokenColorCss } from "/shared/web-editor-core.js";
import { editorStyle, lineAtOffset, styleVars, tabInsertion } from "/shared/web-editor-settings-core.js";
import { createTextHistory, historyKeyAction } from "/shared/text-history-core.js";
import { fileIcon } from "../icons.js";
import { promptDialog } from "./dialog.js";

function lineNumbers(text) {
  const count = Math.max(1, text.split("\n").length);
  return Array.from({ length: count }, (_, index) => index + 1).join("\n");
}

const toolButton = (label, title, onClick, className = "file-tool") => {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.textContent = label;
  button.title = title;
  button.setAttribute("aria-label", title);
  button.addEventListener("click", onClick);
  return button;
};

export function mountFiles(element, context) {
  const vm = createFilesVm(context.host);
  const root = document.createElement("div");
  root.className = "file-preview";
  element.append(root);
  let editor = null;
  // The editor owns its undo stack: the browser's breaks whenever the page removes a DOM node while the user types.
  let undoHistory = null;
  // The editor.* look of the open file (font, tab size, indentation, row height). apply() redraws it.
  let look = editorStyle(context.host.settings.get);

  // An image file shows an <img> from its base64 bytes. SVG goes through <img> too, never inline markup.
  const loadImage = async (image, error, file) => {
    try {
      const base64 = await context.host.fs.read(file.path, { on: (file.root ? file.root.on : file.on) ?? null, encoding: "base64" });
      if (!image.isConnected) {
        return;
      }
      if (base64 === null) {
        error.textContent = `File not found: ${file.path}`;
        error.hidden = false;
        return;
      }
      image.src = `data:${imageMimeType(file.path)};base64,${base64}`;
    } catch (failure) {
      if (image.isConnected) {
        error.textContent = String(failure?.message || failure);
        error.hidden = false;
      }
    }
  };

  // Save As: asks for a path, writes the buffer there, and replaces this tab with the new file's tab.
  const promptSaveAs = async () => {
    const file = vm.state.file;
    if (!file || vm.state.saving) {
      return;
    }
    cancelAutoSave();
    const answer = await promptDialog({
      title: "Save As",
      label: "Path",
      message: "Absolute, ~/, or relative to the repo.",
      value: file.untitled ? "" : file.path,
      confirmLabel: "Save",
    });
    if (answer === null) {
      return;
    }
    let home = "";
    if (answer.trim().startsWith("~") || !context.root) {
      home = (await context.host.exec("printenv", ["HOME"], {}).catch(() => null))?.stdout.trim() ?? "";
    }
    const target = resolveSaveAs(answer, context.root, home);
    if (target.error) {
      vm.set({ error: target.error });
      return;
    }
    const next = await vm.saveAs(target);
    if (next) {
      context.host.notify({ title: "File saved", body: target.path });
      context.openFile({ root: next.root, rel: next.rel, preview: false });
      context.closeTab(file.id);
    }
  };

  const save = async ({ quiet = false, encoding = null, activeLine = undefined } = {}) => {
    if (vm.state.file?.untitled) {
      if (!quiet) {
        await promptSaveAs();
      }
      return;
    }
    cancelAutoSave();
    const saved = await vm.save({ encoding, activeLine });
    if (saved) {
      void loadBlame();
    }
    if (saved && !quiet) {
      context.host.notify({ title: "File saved", body: vm.state.file.rel || vm.state.file.path });
    }
  };

  // Auto Save: files.autoSave "afterDelay" writes files.autoSaveDelay ms after the last edit, and
  // "onFocusChange" writes when the editor loses focus. Both call the same save path as Cmd+S.
  let autoSaveTimer = null;
  const cancelAutoSave = () => {
    clearTimeout(autoSaveTimer);
    autoSaveTimer = null;
  };
  const autoSaveSetting = (key, fallback) => context.host.settings.get("files", key, fallback);
  const autoSaveLater = () => {
    cancelAutoSave();
    const delay = autoSaveTimerDelay(autoSaveSetting("autoSave", "afterDelay"), autoSaveSetting("autoSaveDelay", 1000));
    if (delay !== null) {
      autoSaveTimer = setTimeout(() => {
        autoSaveTimer = null;
        if (vm.state.saving) {
          autoSaveLater();
        } else if (vm.state.dirty) {
          // The cursor line keeps its trailing whitespace while the editor has the focus.
          const focused = editor && document.activeElement === editor;
          void save({ quiet: true, activeLine: focused ? lineAtOffset(editor.value, editor.selectionEnd) : undefined });
        }
      }, delay);
    }
  };

  let key = null;
  let parts = null;

  // Editor tools. They live at mount level so a rebuild of the view (a new file key) keeps them.
  const setting = (section, name, fallback) => context.host.settings.get(section, name, fallback);
  const tools = {
    blame: Boolean(setting("files", "blame", false)),
    preview: false,
    find: { open: false, query: "", caseSensitive: Boolean(setting("find", "caseSensitive", false)), word: Boolean(setting("find", "word", false)), regex: Boolean(setting("find", "regex", false)), matches: [], active: -1, error: null },
    blameData: { path: null, entries: null, error: "" },
  };

  // Blame column: `git blame --porcelain` for the saved file. A file outside git, or untitled, shows a one-line reason.
  async function loadBlame() {
    const file = vm.state.file;
    if (!tools.blame || !file || file.untitled || !file.rel) {
      return;
    }
    const path = file.path;
    try {
      const result = await context.host.exec("git", ["blame", "--porcelain", "--", file.rel], { cwd: file.root.path, on: file.root.on ?? null });
      if (vm.state.file?.path !== path) {
        return;
      }
      const entries = result.code === 0 || result.code === undefined ? parseBlame(result.stdout) : [];
      tools.blameData = { path, entries, error: entries.length ? "" : "No blame (file not tracked by git)" };
    } catch {
      tools.blameData = { path, entries: [], error: "No blame (git unavailable)" };
    }
    parts?.refresh?.();
  }

  // Patch the parts that change on every edit. Never touch the textarea unless its text differs.
  const patch = (state) => {
    parts.status.textContent = state.dirty ? "Unsaved changes" : "Saved";
    const untitled = Boolean(state.file.untitled);
    parts.saveButton.textContent = state.saving ? "Saving…" : untitled ? "Save As…" : "Save";
    parts.saveButton.disabled = (!state.dirty && !untitled) || state.loading || state.saving;
    if (parts.saveAsButton) {
      parts.saveAsButton.disabled = state.loading || state.saving;
    }
    if (parts.reopen) {
      parts.reopen.value = state.encoding;
      parts.reopen.disabled = state.loading || state.saving;
      parts.saveAs.value = state.encoding;
      parts.saveAs.disabled = state.loading || state.saving;
    }
    parts.error.textContent = state.error || "";
    parts.error.hidden = !state.error;
    if (!parts.lines) {
      return;
    }
    const text = fileEditorText(state);
    if (editor.value !== text) {
      editor.value = text;
      undoHistory?.reset(text);
    }
    parts.refresh();
  };

  // editor.* settings: CSS variables on the view root, the wrap class and the line number gutter.
  const applyLook = (text) => {
    look = editorStyle(context.host.settings.get, text);
    for (const [name, value] of styleVars(look)) {
      root.style.setProperty(name, value);
    }
    parts?.drawLook?.();
  };
  const unsubscribeSettings = context.host.settings.on?.(() => {
    if (editor) {
      applyLook(vm.state.savedText);
    }
  });

  const build = (state) => {
    root.replaceChildren();
    editor = null;
    undoHistory = null;
    parts = null;
    if (!state.file) {
      const empty = document.createElement("p");
      empty.className = "view-empty";
      empty.textContent = "Select a file from Explorer, Search, or Quick Open.";
      root.append(empty);
      return;
    }
    const header = document.createElement("div");
    header.className = "file-preview-header";
    const name = document.createElement("span");
    name.className = "file-preview-name";
    name.textContent = state.file.rel || state.file.path;
    const saveButton = document.createElement("button");
    saveButton.className = "file-save";
    saveButton.type = "button";
    saveButton.addEventListener("click", () => void save());
    const status = document.createElement("span");
    status.className = "file-save-status";
    header.append(fileIcon(state.file.rel || state.file.path), name, status);
    const isImage = Boolean(imageMimeType(state.file.path));
    // Reopen with Encoding reads the file again in the chosen encoding. Save with Encoding writes it in that encoding.
    const encodingSelect = (label, title, onChange) => {
      const select = document.createElement("select");
      select.className = "file-encoding";
      select.title = title;
      select.setAttribute("aria-label", title);
      for (const item of ENCODINGS) {
        select.append(new Option(`${label}: ${item.label}`, item.id));
      }
      select.addEventListener("change", () => void onChange(select.value));
      return select;
    };
    const reopen = isImage ? null : encodingSelect("Reopen", "Reopen with Encoding", (encoding) => vm.reopen(encoding));
    const saveAs = isImage ? null : encodingSelect("Save", "Save with Encoding", (encoding) => save({ encoding }));
    if (reopen && saveAs) {
      header.append(reopen, saveAs);
    }
    // Save As is a second button on a file with a path; an untitled buffer's Save button is Save As.
    const saveAsButton = state.file.untitled || isImage ? null : document.createElement("button");
    if (saveAsButton) {
      saveAsButton.className = "file-save file-save-as";
      saveAsButton.type = "button";
      saveAsButton.textContent = "Save As…";
      saveAsButton.addEventListener("click", () => void promptSaveAs());
      header.append(saveAsButton);
    }
    header.append(saveButton);
    const error = document.createElement("p");
    error.className = "view-error";
    root.append(header, error);
    parts = { status, saveButton, saveAsButton, error, lines: null, refresh: null, reopen, saveAs };
    if (imageMimeType(state.file.path)) {
      const preview = document.createElement("div");
      preview.className = "image-preview";
      const image = document.createElement("img");
      image.alt = state.file.rel || state.file.path;
      preview.append(image);
      root.append(preview);
      patch(state);
      void loadImage(image, error, state.file);
      return;
    }
    if (state.error && !state.text) {
      patch(state);
      return;
    }
    const code = document.createElement("div");
    code.className = "code-scroll";
    applyLook(state.text);
    const lines = document.createElement("pre");
    lines.className = "line-numbers";
    const blameGutter = document.createElement("div");
    blameGutter.className = "blame-gutter";
    blameGutter.setAttribute("aria-label", "Git blame");
    const stack = document.createElement("div");
    stack.className = "editor-stack";
    stack.style.cssText = tokenColorCss();
    const highlight = document.createElement("pre");
    highlight.className = "file-highlight";
    highlight.setAttribute("aria-hidden", "true");
    editor = document.createElement("textarea");
    editor.className = "file-editor";
    editor.setAttribute("aria-label", `Edit ${state.file.rel || state.file.path}`);
    editor.disabled = state.loading;
    editor.spellcheck = false;
    undoHistory = createTextHistory({ value: "" });
    const preview = document.createElement("div");
    preview.className = "markdown-preview";
    preview.hidden = true;
    const textarea = editor;
    const filePath = state.file.rel || state.file.path;
    const markdown = isMarkdownPath(filePath);

    const find = tools.find;
    const findBar = document.createElement("div");
    findBar.className = "find-bar";
    findBar.hidden = true;
    const findInput = document.createElement("input");
    findInput.className = "find-input";
    findInput.placeholder = "Find";
    findInput.setAttribute("aria-label", "Find");
    const findCount = document.createElement("span");
    findCount.className = "find-count";
    const flagButton = (label, title, flag) => {
      const button = toolButton(label, title, () => {
        find[flag] = !find[flag];
        refreshFind();
        step(false, true);
      }, "find-flag");
      button.dataset.flag = flag;
      return button;
    };

    // The editor text: the textarea is the source of truth. The overlay, the gutters, the preview and the find marks follow it.
    const computeMatches = () => {
      const built = buildPattern(find.query, find);
      find.error = built.error;
      find.matches = find.open ? findMatches(textarea.value, built.pattern) : [];
      find.active = matchIndexAt(find.matches, textarea.selectionStart, textarea.selectionEnd);
    };
    // Wrap and the gutter follow the settings. With wrap on, the overlay needs the textarea's scrollbar width to wrap at the same column.
    const drawLook = () => {
      code.classList.toggle("code-wrap", look.wrap);
      code.classList.toggle("no-line-numbers", look.lineNumbers === "off");
      textarea.wrap = look.wrap ? "soft" : "off";
      if (look.wrap) {
        code.style.setProperty("--scrollbar-width", `${textarea.offsetWidth - textarea.clientWidth}px`);
      } else {
        code.style.removeProperty("--scrollbar-width");
      }
    };
    let lastHtml = "";
    let lastLines = 0;
    let lastBlame = null;
    const refreshCode = () => {
      const text = textarea.value;
      const count = Math.max(1, text.split("\n").length);
      if (count !== lastLines) {
        lastLines = count;
        lines.textContent = lineNumbers(text);
      }
      const html = highlightHtml(text, filePath, find.open ? findHighlights(find.matches, find.active) : []);
      if (html !== lastHtml) {
        lastHtml = html;
        highlight.innerHTML = html;
        highlight.scrollTop = textarea.scrollTop;
        highlight.scrollLeft = textarea.scrollLeft;
      }
      drawLook();
      code.classList.toggle("with-blame", tools.blame);
      blameGutter.hidden = !tools.blame;
      if (tools.blame) {
        const data = tools.blameData;
        const blameKey = `${data.path}|${data.entries ? data.entries.length : "none"}|${data.error}|${count}`;
        if (blameKey !== lastBlame) {
          lastBlame = blameKey;
          blameGutter.replaceChildren();
          if (data.entries === null || data.path !== state.file.path) {
            void loadBlame();
          } else if (data.error) {
            const note = document.createElement("div");
            note.className = "blame-row blame-note";
            note.textContent = data.error;
            blameGutter.append(note);
          } else {
            for (const row of blameRows(data.entries, count)) {
              const cell = document.createElement("div");
              cell.className = "blame-row";
              cell.textContent = row.text;
              cell.title = row.title;
              cell.style.borderLeftColor = `color-mix(in srgb, var(--accent) ${Math.round(row.heat * 100)}%, transparent)`;
              blameGutter.append(cell);
            }
          }
          blameGutter.scrollTop = textarea.scrollTop;
        }
      }
      if (tools.preview) {
        preview.innerHTML = renderMarkdown(text);
      }
      blameButton.classList.toggle("on", tools.blame);
      blameButton.setAttribute("aria-pressed", String(tools.blame));
      previewButton?.classList.toggle("on", tools.preview);
      previewButton?.setAttribute("aria-pressed", String(tools.preview));
      code.hidden = tools.preview;
      preview.hidden = !tools.preview;
      findBar.hidden = !find.open;
      findCount.textContent = findStatus(find.matches.length, find.active, find.query, find.error);
      for (const flag of findBar.querySelectorAll(".find-flag")) {
        flag.classList.toggle("on", Boolean(find[flag.dataset.flag]));
        flag.setAttribute("aria-pressed", String(Boolean(find[flag.dataset.flag])));
      }
    };
    const refreshFind = () => {
      computeMatches();
      refreshCode();
    };

    // Select the next (or previous) match and bring it into view. The focus stays where it is.
    const step = (backward, fromStart = false) => {
      computeMatches();
      const from = backward || fromStart ? textarea.selectionStart : textarea.selectionEnd;
      const index = nextMatchIndex(find.matches, from, backward);
      if (index !== -1) {
        const match = find.matches[index];
        textarea.setSelectionRange(match.start, match.end);
        const row = look.linePx;
        const top = (textarea.value.slice(0, match.start).split("\n").length - 1) * row;
        if (top < textarea.scrollTop + row || top > textarea.scrollTop + textarea.clientHeight - 2 * row) {
          textarea.scrollTop = Math.max(0, top - Math.floor(textarea.clientHeight / 2));
        }
        find.active = index;
      }
      refreshCode();
    };
    const openFind = () => {
      const selected = textarea.value.slice(textarea.selectionStart, textarea.selectionEnd);
      if (selected && !selected.includes("\n")) {
        find.query = selected;
      }
      find.open = true;
      findInput.value = find.query;
      refreshFind();
      findInput.focus();
      findInput.select();
    };
    const closeFind = () => {
      find.open = false;
      refreshFind();
      textarea.focus();
    };
    findInput.addEventListener("input", () => {
      find.query = findInput.value;
      refreshFind();
      step(false, true);
    });
    findInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        step(event.shiftKey);
      } else if (event.key === "Escape") {
        event.preventDefault();
        closeFind();
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        findInput.select();
      }
    });
    findBar.append(
      findInput,
      flagButton("Aa", "Match Case", "caseSensitive"),
      flagButton("ab", "Match Whole Word", "word"),
      flagButton(".*", "Use Regular Expression", "regex"),
      findCount,
      toolButton("↑", "Previous Match", () => step(true), "find-flag"),
      toolButton("↓", "Next Match", () => step(false), "find-flag"),
      toolButton("×", "Close", closeFind, "find-flag"),
    );

    // Header buttons: Blame (every text file) and Preview (Markdown only).
    const blameButton = toolButton("Blame", "Toggle Git Blame", () => {
      tools.blame = !tools.blame;
      lastBlame = null;
      refreshCode();
    });
    const previewButton = markdown
      ? toolButton("Preview", "Toggle Markdown Preview", () => {
          tools.preview = !tools.preview;
          refreshCode();
        })
      : null;
    const findButton = toolButton("Find", "Find (Cmd/Ctrl+F)", () => (find.open ? closeFind() : openFind()));
    const anchor = saveAsButton ?? saveButton;
    for (const button of [findButton, blameButton, previewButton]) {
      if (button) {
        header.insertBefore(button, reopen ?? anchor);
      }
    }

    // Replaces the selection with `text` through the browser's edit command, so undo keeps working.
    const insertAtSelection = (text) => {
      if (!document.execCommand("insertText", false, text)) {
        textarea.setRangeText(text, textarea.selectionStart, textarea.selectionEnd, "end");
        textarea.dispatchEvent(new Event("input"));
      }
    };
    const changed = () => {
      vm.edit(textarea.value);
      autoSaveLater();
      if (find.open) {
        computeMatches();
      }
      refreshCode();
    };
    editor.addEventListener("input", () => {
      undoHistory.edit(textarea.value, textarea.selectionStart, textarea.selectionEnd);
      changed();
    });
    // Undo and redo run on the editor's own stack, from the keys and from the browser's Edit menu.
    const stepHistory = (action) => {
      const target = action === "redo" ? undoHistory.redo() : undoHistory.undo();
      if (target) {
        textarea.value = target.value;
        textarea.setSelectionRange(target.start, target.end);
        changed();
      }
    };
    editor.addEventListener("beforeinput", (event) => {
      if (event.inputType === "historyUndo" || event.inputType === "historyRedo") {
        event.preventDefault();
        stepHistory(event.inputType === "historyRedo" ? "redo" : "undo");
      }
    });
    editor.addEventListener("scroll", () => {
      lines.scrollTop = textarea.scrollTop;
      blameGutter.scrollTop = textarea.scrollTop;
      highlight.scrollTop = textarea.scrollTop;
      highlight.scrollLeft = textarea.scrollLeft;
    });
    editor.addEventListener("blur", () => {
      if (autoSaveOnBlur(autoSaveSetting("autoSave", "afterDelay")) && vm.state.dirty) {
        void save({ quiet: true });
      }
    });
    editor.addEventListener("keydown", (event) => {
      const historyAction = historyKeyAction(event);
      if (historyAction) {
        event.preventDefault();
        stepHistory(historyAction);
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void save();
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        openFind();
      } else if (event.key === "Tab" && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
        // Tab indents like the app: spaces up to the next tab stop, or a tab character.
        event.preventDefault();
        insertAtSelection(tabInsertion(textarea.value, textarea.selectionStart, look.indent));
      } else if (event.key === "Escape" && find.open) {
        event.preventDefault();
        closeFind();
      } else if (event.key === "F3" || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "g")) {
        event.preventDefault();
        step(event.shiftKey);
      }
    });
    stack.append(highlight, editor);
    code.append(lines, blameGutter, stack);
    root.append(code, preview, findBar);
    parts.lines = lines;
    parts.drawLook = drawLook;
    parts.refresh = () => {
      if (find.open) {
        computeMatches();
      }
      refreshCode();
    };
    patch(state);
    if (find.open) {
      findInput.value = find.query;
    }
    if ((state.line > 1 || state.column > 1) && !state.loading) {
      const target = editor;
      requestAnimationFrame(() => {
        const offset = (state.line - 1) * look.linePx;
        target.scrollTop = offset;
        lines.scrollTop = offset;
        target.focus();
        const linesBefore = state.text.split("\n").slice(0, state.line - 1);
        const selection = linesBefore.join("\n").length + (state.line > 1 ? 1 : 0) + Math.max(0, state.column - 1);
        target.setSelectionRange(selection, selection);
      });
    }
  };

  // Keep the unsaved buffer with the tab so a tab switch or remount restores it.
  const keepDraft = (state) => {
    if (state.file?.id && !state.loading) {
      context.tabs.setDraft(state.file.id, state.dirty ? { text: state.text, savedText: state.savedText, encoding: state.encoding } : null);
    }
  };

  const render = (state) => {
    keepDraft(state);
    const next = fileViewKey(state);
    if (next !== key) {
      key = next;
      build(state);
      return;
    }
    if (parts) {
      patch(state);
    }
  };

  const unsubscribe = vm.subscribe(render);
  context.files.mount = (file) => vm.open(file, context.tabs.draft(file.id));
  return () => {
    unsubscribe();
    unsubscribeSettings?.();
    cancelAutoSave();
    delete context.files.mount;
  };
}
