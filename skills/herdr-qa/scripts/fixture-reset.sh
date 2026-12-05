#!/usr/bin/env bash
# fixture-reset.sh: move only this run's fixture to Trash. No settings are read or written.
set -u
. "$(dirname "$0")/lib.sh"
require_fixture_path
case "${1:-}" in ''|--remove) ;; *) fail "usage: fixture-reset.sh [--remove]" ;; esac
[ ! -e "$QA_OUT/web.json" ] || fail "stop the web sandbox before resetting the fixture"
[ ! -e "$QA_OUT/native/space-id" ] || fail "close the native fixture space before resetting the fixture"
if [ -e "$QA_FIXTURE" ]; then
  [ -f "$QA_FIXTURE/.herdr-qa-fixture" ] || fail "$QA_FIXTURE is not a QA fixture, not touching it"
  line="$("$QA_SCRIPTS/fixture-port.sh" stop)" || fail "${line#FAIL }"
  command -v trash >/dev/null || fail "trash command not found (never use rm)"
  trash "$QA_FIXTURE" || fail "could not trash $QA_FIXTURE"
fi
if [ "${1:-}" = "--remove" ]; then
  ok "fixture removed $QA_FIXTURE"
fi
line="$("$QA_SCRIPTS/fixture-create.sh")" || fail "${line#FAIL }"
ok "fixture reset $QA_FIXTURE"
