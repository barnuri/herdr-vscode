export function allScripts(project) {
  return project?.groups?.flatMap((group) => group.scripts.map((script) => ({ g: group, s: script, key: keyOf(group, script) }))) ?? [];
}

export function keyOf(group, script) {
  return `${group.rel ?? ""}::${script.name}`;
}

export function pmOf(project) {
  return project.detected;
}

export function chosenOf(project) {
  const entries = allScripts(project);
  const preferred = ["dev", "start", "serve"]
    .map((name) => entries.find((entry) => !entry.g.rel && entry.s.name === name))
    .find(Boolean);
  return preferred ?? entries[0] ?? null;
}
