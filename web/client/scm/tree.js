// Source Control "View as Tree": a flat file list as folder rows and file rows, each with its depth.
// A chain of folders that hold only one folder shows as one row ("src/lib"), like the app view.

/**
 * @typedef {{ kind: "dir", label: string, path: string, depth: number }} TreeDir
 * @typedef {{ kind: "file", file: { path: string }, depth: number }} TreeFile
 */

/** @param {{ dirs: Map<string, any>, files: any[] }} node @param {string} prefix @param {number} depth @param {(TreeDir | TreeFile)[]} out */
function walk(node, prefix, depth, out) {
  for (const [name, child] of [...node.dirs].toSorted(([a], [b]) => a.localeCompare(b))) {
    let label = name;
    let current = child;
    while (current.files.length === 0 && current.dirs.size === 1) {
      const [[childName, only]] = [...current.dirs];
      label += `/${childName}`;
      current = only;
    }
    const path = `${prefix}${label}`;
    out.push({ kind: "dir", label, path, depth });
    walk(current, `${path}/`, depth + 1, out);
  }
  for (const file of node.files.toSorted((a, b) => a.path.localeCompare(b.path))) {
    out.push({ kind: "file", file, depth });
  }
}

/** @param {{ path: string }[]} files @returns {(TreeDir | TreeFile)[]} folders first, then files, each level sorted by name */
export function treeRows(files) {
  const root = { dirs: new Map(), files: /** @type {any[]} */ ([]) };
  for (const file of files) {
    const parts = file.path.split("/");
    parts.pop();
    let node = root;
    for (const part of parts) {
      if (!node.dirs.has(part)) {
        node.dirs.set(part, { dirs: new Map(), files: [] });
      }
      node = node.dirs.get(part);
    }
    node.files.push(file);
  }
  const out = /** @type {(TreeDir | TreeFile)[]} */ ([]);
  walk(root, "", 0, out);
  return out;
}

// Same clamp as the explorer.indent setting (0 to 40 px, 16 by default).
/** @param {unknown} value */
export function clampTreeIndent(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(40, Math.max(0, Math.round(number))) : 16;
}
