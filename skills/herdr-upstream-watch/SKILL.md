---
name: herdr-upstream-watch
description: Review new herdr-app and herdr-core (hc) releases against herdr-vscode, find features the mods should use, and record the review in git. Use after a Herdr update, when asked what changed in Herdr, whether the mods use the best features, or to update docs/upstream-watch.md. Triggers: "herdr upstream watch", "check new herdr release", "what's new in herdr app", "are we using the new herdr features".
---

# Herdr upstream watch

Keeps herdr-vscode in step with the Herdr app and core. State lives in `docs/upstream.json` (last
reviewed versions) and `docs/upstream-watch.md` (feature status table). `git log -- docs/` is the
review history. Not related to `herdr-vx-upstream`, which tracks the sardar099/herdr-vx fork.

## Step 1: List what is new

Run `node tools/upstream-check.mjs`. Exit 0 and "up to date": stop and say so. Exit 1: it prints the
herdr-app changelog sections newer than the last review. If `hc` changed, also read
`hc --help` and `~/sandbox/private/herdr/CHANGELOG.md`.

## Step 2: Pick the mod-facing features

From the new sections keep only what a mod can use: new `herdr.d.ts` or `gpui-kit.d.ts` APIs, new
`mod.json` keys, new `hc` commands, and fixes that remove a workaround of ours. Confirm each in
`~/.config/herdr-app/herdr.d.ts`, `gpui-kit.d.ts` or `AGENTS.md`. Skip app-only changes.

## Step 3: Check our usage

For each feature, `rg` the key in `shared/` and `mods/*/` (never the generated copies, they repeat
`shared/`). Mark it in the table: Adopted (file named), Planned (what it would improve), Skipped
(reason), or Check (not yet verified).

## Step 4: Record and commit

1. Edit the table in `docs/upstream-watch.md` and its "reviewed against" line.
2. Run `node tools/upstream-check.mjs --accept`.
3. Commit `docs/` with a pathspec: `git commit -m "Upstream watch: herdr-app <v>" -- docs`.

Implementing a Planned feature is separate work: follow the build and verify steps in `CLAUDE.md`.

## Output

Report: versions reviewed, features found (max 5 by value), what is Planned, and the commit.
