#!/usr/bin/env bash
# fixture-reset.sh: move the QA fixture to the trash, restore the saved settings.json, and
# create a clean fixture. `fixture-reset.sh --remove` only removes and restores.
set -u
. "$(dirname "$0")/lib.sh"

if [ -e "$QA_FIXTURE" ]; then
  [ -f "$QA_FIXTURE/.herdr-qa-fixture" ] || fail "$QA_FIXTURE is not a QA fixture, not touching it"
  command -v trash >/dev/null || fail "trash command not found (never use rm)"
  trash "$QA_FIXTURE" || fail "could not trash $QA_FIXTURE"
fi
restored=""
settings="$HOME/.config/herdr-vscode/settings.json"
if [ -f "$QA_CACHE/settings.backup.json" ]; then
  if ! cmp -s "$QA_CACHE/settings.backup.json" "$settings"; then
    cp "$QA_CACHE/settings.backup.json" "$settings" || fail "could not restore $settings"
    restored=" settings restored"
  fi
  mv "$QA_CACHE/settings.backup.json" "$QA_CACHE/settings.backup.prev.json"
fi
if [ "${1:-}" = "--remove" ]; then
  ok "fixture removed$restored"
fi
line="$("$QA_SCRIPTS/fixture-create.sh")" || fail "${line#FAIL }"
ok "fixture reset $QA_FIXTURE$restored"
