export function allScripts(project) {
  return project?.groups?.flatMap((group) => (group?.scripts ?? []).map((script) => ({ g: group, s: script, key: keyOf(group, script) }))) ?? [];
}

export function keyOf(group, script) {
  return `${group.rel ?? ""}::${script.name}`;
}

export function pmOf(project) {
  return project.detected;
}
