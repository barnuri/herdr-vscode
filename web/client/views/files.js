import { autoSaveOnBlur, autoSaveTimerDelay, createFilesVm, fileEditorText, fileViewKey, imageMimeType } from "/shared/web-views-core.js";
import { ENCODINGS } from "/shared/encoding-core.js";
import { resolveSaveAs } from "/shared/untitled-core.js";
import { fileIcon } from "../icons.js";

function lineNumbers(text) {
  const count = Math.max(1, text.split("\n").length);
  return Array.from({ length: count }, (_, index) => index + 1).join("\n");
}

export function mountFiles(element, context) {
  const vm = createFilesVm(context.host);
  const root = document.createElement("div");
  root.className = "file-preview";
  element.append(root);
  let editor = null;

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
    const answer = window.prompt("Save As (a path: absolute, ~/, or relative to the repo)", file.untitled ? "" : file.path);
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

  const save = async ({ quiet = false, encoding = null } = {}) => {
    if (vm.state.file?.untitled) {
      if (!quiet) {
        await promptSaveAs();
      }
      return;
    }
    cancelAutoSave();
    const saved = await vm.save({ encoding });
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
          void save({ quiet: true });
        }
      }, delay);
    }
  };

  let key = null;
  let parts = null;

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
    }
    const numbers = lineNumbers(state.text);
    if (parts.lines.textContent !== numbers) {
      parts.lines.textContent = numbers;
    }
  };

  const build = (state) => {
    root.replaceChildren();
    editor = null;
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
    parts = { status, saveButton, saveAsButton, error, lines: null, reopen, saveAs };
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
    const lines = document.createElement("pre");
    lines.className = "line-numbers";
    editor = document.createElement("textarea");
    editor.className = "file-editor";
    editor.setAttribute("aria-label", `Edit ${state.file.rel || state.file.path}`);
    editor.disabled = state.loading;
    editor.spellcheck = false;
    editor.addEventListener("input", () => {
      vm.edit(editor.value);
      autoSaveLater();
    });
    editor.addEventListener("blur", () => {
      if (autoSaveOnBlur(autoSaveSetting("autoSave", "afterDelay")) && vm.state.dirty) {
        void save({ quiet: true });
      }
    });
    editor.addEventListener("keydown", (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void save();
      }
    });
    code.append(lines, editor);
    root.append(code);
    parts.lines = lines;
    patch(state);
    if ((state.line > 1 || state.column > 1) && !state.loading) {
      const target = editor;
      requestAnimationFrame(() => {
        const offset = (state.line - 1) * 20;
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
    cancelAutoSave();
    delete context.files.mount;
  };
}
