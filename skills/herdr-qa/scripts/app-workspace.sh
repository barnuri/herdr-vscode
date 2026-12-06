#!/usr/bin/env bash
# Use the current screenshot, never fixed pixel coordinates.
# verify: shared.json key herdr-vscode.workspace must be null or this run's qa.code-workspace.
set -u
. "$(dirname "$0")/lib.sh"

# Prints OK or FAIL (with the stale path) for the workspace recorded in $QA_SHARED_JSON.
workspace_verify() {
  local shared="${QA_SHARED_JSON:-$HOME/.config/herdr-app/shared.json}" file want="$QA_FIXTURE/qa.code-workspace"
  [ -f "$shared" ] || fail "cannot read $shared"
  file="$(node -e '
    const ws = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"))["herdr-vscode.workspace"];
    process.stdout.write(ws && typeof ws === "object" ? String(ws.file ?? "") : "");
  ' "$shared")" || fail "cannot parse $shared"
  [ -n "$file" ] || ok "no workspace file open"
  [ "$file" != "$want" ] || ok "workspace is this run's: $file"
  fail "stale workspace open: $file (expected $want or none): Close Workspace first"
}

case "${1:-}" in
  verify)
    require_session app
    require_fixture_path
    workspace_verify
    ;;
  open|close) ;;
  *) fail "usage: app-workspace.sh open|close|verify" ;;
esac
require_app
require_active_space
"$QA_SCRIPTS/app-do.sh" layout.select --stack sidebar-views --child explorer >/dev/null || fail "could not show Explorer"
"$QA_SCRIPTS/app-shot.sh" workspace-action || exit 1
ok "workspace-action.png saved; complete '$1' with the Workspace actions section of runbooks/app.md"
