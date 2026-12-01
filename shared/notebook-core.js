/** @typedef {{ id: string, kind: "code" | "markdown" | "raw", source: string, outputs: any[], metadata: Record<string, unknown>, executionCount: number | null }} NotebookCell */
/** @typedef {{ format: number, minor: number, metadata: Record<string, unknown>, kernelspec?: Record<string, unknown>, languageInfo?: Record<string, unknown>, cells: NotebookCell[] }} Notebook */

/** @param {string} text @returns {Notebook} */
export function parseNotebook(text) {
  const data = JSON.parse(text);
  if (!Array.isArray(data.cells)) {
    throw new TypeError("Notebook cells must be an array");
  }
  return {
    format: Number(data.nbformat ?? 4),
    minor: Number(data.nbformat_minor ?? 5),
    metadata: data.metadata && typeof data.metadata === "object" ? data.metadata : {},
    kernelspec: data.metadata?.kernelspec,
    languageInfo: data.metadata?.language_info,
    cells: data.cells.map((cell, index) => normalizeCell(cell, index)),
  };
}

/** @param {any} cell @param {number} index @returns {NotebookCell} */
function normalizeCell(cell, index) {
  const kind = cell?.cell_type === "markdown" ? "markdown" : cell?.cell_type === "raw" ? "raw" : "code";
  const source = Array.isArray(cell?.source) ? cell.source.join("") : String(cell?.source ?? "");
  return {
    id: String(cell?.id ?? `cell-${index + 1}`),
    kind,
    source,
    outputs: Array.isArray(cell?.outputs) ? cell.outputs : [],
    metadata: cell?.metadata && typeof cell.metadata === "object" ? cell.metadata : {},
    executionCount: typeof cell?.execution_count === "number" ? cell.execution_count : null,
  };
}

/** @param {Notebook} notebook */
export function notebookOutline(notebook) {
  const headings = [];
  for (const cell of notebook.cells) {
    if (cell.kind !== "markdown") {
      continue;
    }
    for (const [line, text] of cell.source.split("\n").entries()) {
      const match = /^(#{1,6})\s+(.+)/.exec(text);
      if (match) {
        headings.push({ cellId: cell.id, line, level: match[1].length, label: match[2].trim() });
      }
    }
  }
  return headings;
}

/** @param {Notebook} before @param {Notebook} after */
export function notebookDiff(before, after) {
  const previous = new Map(before.cells.map((cell) => [cell.id, cell]));
  return after.cells.map((cell) => ({
    id: cell.id,
    kind: !previous.has(cell.id) ? "added" : previous.get(cell.id)?.source === cell.source ? "unchanged" : "modified",
    cell,
  })).concat(before.cells.filter((cell) => !after.cells.some((next) => next.id === cell.id)).map((cell) => ({ id: cell.id, kind: "removed", cell })));
}

/** @param {any} output */
export function mapNotebookOutput(output) {
  if (output?.output_type === "error") {
    return { type: "error", text: [output.ename, output.evalue, ...(output.traceback ?? [])].filter(Boolean).join("\n") };
  }
  if (output?.output_type === "stream") {
    return { type: "text", text: Array.isArray(output.text) ? output.text.join("") : String(output.text ?? "") };
  }
  const html = output?.data?.["text/html"];
  if (html) {
    return { type: "html", html: Array.isArray(html) ? html.join("") : String(html) };
  }
  const text = output?.data?.["text/plain"];
  return { type: "text", text: Array.isArray(text) ? text.join("") : String(text ?? "") };
}

/** @param {Notebook} notebook */
export const kernelVariablesRequest = (notebook) => ({
  language: notebook.languageInfo?.name ?? notebook.kernelspec?.language ?? "python",
  commands: ["who", "whos", "dir()"],
});
