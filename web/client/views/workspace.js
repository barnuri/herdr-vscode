import { createWorkspaceVm, settingValue, TABS_KEY } from "/shared/web-views-core.js";
import { clampIndent, guideLevels, guideMode, guideX, rowPadding } from "/shared/tree-core.js";
import { UNDO_DROP_KEY, journalPop, journalPush, journalTop, parseTrashMoves, undoDropSteps, undoLabel } from "/shared/fileops-core.js";
import { deletePlan, movePlan, newEntryPlan, renamePlan, rootHolding, undoRoot } from "/shared/web-rpc-core.js";
import { fileIcon, icon } from "../icons.js";
import { confirmDialog, promptDialog } from "./dialog.js";

const baseName = (path) => path.slice(path.lastIndexOf("/") + 1);
const parentOf = (path) => path.slice(0, path.lastIndexOf("/"));


export function mountWorkspace(element, context) {
  const vm = createWorkspaceVm(context.host);
  element.className = "web-view workspace-view";
  const DRAG_TYPE = "application/x-herdr-path";
  const host = context.host;
  let menu = null;

  const closeMenu = () => {
    menu?.remove();
    menu = null;
  };
  const roots = () => vm.state.roots;
  const say = (title, body, level = "info") => host.notify({ title, body, level });

  async function namesIn(dir) {
    try {
      return new Set((await host.fs.list(dir)).map((entry) => entry.name));
    } catch {
      return new Set();
    }
  }

  // Runs the plan's steps in order in `cwd`; the first failing step stops the rest.
  async function runSteps(steps, cwd) {
    let last = { code: 0, stdout: "", stderr: "" };
    for (const step of steps) {
      last = await host.exec(step.cmd, step.args, { cwd });
      if (last.code !== 0) {
        throw new Error(last.stderr.trim() || `${step.cmd} failed (${last.code})`);
      }
    }
    return last;
  }

  // Reloads every listed folder the Explorer already shows.
  async function reload(...folders) {
    for (const folder of new Set(folders)) {
      const root = rootHolding(folder, roots(), { allowRoot: true });
      if (!root) {
        continue;
      }
      const rel = folder.slice(root.path.length + 1);
      if (!rel || vm.state.entries.has(`${root.path}:${rel}`)) {
        await vm.load(root, rel).catch(() => {});
      }
    }
  }

  const journal = (entry) => host.shared.set(UNDO_DROP_KEY, journalPush(host.shared.get(UNDO_DROP_KEY), { ...entry, on: null, at: Date.now() }));
  const attempt = async (title, work) => {
    try {
      await work();
    } catch (error) {
      say(title, String(error?.message || error), "error");
    }
  };

  async function createEntry(dir, kind) {
    const name = await promptDialog({
      title: kind === "file" ? "New File" : "New Folder",
      label: "Name",
      message: `Created in ${dir}. Use a / to nest folders.`,
      confirmLabel: "Create",
    });
    if (name === null) {
      return;
    }
    await attempt("Not created", async () => {
      const draft = String(name).trim().split("/").map((_, index, parts) => `${dir}/${parts.slice(0, index + 1).join("/")}`);
      const taken = new Set();
      for (const candidate of draft) {
        if ((await namesIn(parentOf(candidate))).has(baseName(candidate))) {
          taken.add(candidate);
        }
      }
      const plan = newEntryPlan({ dir, name, kind, roots: roots(), exists: (path) => taken.has(path) });
      if (plan.error) {
        throw new Error(plan.error);
      }
      await runSteps(plan.steps, dir);
      journal({ label: plan.label, copy: true, moves: [{ to: plan.outer }] });
      await reload(dir, parentOf(plan.target));
      if (kind === "file") {
        const root = rootHolding(plan.target, roots());
        context.openFile({ root, rel: plan.target.slice(root.path.length + 1), preview: true });
      }
      say(plan.done, undefined, "success");
    });
  }

  async function renameEntry(path) {
    const name = await promptDialog({ title: "Rename", message: path, label: "New name", value: baseName(path), confirmLabel: "Rename" });
    if (name === null) {
      return;
    }
    await attempt("Not renamed", async () => {
      const plan = renamePlan({ path, name, roots: roots(), names: await namesIn(parentOf(path)) });
      if (plan.error) {
        throw new Error(plan.error);
      }
      if (plan.skip) {
        return;
      }
      await runSteps(plan.steps, parentOf(path));
      journal({ label: plan.label, copy: false, moves: [{ from: path, to: plan.target }] });
      await reload(parentOf(path));
      say(plan.done, undefined, "success");
    });
  }

  async function deleteEntry(path) {
    if (settingValue(host, "explorer", "confirmDelete") && !(await confirmDialog({ title: "Move to the Trash", message: baseName(path), confirmLabel: "Move to Trash", danger: true }))) {
      return;
    }
    await attempt("Not deleted", async () => {
      const plan = deletePlan({ paths: [path], roots: roots() });
      if (!plan.paths.length) {
        throw new Error(`${path} is outside the workspace folders.`);
      }
      const result = await runSteps([{ cmd: "trash", args: ["-v", ...plan.paths] }], parentOf(path));
      const moves = parseTrashMoves(result.stdout, plan.paths);
      if (moves.length) {
        journal({ label: "Delete", copy: false, moves });
      }
      await reload(parentOf(path));
      say(`Moved ${baseName(path)} to the Trash`, undefined, "success");
    });
  }

  async function moveEntries(sources, targetDir) {
    await attempt("Not moved", async () => {
      const plan = movePlan({ sources, targetDir, roots: roots(), names: await namesIn(targetDir) });
      if (plan.error) {
        throw new Error(plan.error);
      }
      if (!plan.moves.length) {
        throw new Error(plan.rejected.map((item) => `${baseName(item.from)}: ${item.reason}`).join("; ") || "Nothing to move.");
      }
      await runSteps(plan.steps, targetDir);
      journal({ label: "Move", copy: false, moves: plan.moves });
      await reload(targetDir, ...plan.moves.map((move) => parentOf(move.from)));
      say(plan.moves.length === 1 ? `Moved ${baseName(plan.moves[0].to)}` : `Moved ${plan.moves.length} items`, undefined, "success");
    });
  }

  // Undo reverses the newest journal entry (shared with the desktop Explorer).
  async function undo() {
    await attempt("Not undone", async () => {
      const entry = journalTop(host.shared.get(UNDO_DROP_KEY));
      const steps = undoDropSteps(entry);
      if (!entry || !steps.length) {
        throw new Error("Nothing to undo.");
      }
      const root = undoRoot(entry, roots());
      if (!root) {
        throw new Error("The entry is outside the workspace folders.");
      }
      const paths = entry.moves.flatMap((move) => [move.from, move.to]).filter(Boolean);
      if (!entry.copy) {
        for (const move of entry.moves) {
          if ((await namesIn(parentOf(move.from))).has(baseName(move.from))) {
            throw new Error(`${move.from} exists again.`);
          }
        }
      }
      await runSteps(steps, root.path);
      host.shared.set(UNDO_DROP_KEY, journalPop(host.shared.get(UNDO_DROP_KEY)));
      await reload(...paths.map(parentOf));
      say(`Undid ${entry.label ?? "Move"}`, undefined, "success");
    });
  }

  // Workspace commands: the file or folder is typed as an absolute path (the web has no native picker).
  async function openWorkspace() {
    const file = await promptDialog({ title: "Open Workspace", label: "Workspace file", message: "The absolute path to a .code-workspace file.", placeholder: "/repo/app.code-workspace", confirmLabel: "Open" });
    if (file === null) {
      return;
    }
    await attempt("Workspace not opened", async () => {
      const workspace = await vm.openWorkspace(file);
      say(`Opened ${workspace.name}`, `${workspace.roots.length} folders`, "success");
    });
  }

  async function addFolder() {
    const folder = await promptDialog({ title: "Add Folder to Workspace", label: "Folder", message: "The absolute path of a folder to add.", placeholder: "/repo/packages/app", confirmLabel: "Add" });
    if (folder === null) {
      return;
    }
    await attempt("Folder not added", async () => {
      const workspace = await vm.addFolder(folder);
      say(workspace.file ? `Added to ${workspace.name}` : "Added to the workspace", folder.trim(), "success");
    });
  }

  async function saveWorkspace() {
    const current = host.shared.get("herdr-vscode.workspace");
    const file = await promptDialog({ title: "Save Workspace As", label: "Workspace file", message: "The absolute path, ending in .code-workspace.", value: current?.file ?? "", placeholder: "/repo/app.code-workspace", confirmLabel: "Save" });
    if (file === null) {
      return;
    }
    await attempt("Workspace not saved", async () => {
      let result = await vm.saveWorkspaceAs(file);
      if (result.exists) {
        if (!(await confirmDialog({ title: "Replace Workspace File", message: `${result.file} exists. Replace it?`, confirmLabel: "Replace", danger: true }))) {
          return;
        }
        result = await vm.saveWorkspaceAs(file, { overwrite: true });
      }
      say(`Saved ${result.workspace.name}`, result.file, "success");
    });
  }

  function appendToolbar() {
    const bar = document.createElement("div");
    bar.className = "workspace-toolbar";
    bar.style.cssText = "display:flex;gap:4px;flex-wrap:wrap;margin-bottom:6px";
    for (const [label, run] of [["Open Workspace…", openWorkspace], ["Add Folder…", addFolder], ["Save Workspace As…", saveWorkspace]]) {
      const button = document.createElement("button");
      button.textContent = label;
      button.style.cssText = "min-height:28px;padding:4px 8px";
      button.addEventListener("click", () => void run());
      bar.append(button);
    }
    element.append(bar);
  }

  // The context menu of an Explorer row (`path` is the row's absolute path, `dir` whether it is a folder)
  // or of a root heading (`root` set).
  function openMenu(event, { path, dir, root = false }) {
    event.preventDefault();
    closeMenu();
    const folder = dir ? path : parentOf(path);
    const items = [
      ["New File", () => createEntry(folder, "file")],
      ["New Folder", () => createEntry(folder, "folder")],
    ];
    if (!root) {
      items.push(["Rename", () => renameEntry(path)], ["Delete", () => deleteEntry(path)]);
    }
    items.push(["Copy Path", () => host.clipboard.write(path).catch((error) => say("Not copied", String(error?.message || error), "error"))]);
    const top = journalTop(host.shared.get(UNDO_DROP_KEY));
    if (top) {
      items.push([undoLabel(top), undo]);
    }
    menu = document.createElement("div");
    menu.className = "tab-menu tree-menu";
    menu.setAttribute("role", "menu");
    menu.style.cssText = `position:fixed;left:${event.clientX}px;top:${event.clientY}px;z-index:1000;display:flex;flex-direction:column;min-width:160px;padding:4px 0;background:var(--tab-active);border:1px solid var(--border);box-shadow:0 2px 8px rgba(0,0,0,.4)`;
    for (const [label, run] of items) {
      const entry = document.createElement("button");
      entry.setAttribute("role", "menuitem");
      entry.textContent = label;
      entry.style.cssText = "text-align:left;padding:6px 14px;min-height:28px";
      entry.addEventListener("click", () => {
        closeMenu();
        void run();
      });
      menu.append(entry);
    }
    document.body.append(menu);
  }
  const onOutside = (event) => {
    if (menu && !menu.contains(event.target)) {
      closeMenu();
    }
  };
  const onKey = (event) => {
    if (event.key === "Escape") {
      closeMenu();
    }
  };
  document.addEventListener("pointerdown", onOutside);
  document.addEventListener("keydown", onKey);

  // A folder row or a root heading takes a dropped Explorer row: it moves into that folder.
  function acceptDrops(target, folder) {
    target.addEventListener("dragover", (event) => {
      if (event.dataTransfer?.types.includes(DRAG_TYPE)) {
        event.preventDefault();
      }
    });
    target.addEventListener("drop", async (event) => {
      const source = event.dataTransfer?.getData(DRAG_TYPE);
      if (source) {
        event.preventDefault();
        event.stopPropagation();
        if (settingValue(host, "explorer", "confirmDragAndDrop") && !(await confirmDialog({ title: "Move into a Folder", message: `Move ${baseName(source)} into ${baseName(folder)}?`, confirmLabel: "Move" }))) {
          return;
        }
        void moveEntries([source], folder);
      }
    });
  }

  const render = (state) => {
    element.replaceChildren();
    element.style.setProperty("--indent", `${clampIndent(settingValue(host, "explorer", "indent"))}px`);
    element.dataset.guides = guideMode(settingValue(host, "explorer", "indentGuides"));
    appendToolbar();
    if (state.error) {
      const error = document.createElement("p");
      error.className = "view-error";
      error.textContent = state.error;
      element.append(error);
    }
    if (!state.roots.length) {
      const empty = document.createElement("p");
      empty.className = "view-empty";
      empty.textContent = "Open a folder or select a terminal in a workspace.";
      element.append(empty);
      return;
    }
    for (const root of state.roots) {
      const heading = document.createElement("button");
      heading.className = "workspace-root";
      const rootIcon = fileIcon(root.path, { dir: true, open: true });
      rootIcon.classList.add("workspace-root-icon");
      const rootLabel = document.createElement("span");
      rootLabel.className = "workspace-root-label";
      rootLabel.textContent = root.name || root.path.split("/").pop();
      heading.append(rootIcon, rootLabel);
      heading.addEventListener("contextmenu", (event) => openMenu(event, { path: root.path, dir: true, root: true }));
      acceptDrops(heading, root.path);
      element.append(heading);
      appendEntries(element, root, "", 0, state);
    }
  };

  function appendEntries(parent, root, rel, depth, state) {
    const entries = vm.visibleEntries(state, root, rel);
    for (const entry of entries) {
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      const id = `${root.path}:${childRel}`;
      const expanded = state.expanded.has(id);
      const button = document.createElement("button");
      const selected = state.selected?.path === `${root.path}/${childRel}`;
      button.className = `tree-row${selected ? " selected" : ""}`;
      button.dataset.depth = String(depth);
      button.style.paddingLeft = `${rowPadding(depth, clampIndent(settingValue(host, "explorer", "indent")))}px`;
      for (const level of guideLevels(depth)) {
        const guide = document.createElement("span");
        guide.className = `tree-guide${selected && level === depth - 1 ? " active" : ""}`;
        guide.style.left = `${guideX(level, clampIndent(settingValue(host, "explorer", "indent")))}px`;
        button.append(guide);
      }
      const chevron = document.createElement("span");
      chevron.className = "tree-chevron";
      if (entry.dir) {
        chevron.append(icon(expanded ? "chevron-down" : "chevron-right"));
      }
      const label = document.createElement("span");
      label.className = "tree-label";
      label.textContent = entry.name;
      button.append(chevron, fileIcon(childRel, { dir: entry.dir, open: expanded }), label);
      button.addEventListener("click", async () => {
        vm.select(root, childRel, entry.dir);
        if (entry.dir) {
          await vm.toggle(root, childRel);
        } else {
          context.openFile({ root, rel: childRel, preview: true });
        }
      });
      button.addEventListener("contextmenu", (event) => {
        vm.select(root, childRel, entry.dir);
        openMenu(event, { path: `${root.path}/${childRel}`, dir: entry.dir });
      });
      button.draggable = true;
      button.addEventListener("dragstart", (event) => {
        event.dataTransfer?.setData(DRAG_TYPE, `${root.path}/${childRel}`);
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = "move";
        }
      });
      if (entry.dir) {
        acceptDrops(button, `${root.path}/${childRel}`);
      }
      // A double click keeps the file open: it stops being a preview tab.
      button.addEventListener("dblclick", () => {
        if (!entry.dir) {
          context.openFile({ root, rel: childRel, preview: false });
        }
      });
      parent.append(button);
      if (entry.dir && expanded) {
        appendEntries(parent, root, childRel, depth + 1, state);
      }
    }
  }

  const unsubscribe = vm.subscribe(render);
  void vm.refresh();
  // explorer.autoReveal: the active tab's file is revealed in the tree once per tab change.
  let revealed = null;
  const onTabs = () => {
    const stored = host.shared.get(TABS_KEY);
    const path = stored?.tabs?.find((tab) => tab.id === stored.active)?.path ?? null;
    if (!path || path === revealed || settingValue(host, "explorer", "autoReveal") !== true) {
      revealed = path;
      return;
    }
    revealed = path;
    void vm.reveal(path);
  };
  const unwatchTabs = host.shared.on(TABS_KEY, onTabs);
  const unwatchSettings = host.settings.on?.(() => void vm.settingsChanged());
  return () => {
    closeMenu();
    document.removeEventListener("pointerdown", onOutside);
    document.removeEventListener("keydown", onKey);
    unsubscribe?.();
    unwatchTabs?.();
    unwatchSettings?.();
  };
}
