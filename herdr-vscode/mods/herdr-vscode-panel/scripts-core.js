export function allScripts(project) {
  return project?.groups?.flatMap((group) =>
    (group.scripts ?? []).map((script) => ({ g: group, s: script, key: keyOf(group, script) }))) ?? [];
}

export function keyOf(group, script) {
  return `${group.rel ?? ""}::${script.name}`;
}

// The package manager to run scripts with: the remembered pick when the project still has it
// installed, else the one detected from packageManager / the lockfile. Pure: pass the stored pick.
export function pmOf(project, pick) {
  return pick && project.installed?.includes(pick) ? pick : project.detected;
}

// The default script to run: dev, start or serve in the root group, else the first script.
export function chosenOf(project) {
  const entries = allScripts(project);
  const preferred = ["dev", "start", "serve"]
    .map((name) => entries.find((entry) => !entry.g.rel && entry.s.name === name))
    .find(Boolean);
  return preferred ?? entries[0] ?? null;
}
