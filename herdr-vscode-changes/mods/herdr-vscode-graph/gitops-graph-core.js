// Pure command helpers for optional Git graph tooling (no herdr imports).

/** @param {string} value */
export function shellWord(value) {
  return `'${String(value ?? "").replace(/'/g, `'"'"'`)}'`;
}

/** @param {string} hash */
export function rebaseTerminalArgs(hash) {
  return ["rebase", "-i", "--rebase-merges", `${String(hash ?? "")}^`];
}

/** @param {string} root @param {string} hash */
export function worktreePathFor(root, hash) {
  return `${String(root ?? "").replace(/\/$/, "")}-worktrees/${String(hash ?? "").slice(0, 8)}`;
}
