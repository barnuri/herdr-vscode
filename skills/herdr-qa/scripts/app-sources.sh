#!/usr/bin/env bash
# app-sources.sh install TAG   point the Projects and Pending Repos views at the fixture only.
#   Projects:       ~/.config/herdr/plugins/config/barnuri.project-manager/projects.json holds one project,
#                   $QA_FIXTURE/one, no globs. The projects cache holds the same one project.
#   Pending Repos:  ~/.config/herdr-vscode/settings.json gets pending.root = $QA_FIXTURE/pending-root and
#                   pending.auditScript = $QA_FIXTURE/audit.py. Every other key stays as it is.
# Run `app-guard.sh save TAG` first: this script refuses without it. The case cleanup runs
# `app-guard.sh restore TAG`, which puts every file back byte for byte (SHA-256 checked).
# QA_GUARD_HOME replaces $HOME for the file paths (selftest only).
set -u
. "$(dirname "$0")/lib.sh"
require_fixture_path
[ -f "$QA_FIXTURE/.herdr-qa-fixture" ] || fail "run fixture-create.sh first"
home="${QA_GUARD_HOME:-$HOME}"
tag="${2:-}"
[ "${1:-}" = install ] && [[ "$tag" =~ ^[A-Za-z0-9_-]+$ ]] || fail "usage: app-sources.sh install TAG"
line="$("$QA_SCRIPTS/app-guard.sh" check "$tag")" || fail "save the guard first: app-guard.sh save $tag ($line)"
[ -d "$QA_FIXTURE/pending-root/qa-pending/.git" ] && [ -f "$QA_FIXTURE/audit.py" ] || fail "fixture has no pending repo: run fixture-reset.sh"

QA_HOME="$home" node -e '
const fs = require("node:fs");
const path = require("node:path");
const [fixture] = process.argv.slice(1);
const home = process.env.QA_HOME;
const write = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + ".qa-tmp", text);
  fs.renameSync(file + ".qa-tmp", file);
};
const project = [{ name: "qa-fixture-one", path: path.join(fixture, "one") }];
write(path.join(home, ".config/herdr/plugins/config/barnuri.project-manager/projects.json"), JSON.stringify({ globs: [], excludes: [], projects: project, autoOpen: false }, null, 2) + "\n");
write(path.join(home, ".config/herdr/plugins/state/barnuri.project-manager/projects-cache.json"), JSON.stringify(project) + "\n");
const settingsFile = path.join(home, ".config/herdr-vscode/settings.json");
let settings = {};
if (fs.existsSync(settingsFile)) {
  try { settings = JSON.parse(fs.readFileSync(settingsFile, "utf8")); } catch (error) { console.log("FAIL settings.json is not plain JSON: " + error.message); process.exit(1); }
}
settings.pending = { ...(settings.pending ?? {}), root: path.join(fixture, "pending-root"), auditScript: path.join(fixture, "audit.py") };
write(settingsFile, JSON.stringify(settings, null, 2) + "\n");
' "$QA_FIXTURE" || fail "could not write the fixture sources"
ok "fixture sources installed (guard $tag): project qa-fixture-one, pending root $QA_FIXTURE/pending-root"
