export const GROUP_SIDES = Object.freeze(["left", "right", "up", "down"]);

/** @param {{ id?: unknown, tabs?: unknown[] }[]} groups @param {string} targetId @param {boolean} locked */
export function withLockedGroup(groups, targetId, locked) {
  const found = groups.findIndex((group) => group.id === targetId);
  if (found < 0) {
    return null;
  }
  return groups.map((group, index) => (index === found ? { ...group, locked: Boolean(locked) } : { ...group }));
}

/** @param {{ id?: unknown, tabs?: unknown[] }} source @param {{ id?: unknown, tabs?: unknown[], locked?: boolean }} target @param {string} tab */
export function moveTabToGroup(source, target, tab) {
  if (target.locked || !source.tabs?.includes(tab)) {
    return null;
  }
  return {
    source: { ...source, tabs: source.tabs.filter((candidate) => candidate !== tab) },
    target: { ...target, tabs: [...(target.tabs ?? []), tab] },
  };
}

/** @param {string} groupId @param {string} side */
export function splitGroupRequest(groupId, side) {
  return groupId && GROUP_SIDES.includes(side) ? { groupId, side, sharedModel: true } : null;
}

/** @param {string} key @param {{ width?: number, height?: number }} size */
export function floatingWindowSpec(key, size = {}) {
  if (!key) {
    return null;
  }
  return { key, width: Math.max(320, Number(size.width) || 800), height: Math.max(240, Number(size.height) || 600) };
}
