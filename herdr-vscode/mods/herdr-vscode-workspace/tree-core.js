// VS Code's tree layout (abstractTree): an 8px start, `indent` px per level, a 16px twistie
// (reserved for files too), then the icon and the label. Indent guides are 1px lines centred
// under each ancestor's twistie.
export const TREE_START_PX = 8;
export const TWISTIE_PX = 16;
export const TWISTIE_GAP_PX = 2;
export const DEFAULT_INDENT = 16;
export const MIN_INDENT = 0;
export const MAX_INDENT = 40;
export const GUIDES_ALWAYS = "always";
export const GUIDES_ON_HOVER = "onHover";
export const GUIDES_NONE = "none";
const GUIDE_MODES = [GUIDES_ALWAYS, GUIDES_ON_HOVER, GUIDES_NONE];

/** @param {unknown} value */
export function clampIndent(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return DEFAULT_INDENT;
  }
  return Math.min(MAX_INDENT, Math.max(MIN_INDENT, Math.round(number)));
}

/** @param {unknown} value */
export const guideMode = (value) => (GUIDE_MODES.includes(/** @type {string} */ (value)) ? /** @type {string} */ (value) : GUIDES_ALWAYS);

// Left padding of a row at `depth` (0 = top level).
/** @param {number} depth @param {number} indent */
export const rowPadding = (depth, indent) => TREE_START_PX + depth * indent;

// x of the guide for ancestor `level` (0-based): the centre of that ancestor's twistie.
/** @param {number} level @param {number} indent */
export const guideX = (level, indent) => TREE_START_PX + level * indent + TWISTIE_PX / 2;

// The levels that draw a guide in a row at `depth`, from `firstLevel` on.
/** @param {number} depth @param {number} [firstLevel] */
export function guideLevels(depth, firstLevel = 0) {
  const levels = [];
  for (let level = Math.max(0, firstLevel); level < depth; level++) {
    levels.push(level);
  }
  return levels;
}

// The guide level that is bright for a row: the level of the selected folder when the row is
// inside it, else null.
/** @param {unknown} rowPath @param {string|null} selectedDir @param {number} selectedDepth */
export function activeGuideLevel(rowPath, selectedDir, selectedDepth) {
  if (!selectedDir || typeof rowPath !== "string" || !rowPath.startsWith(`${selectedDir}/`)) {
    return null;
  }
  return selectedDepth;
}

// Keyboard reach in a tree (AC-01, VS Code list navigation): what a key does to the row `selected`.
// order: the shown row keys, top to bottom; isDir / isOpen describe a key; parentOf gives its folder
// key (null at the top). -> { select?: key, toggle?: key, open?: key } or null for keys it ignores.
/**
 * @param {{ key: string, order: string[], selected: string | null | undefined,
 *   isDir: (key: string) => boolean, isOpen: (key: string) => boolean, parentOf: (key: string) => string | null }} args
 * @returns {{ select?: string, toggle?: string, open?: string } | null}
 */
export function treeKey({ key, order, selected, isDir, isOpen, parentOf }) {
  if (!order.length) {
    return null;
  }
  const at = selected ? order.indexOf(selected) : -1;
  const current = at >= 0 ? order[at] : null;
  const moves = { down: at + 1, up: at - 1, home: 0, end: order.length - 1, pagedown: at + 10, pageup: at - 10 };
  if (key in moves) {
    const index = current === null ? 0 : Math.max(0, Math.min(order.length - 1, moves[/** @type {keyof typeof moves} */ (key)]));
    return order[index] === current ? null : { select: order[index] };
  }
  if (current === null) {
    return null;
  }
  if (key === "right") {
    if (!isDir(current)) {
      return null;
    }
    return isOpen(current) ? (order[at + 1] && parentOf(order[at + 1]) === current ? { select: order[at + 1] } : null) : { toggle: current };
  }
  if (key === "left") {
    if (isDir(current) && isOpen(current)) {
      return { toggle: current };
    }
    const parent = parentOf(current);
    return parent && order.includes(parent) ? { select: parent } : null;
  }
  if (key === "enter" || key === "space") {
    return isDir(current) ? { toggle: current } : { open: current };
  }
  return null;
}
