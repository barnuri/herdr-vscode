export const MERGE_SIDES = Object.freeze(["base", "current", "incoming", "result"]);

/** @param {string} text */
export function mergeDocument(text) {
  return { text: String(text ?? ""), version: 0, selections: /** @type {unknown[]} */ ([]) };
}

/** @param {ReturnType<typeof mergeDocument>} document @param {string} text */
export function editMergeDocument(document, text) {
  return { ...document, text: String(text ?? ""), version: document.version + 1 };
}

/** @param {ReturnType<typeof mergeDocument>} document @param {number} sideScroll */
export function syncMergeScroll(document, sideScroll) {
  return { ...document, scrollTop: Math.max(0, Number(sideScroll) || 0) };
}

/** @param {string[]} panes @returns {{ orientation: string, panes: string[] } | null} */
export function mergeLayout(panes) {
  const valid = Array.from(new Set(panes.filter((side) => MERGE_SIDES.includes(side))));
  return valid.length ? { orientation: "columns", panes: valid } : null;
}
