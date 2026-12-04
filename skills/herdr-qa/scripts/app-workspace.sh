#!/usr/bin/env bash
# Use the current screenshot, never fixed pixel coordinates.
set -u
. "$(dirname "$0")/lib.sh"
require_app
require_active_space
case "${1:-}" in open|close) ;; *) fail "usage: app-workspace.sh open|close" ;; esac
"$QA_SCRIPTS/app-do.sh" layout.select --stack sidebar-views --child explorer >/dev/null || fail "could not show Explorer"
"$QA_SCRIPTS/app-shot.sh" workspace-action || exit 1
ok "workspace-action.png saved; complete '$1' with the Workspace actions section of runbooks/app.md"
