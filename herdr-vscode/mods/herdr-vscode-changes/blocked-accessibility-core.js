/** @param {unknown} enabled */
export function accessibilityMode(enabled) {
  return { enabled: enabled === true, verbosity: enabled === true ? "focused" : "normal" };
}

/** @param {{ name: string, role?: string, state?: Record<string, unknown> }} item */
export function accessibleViewText(item) {
  if (!item?.name) {
    return "";
  }
  const state = Object.entries(item.state ?? {}).filter(([, value]) => value !== false && value !== null).map(([key, value]) => `${key} ${value === true ? "on" : value}`).join(", ");
  return [item.role, item.name, state].filter(Boolean).join(": ");
}

/** @param {number} unfocused @param {number} [minimum] */
export function unfocusedOpacity(unfocused, minimum = 0.35) {
  return Math.max(minimum, Math.min(1, Number(unfocused) || 1));
}
