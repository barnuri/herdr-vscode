# Parity worktree leftovers (2026-12-02)

The `herdr-vscode-wt/*` worktrees from the parity, parity2, parity3, parity4 and web1 waves were
removed. Their branches still exist and 65 of 67 are merged into master.

Uncommitted edits were saved as patches in `~/.harness-worktrees/herdr-vscode-patches/`
(`<name>.patch` for tracked files, `<name>.untracked.tgz` for new files, `<name>.head` for the base commit).

Patches that still conflict with master and may hold work not in master:
`b1`, `b3`, `c3`, `c7`, `g1`, `g3`, `g4`, `h3`, `p1-fileops`, `types`, `w3`.

`b3` also has one commit that is not in master: `46f312d` (Fix web workspace views and layout), on branch `parity3/b3`.

Patches for `b2`, `h1`, `h2`, `h4`, `w0port` (no tracked changes) and `c2`, `c4`, `c5`, `vb`
(already in master) were deleted.

To restore one: check out its branch in a fresh worktree, then `git apply <name>.patch` and
`tar -xzf <name>.untracked.tgz`.
