#!/usr/bin/env bash
# app-output-log.sh: make the app's Output view read a fixture log, never the user's log.
# The Output view reads ~/Library/Logs/herdr-vscode/herdr-vscode.log and has no path setting, so the run
# swaps that file for $QA_FIXTURE/output.log while its space is open and puts the user's lines back at close.
#   install DIR   save the log in DIR, then write the fixture log to the log path
#   restore DIR   user's saved lines + lines the app appended during the run -> the log path
#   check         the log path starts with the fixture log (prints OK or FAIL)
#   lines         print the log's line count (for before/after evidence)
#   summary       OK fixture=N appended=M: marker lines and lines the app appended after them (the app's own lines never block a case)
# QA_OUTPUT_LOG overrides the log path (selftest only).
set -u
. "$(dirname "$0")/lib.sh"
require_fixture_path
[ -f "$QA_FIXTURE/.herdr-qa-fixture" ] || fail "run fixture-create.sh first"
log="${QA_OUTPUT_LOG:-$HOME/Library/Logs/herdr-vscode/herdr-vscode.log}"
fixture_log="$QA_FIXTURE/output.log"

starts_with() { # starts_with FILE PREFIX_FILE
  local n; n="$(wc -c < "$2" | tr -d ' ')"
  [ "$(wc -c < "$1" | tr -d ' ')" -ge "$n" ] && head -c "$n" "$1" | cmp -s - "$2"
}

case "${1:-}" in
  install)
    dir="${2:-}"
    [ -d "$dir" ] || fail "usage: app-output-log.sh install DIR (DIR must exist)"
    [ -s "$fixture_log" ] || fail "$fixture_log is missing: run fixture-reset.sh"
    [ ! -e "$dir/output-log.installed" ] || ok "fixture log already installed"
    mkdir -p "$(dirname "$log")" || fail "cannot create $(dirname "$log")"
    if [ -e "$log" ]; then
      cp "$log" "$dir/output.log" || fail "cannot back up $log"
    else
      : > "$dir/output.log.absent"
    fi
    cp "$fixture_log" "$dir/output-fixture.log" || fail "cannot save the fixture log copy"
    cp "$fixture_log" "$log" || fail "cannot write the fixture log (backup: $dir)"
    : > "$dir/output-log.installed"
    ok "fixture log installed ($(wc -l < "$fixture_log" | tr -d ' ') lines)"
    ;;
  restore)
    dir="${2:-}"
    [ -d "$dir" ] || fail "usage: app-output-log.sh restore DIR"
    [ -e "$dir/output-log.installed" ] || ok "no fixture log installed"
    [ ! -e "$dir/output-log.restored" ] || ok "log already restored"
    appended="$dir/output-appended.log"
    if [ -e "$log" ]; then
      starts_with "$log" "$dir/output-fixture.log" || fail "$log no longer starts with the fixture log; the saved lines stay in $dir/output.log"
      tail -c +"$(( $(wc -c < "$dir/output-fixture.log" | tr -d ' ') + 1 ))" "$log" > "$appended" || fail "cannot read $log"
    else
      : > "$appended"
    fi
    tmp="$log.qa-restore.$$"
    if [ -e "$dir/output.log" ]; then
      cat "$dir/output.log" "$appended" > "$tmp" || fail "cannot build the restored log"
    else
      cat "$appended" > "$tmp" || fail "cannot build the restored log"
    fi
    mv "$tmp" "$log" || fail "cannot restore $log (backup: $dir)"
    : > "$dir/output-log.restored"
    ok "log restored ($(wc -l < "$appended" | tr -d ' ') lines the app appended kept)"
    ;;
  check)
    [ -e "$log" ] || fail "no Output log: the fixture log is not installed (run app-space.sh open)"
    starts_with "$log" "$fixture_log" || fail "the Output log is not the fixture log: record the case blocked, never read it"
    ok "Output log is the fixture log"
    ;;
  lines)
    [ -e "$log" ] || fail "no Output log"
    wc -l < "$log" | tr -d ' '
    ;;
  summary)
    [ -e "$log" ] || fail "no Output log"
    starts_with "$log" "$fixture_log" || fail "the Output log is not the fixture log: run app-space.sh open"
    ok "fixture=$(wc -l < "$fixture_log" | tr -d ' ') appended=$(( $(wc -l < "$log" | tr -d ' ') - $(wc -l < "$fixture_log" | tr -d ' ') ))"
    ;;
  *) fail "usage: app-output-log.sh install DIR|restore DIR|check|lines|summary" ;;
esac
