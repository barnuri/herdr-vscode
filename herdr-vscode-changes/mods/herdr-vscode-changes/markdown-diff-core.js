const MARKDOWN = /\.(md|markdown|mdx)$/i;
const HUNK = /^@/;

/** @param {string} path */
export function markdownDiffFor(path) {
  return MARKDOWN.test(String(path ?? ""));
}

/** @param {any[]} rows */
export function markdownDiffVersions(rows) {
  const oldLines = [];
  const newLines = [];
  for (const row of rows ?? []) {
    if (!row || HUNK.test(String(row.kind ?? ""))) {
      continue;
    }
    if (row.kind === "pair") {
      if (row.left?.text !== undefined) {
        oldLines.push(row.left.text);
      }
      if (row.right?.text !== undefined) {
        newLines.push(row.right.text);
      }
      continue;
    }
    if (row.kind === "+") {
      newLines.push(row.text ?? "");
    } else if (row.kind === "-") {
      oldLines.push(row.text ?? "");
    } else {
      oldLines.push(row.text ?? "");
      newLines.push(row.text ?? "");
    }
  }
  return { old: oldLines.join("\n"), next: newLines.join("\n") };
}
