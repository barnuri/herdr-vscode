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

export const FLOATING_EDITOR_MOD = "herdr-vscode-files";

// The in-app floating editor: an OverlaySpec `kind: "window"` that shows the files mod's editor view for one file.
// The key makes Herdr remember where the window was dropped and reopen it on the next start.
/** @param {{ root?: string, rel?: string } | null | undefined} file @param {string | undefined} space @param {{ width?: number, height?: number }} size */
export function floatingEditorOverlay(file, space, size = {}) {
  if (!file?.root || !file?.rel) {
    return null;
  }
  const { width, height } = /** @type {{ width: number, height: number }} */ (floatingWindowSpec("editor", size));
  return {
    kind: /** @type {const} */ ("window"),
    mod: FLOATING_EDITOR_MOD,
    key: `herdr-vscode.float:${file.root}/${file.rel}`,
    keep: true,
    width,
    height,
    props: { mode: "view", file: { root: file.root, rel: file.rel }, fixed: true, space },
  };
}

// Remote machines for a menu: `machines()` lists this computer as `name: null`, which needs no menu row.
/** @param {{ name: string | null, layout: string }[] | null | undefined} machines */
export function machineMenuItems(machines) {
  return (machines ?? [])
    .filter((machine) => typeof machine.name === "string" && machine.name)
    .map((machine) => {
      const name = /** @type {string} */ (machine.name);
      const ready = machine.layout === "ready";
      return { id: `machine-${name}`, machine: name, ready, label: ready ? `New Space on ${name}` : `${name} (${machine.layout === "loading" ? "connecting" : "unavailable"})` };
    });
}

// Rows for the "View: Apply Layout..." popup: one per name from `layouts()` (main first), the shown one checked.
// `layout.switch {name}` applies a row. Names that are not nonempty strings are dropped, repeats keep their first row.
/** @param {unknown} names @param {unknown} active */
export function layoutChoices(names, active) {
  const seen = new Set();
  /** @type {{ id: string, name: string, active: boolean }[]} */
  const rows = [];
  for (const name of Array.isArray(names) ? names : []) {
    if (typeof name === "string" && name && !seen.has(name)) {
      seen.add(name);
      rows.push({ id: `layout-${name}`, name, active: name === active });
    }
  }
  return rows;
}
