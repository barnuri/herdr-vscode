/** @param {string|null} saved @param {Array<{path: string}>} roots @returns {Set<string>} */
export function restoreOpenKeys(saved, roots) {
  if (saved !== null) {
    try {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.every((key) => typeof key === "string")) {
        return new Set(parsed);
      }
    } catch {
      // Invalid local state falls back to the initial tree state.
    }
  }
  return new Set(roots.length === 1 ? [`${roots[0].path}\0`] : []);
}

/** @param {unknown} problems @param {unknown} lsp */
export function mergeProblemChecks(problems, lsp) {
  const checks = problems && typeof problems === "object" ? /** @type {Record<string, any>} */ (problems) : {};
  const diagnostics = lsp && typeof lsp === "object" ? /** @type {Record<string, Record<string, any[]>>} */ (lsp) : {};
  /** @type {Record<string, Record<string, any>>} */
  const merged = {};
  for (const [root, check] of Object.entries(checks)) {
    merged[root] = { ...check, items: Array.isArray(check?.items) ? [...check.items] : [] };
  }
  for (const [root, files] of Object.entries(diagnostics)) {
    const items = Object.values(files ?? {}).flat();
    if (!items.length) {
      continue;
    }
    merged[root] = { ...merged[root], items: [...(merged[root]?.items ?? []), ...items] };
  }
  return merged;
}

/** @param {string|null|undefined} disk @param {string} saved @param {{ explicit?: boolean, overwrite?: boolean, confirmed?: string }} [options] */
export function conflictChoice(disk, saved, { explicit = false, overwrite = false, confirmed } = {}) {
  if (disk === undefined || disk?.includes("\0")) {
    return { kind: "unreadable" };
  }
  if (disk === null) {
    return explicit && !overwrite ? { kind: "write", expected: null } : { kind: "missing" };
  }
  if (overwrite) {
    if (disk === confirmed) {
      return { kind: "write", expected: disk };
    }
    return disk === saved ? { kind: "unchanged" } : { kind: "confirm", expected: disk };
  }
  return disk === saved ? { kind: "write", expected: disk } : { kind: "changed" };
}

/** @param {Array<{kind?: string, text?: string, old?: number, next?: number, left?: any, right?: any}>} items */
export function accessibleDiffText(items) {
  const lines = [];
  for (const item of items ?? []) {
    if (item.kind === "@") {
      lines.push(item.text ?? "");
      continue;
    }
    const oldText = item.kind === "pair" ? item.left?.text : item.text;
    const newText = item.kind === "pair" ? item.right?.text : item.text;
    if (item.kind === "-") {
      lines.push(`- ${item.text ?? ""}`);
    } else if (item.kind === "+") {
      lines.push(`+ ${item.text ?? ""}`);
    } else if (item.kind === "pair") {
      if (item.left) {
        lines.push(`- ${oldText ?? ""}`);
      }
      if (item.right) {
        lines.push(`+ ${newText ?? ""}`);
      }
    } else {
      lines.push(`  ${item.text ?? ""}`);
    }
  }
  return lines.join("\n");
}
