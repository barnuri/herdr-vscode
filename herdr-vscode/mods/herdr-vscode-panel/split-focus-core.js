// The terminal the header Kill acts on. With a split, the focused one of the two shown terminals;
// otherwise the main one. `focused` is the focused terminal's address (focused().terminal) or null.
/** @param {{ shown?: string | null, split?: string | null } | null | undefined} state @param {string | null | undefined} focused @returns {string | null} */
export function killTarget(state, focused) {
  const shown = state?.shown ?? null;
  const split = state?.split ?? null;
  if (focused && (focused === shown || focused === split)) {
    return focused;
  }
  return shown;
}
