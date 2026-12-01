import { createWorkspaceVm } from "/shared/web-views-core.js";

function icon(dir, expanded) {
  if (!dir) {
    return "·";
  }
  return expanded ? "▾" : "▸";
}

export function mountWorkspace(element, context) {
  const vm = createWorkspaceVm(context.host);
  element.className = "web-view workspace-view";

  const render = (state) => {
    element.replaceChildren();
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
      heading.textContent = root.name || root.path.split("/").pop();
      element.append(heading);
      appendEntries(element, root, "", 0, state);
    }
  };

  function appendEntries(parent, root, rel, depth, state) {
    const entries = state.entries.get(`${root.path}:${rel}`) || [];
    for (const entry of entries) {
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      const id = `${root.path}:${childRel}`;
      const expanded = state.expanded.has(id);
      const button = document.createElement("button");
      button.className = `tree-row${state.selected?.path === `${root.path}/${childRel}` ? " selected" : ""}`;
      button.style.setProperty("--depth", String(depth));
      button.textContent = `${icon(entry.dir, expanded)} ${entry.name}`;
      button.addEventListener("click", async () => {
        vm.select(root, childRel, entry.dir);
        if (entry.dir) {
          await vm.toggle(root, childRel);
        } else {
          context.openFile({ root, rel: childRel });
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
  return unsubscribe;
}
