#!/usr/bin/env bash
# app-do.sh COMMAND [--arg value ...]: run one herdr-app command (`herdr-app commands` lists them).
# Prints "OK COMMAND" or "FAIL COMMAND: error". Refuses commands that restart or quit the app.
set -u
. "$(dirname "$0")/lib.sh"
[ $# -ge 1 ] || fail "usage: app-do.sh COMMAND [--arg value ...]"
require_app
require_active_space
case "$1" in
  app.quit|app.restart|app.relaunch|*restart*|*quit*) fail "$1 is not allowed: never restart or quit herdr-app" ;;
esac
out="$(timeout 15 herdr-app do "$@" 2>&1)"
rc=$?
one="$(printf '%s' "$out" | tr '\n' ' ' | sed 's/  */ /g' | cut -c1-300)"
if [ $rc -ne 0 ] || printf '%s' "$out" | grep -q '"ok": *false\|"error"'; then
  fail "$1: $one"
fi
ok "$1 $one"
