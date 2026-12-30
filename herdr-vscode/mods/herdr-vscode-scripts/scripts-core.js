export function allScripts(project) {
  return project?.groups?.flatMap((group) => (group?.scripts ?? []).map((script) => ({ g: group, s: script, key: keyOf(group, script) }))) ?? [];
}

export function keyOf(group, script) {
  return `${group.rel ?? ""}::${script.name}`;
}

// The remembered pick when the project still has it installed, else the detected package manager.
export function pmOf(project, pick) {
  return pick && project.installed?.includes(pick) ? pick : project.detected;
}
