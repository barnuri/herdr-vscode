/** @typedef {{ id?: string, children?: LayoutNode[], content?: unknown, [key: string]: unknown }} LayoutNode */

/**
 * @param {LayoutNode | null | undefined} node
 * @param {string} id
 * @returns {LayoutNode | null}
 */
export function findNode(node, id) {
  if (!node) {
    return null;
  }
  if (node.id === id) {
    return node;
  }
  for (const child of node.children ?? []) {
    const hit = findNode(child, id);
    if (hit) {
      return hit;
    }
  }
  return null;
}

// A deep copy of `tree` where the node `id` has `content` (null when there's no such node).
/**
 * @param {LayoutNode} tree
 * @param {string} id
 * @param {unknown} content
 */
export function withContent(tree, id, content) {
  let found = false;
  /** @param {LayoutNode} node @returns {LayoutNode} */
  const walk = (node) => {
    const copy = { ...node };
    if (node.id === id) {
      copy.content = content;
      found = true;
    }
    if (Array.isArray(node.children)) {
      copy.children = node.children.map(walk);
    }
    return copy;
  };
  const out = walk(tree);
  return found ? out : null;
}

// A deep copy of `tree` with child `childId` of node `parentId` moved first ("left") or last
// ("right"); null when nothing moves.
/**
 * @param {LayoutNode} tree
 * @param {string} parentId
 * @param {string} childId
 * @param {"left" | "right"} side
 */
export function withChildAt(tree, parentId, childId, side) {
  const parent = findNode(tree, parentId);
  const kids = parent?.children ?? [];
  const index = kids.findIndex((child) => child.id === childId);
  if (index < 0 || (side === "left" ? index === 0 : index === kids.length - 1)) {
    return null;
  }
  const others = kids.filter((child) => child.id !== childId);
  const ordered = side === "left" ? [kids[index], ...others] : [...others, kids[index]];
  /** @param {LayoutNode} node @returns {LayoutNode} */
  const walk = (node) => {
    const copy = { ...node };
    if (node.id === parentId) {
      copy.children = ordered;
    } else if (Array.isArray(node.children)) {
      copy.children = node.children.map(walk);
    }
    return copy;
  };
  return walk(tree);
}

// Puts `node` right after the child `siblingId` in its parent's children (null: no sibling, or
// a node with that id already exists).
/**
 * @param {LayoutNode} tree
 * @param {string} siblingId
 * @param {LayoutNode} node
 */
export function withChildAfter(tree, siblingId, node) {
  if (findNode(tree, node.id)) {
    return null;
  }
  let placed = false;
  /** @param {LayoutNode} current @returns {LayoutNode} */
  const walk = (current) => {
    const copy = { ...current };
    if (Array.isArray(current.children)) {
      const index = current.children.findIndex((child) => child.id === siblingId);
      copy.children = current.children.map(walk);
      if (index >= 0) {
        copy.children.splice(index + 1, 0, node);
        placed = true;
      }
    }
    return copy;
  };
  const next = walk(tree);
  return placed ? next : null;
}

// Puts `node` first in the children of `parentId` (null: no such parent, or a node with that id
// already exists).
/**
 * @param {LayoutNode} tree
 * @param {string} parentId
 * @param {LayoutNode} node
 */
export function withChildFirst(tree, parentId, node) {
  if (findNode(tree, node.id) || !Array.isArray(findNode(tree, parentId)?.children)) {
    return null;
  }
  /** @param {LayoutNode} current @returns {LayoutNode} */
  const walk = (current) => {
    const copy = { ...current };
    if (current.id === parentId) {
      copy.children = [node, ...current.children];
    } else if (Array.isArray(current.children)) {
      copy.children = current.children.map(walk);
    }
    return copy;
  };
  return walk(tree);
}

// Zen mode (WB-15, View: Toggle Zen Mode): hide the blocks around the editor, then show again only
// the ones Zen hid. `saved` is the list Zen hid last time (null when Zen is off).
// -> { hide: ids, show: ids, saved: ids|null }
/**
 * @param {LayoutNode | null | undefined} tree @param {string[] | null | undefined} saved @param {string[]} ids
 * @returns {{ hide: string[], show: string[], saved: string[] | null }}
 */
export function zenToggle(tree, saved, ids) {
  if (saved) {
    /** @type {string[]} */
    const none = [];
    return { hide: none, show: saved.filter((id) => findNode(tree, id)), saved: null };
  }
  const hide = ids.filter((id) => {
    const node = findNode(tree, id);
    return node && !node.hidden;
  });
  return { hide, show: [], saved: hide };
}

// tabs.sizing (VS Code workbench.editor.tabSizing) -> how a tab's label is sized:
// "fit" (default): label up to 170 px; "shrink": tabs shrink to 60 px when the bar is full;
// "fixed": every tab the same width (VS Code's default fixed width, 160 px).
/** @param {unknown} sizing @returns {{ labelMax: number, shrink: boolean, width: number | null }} */
export function tabSizing(sizing) {
  if (sizing === "shrink") {
    return { labelMax: 170, shrink: true, width: null };
  }
  if (sizing === "fixed") {
    return { labelMax: 110, shrink: false, width: 160 };
  }
  return { labelMax: 170, shrink: false, width: null };
}

// A deep copy of `tree` without the node `id` -> { tree, node } (node null when there is none).
/** @param {LayoutNode} tree @param {string} id @returns {{ tree: LayoutNode, node: LayoutNode | null }} */
export function withoutNode(tree, id) {
  /** @type {LayoutNode | null} */
  let removed = null;
  /** @param {LayoutNode} node @returns {LayoutNode} */
  const walk = (node) => {
    const copy = { ...node };
    if (Array.isArray(node.children)) {
      const hit = node.children.find((child) => child.id === id);
      removed = hit ?? removed;
      copy.children = node.children.filter((child) => child.id !== id).map(walk);
    }
    return copy;
  };
  const out = walk(tree);
  return { tree: out, node: removed };
}

// Panel position (WB-04, VS Code workbench.panel.defaultLocation / View: Move Panel Left|Right|Bottom).
// The panel block sits under the editor ("bottom") or beside the editor area, in the body row.
export const PANEL_POSITIONS = ["bottom", "left", "right"];

/** @param {LayoutNode | null | undefined} tree @param {{ panel?: string, work?: string, body?: string }} [ids] @returns {string | null} */
export function panelPosition(tree, ids = {}) {
  const { panel = "bottom", work = "work", body = "body" } = ids;
  if (findNode(findNode(tree, work), panel)) {
    return "bottom";
  }
  const row = findNode(tree, body)?.children ?? [];
  const at = row.findIndex((child) => child.id === panel);
  const workAt = row.findIndex((child) => child.id === work);
  if (at < 0 || workAt < 0) {
    return null;
  }
  return at < workAt ? "left" : "right";
}

// A copy of `tree` with the panel moved to `position`; null when it is there already or the
// layout has no panel, editor column or body row.
/** @param {LayoutNode} tree @param {string} position @param {{ panel?: string, work?: string, body?: string, editor?: string }} [ids] */
export function withPanelAt(tree, position, ids = {}) {
  const { panel = "bottom", work = "work", body = "body", editor = "editor" } = ids;
  const now = panelPosition(tree, ids);
  if (!now || now === position || !PANEL_POSITIONS.includes(position) || !findNode(tree, editor)) {
    return null;
  }
  const { tree: rest, node } = withoutNode(tree, panel);
  if (!node) {
    return null;
  }
  const moved = { ...node, hidden: false };
  if (position === "bottom") {
    return withChildAfter(rest, editor, moved);
  }
  /** @param {LayoutNode} current @returns {LayoutNode} */
  const walk = (current) => {
    const copy = { ...current };
    if (Array.isArray(current.children)) {
      copy.children = current.children.map(walk);
      if (current.id === body) {
        const at = copy.children.findIndex((child) => child.id === work);
        copy.children.splice(position === "left" ? at : at + 1, 0, moved);
      }
    }
    return copy;
  };
  return walk(rest);
}

// Secondary Side Bar (WB-03): a second side-bar column at the right end of the body row, with its
// own stack of views. Views move between the two stacks; the column goes away when it is empty.
export const SECONDARY = { column: "sidebar2", title: "sidebar2-title", stack: "sidebar2-views" };

/** @param {LayoutNode | null | undefined} tree @param {string} viewId @param {string} primaryStack @returns {string | null} */
export function stackOf(tree, viewId, primaryStack) {
  for (const stack of [primaryStack, SECONDARY.stack]) {
    if ((findNode(tree, stack)?.children ?? []).some((child) => child.id === viewId)) {
      return stack;
    }
  }
  return null;
}

/** @param {LayoutNode} primary @param {LayoutNode} view @returns {LayoutNode} */
function secondaryColumn(primary, view) {
  const { children: _children, id: _id, size: _size, hidden: _hidden, ...look } = primary;
  return {
    ...look, id: SECONDARY.column, size: { px: 300 },
    children: [
      { id: SECONDARY.title, type: "block", content: { mod: "herdr-vscode-activity", props: { title: true, stack: SECONDARY.stack } }, size: { px: 32 } },
      // withViewMoved adds the view itself.
      { id: SECONDARY.stack, type: "stack", active: view.id, children: [] },
    ],
  };
}

// Moves view `viewId` to the other side bar -> a new tree, or null when the layout can't.
/** @param {LayoutNode} tree @param {string} viewId @param {{ primaryStack: string, primaryColumn: string, body?: string }} ids */
export function withViewMoved(tree, viewId, ids) {
  const { primaryStack, primaryColumn, body = "body" } = ids;
  const from = stackOf(tree, viewId, primaryStack);
  const primary = findNode(tree, primaryColumn);
  if (!from || !primary || !findNode(tree, body)) {
    return null;
  }
  const to = from === primaryStack ? SECONDARY.stack : primaryStack;
  const fromKids = findNode(tree, from)?.children ?? [];
  if (from === primaryStack && fromKids.length < 2) {
    return null;
  }
  const { tree: rest, node } = withoutNode(tree, viewId);
  if (!node) {
    return null;
  }
  /** @param {LayoutNode} current @returns {LayoutNode} */
  const fixActive = (current) => {
    const copy = { ...current };
    if (current.id === from && copy.active === viewId) {
      copy.active = copy.children?.[0]?.id;
    }
    if (current.id === to) {
      copy.children = [...(current.children ?? []), node];
      copy.active = viewId;
    }
    if (Array.isArray(copy.children) && current.id !== to) {
      copy.children = copy.children.map(fixActive);
    }
    return copy;
  };
  if (to === SECONDARY.stack && !findNode(rest, SECONDARY.stack)) {
    const column = secondaryColumn(primary, node);
    /** @param {LayoutNode} current @returns {LayoutNode} */
    const addColumn = (current) => {
      const copy = { ...current };
      if (Array.isArray(current.children)) {
        copy.children = current.id === body ? [...current.children.map(addColumn), column] : current.children.map(addColumn);
      }
      return copy;
    };
    return fixActive(addColumn(rest));
  }
  const moved = fixActive(rest);
  if (from === SECONDARY.stack && !(findNode(moved, SECONDARY.stack)?.children ?? []).length) {
    return withoutNode(moved, SECONDARY.column).tree;
  }
  return moved;
}

/** @param {LayoutNode} tree @param {string} viewId @param {{ primaryStack: string, primaryColumn: string, body?: string }} ids @param {string} targetStack */
export function withViewMovedTo(tree, viewId, ids, targetStack) {
  const current = stackOf(tree, viewId, ids.primaryStack);
  if (!current || ![ids.primaryStack, SECONDARY.stack].includes(targetStack) || current === targetStack) {
    return current === targetStack ? tree : null;
  }
  return withViewMoved(tree, viewId, ids);
}

// Tab drag (WB-08): the target index and marker edge for a tab dropped over another tab.
/** @param {number | null | undefined} from @param {number} over @param {"before" | "after"} [side] @returns {{ index: number, side: "before" | "after" } | null} */
export function tabDropTarget(from, over, side = "before") {
  if (from === null || from === undefined) {
    return null;
  }
  const insertion = over + (side === "after" ? 1 : 0);
  const index = Math.max(0, insertion - (from < insertion ? 1 : 0));
  return index === from ? null : { index, side };
}

/** @param {number | null | undefined} from @param {number} over @param {"before" | "after"} [side] */
export const tabDropSide = (from, over, side = "before") => tabDropTarget(from, over, side)?.side ?? null;
