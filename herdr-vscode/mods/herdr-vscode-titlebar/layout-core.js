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
