export function completionEnabled(capability, setting, feature) {
  return setting("features", feature, true) !== false && capability(feature) !== null;
}

export function commandForCapability(capability, setting, feature, command) {
  if (!completionEnabled(capability, setting, feature)) {
    return null;
  }
  return command;
}

export function reviewDecorations(comments) {
  return (comments ?? []).map((comment) => ({
    line: Math.max(0, Number(comment.line ?? 1) - 1),
    id: String(comment.id ?? ""),
    body: String(comment.body ?? ""),
    author: String(comment.author?.login ?? comment.author ?? ""),
  })).toSorted((left, right) => left.line - right.line || left.id.localeCompare(right.id));
}

export function peekLocations(result) {
  return (result ?? []).map((row) => ({
    path: String(row.path ?? row.rel ?? ""),
    line: Math.max(1, Number(row.line ?? 1)),
    col: Math.max(1, Number(row.col ?? 1)),
    title: String(row.label ?? row.title ?? ""),
    preview: String(row.preview ?? row.detail ?? ""),
  }));
}

export function ghostTextState(current, suggestion) {
  const before = String(current ?? "");
  const next = String(suggestion ?? "");
  if (!next.startsWith(before)) {
    return { text: before, suffix: "", accepts: false };
  }
  return { text: next, suffix: next.slice(before.length), accepts: true };
}

export function insertGhostText(text, selection, suffix) {
  const value = String(text ?? "");
  const start = Math.max(0, Math.min(selection?.start ?? 0, value.length));
  return { text: value.slice(0, start) + String(suffix ?? "") + value.slice(selection?.end ?? start), selection: start + String(suffix ?? "").length };
}
