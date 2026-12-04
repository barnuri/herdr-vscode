#!/usr/bin/env bash
# web-up.sh: check the web service. Never installs, restarts or edits it.
# OK when GET / returns 200. PID and deployed commit are informational.
set -u
. "$(dirname "$0")/lib.sh"
QA_WEB_URL="http://127.0.0.1:3333"
code="$(curl -s -o /dev/null -m 5 -w '%{http_code}' "$QA_WEB_URL/")"
[ "$code" = "200" ] || fail "GET $QA_WEB_URL/ returned ${code:-nothing}; do not restart the service from QA"
job="$(launchctl list 2>/dev/null | awk '$3=="com.barnuri.herdr-vscode-web"{print $1}')"
deployed="$(git -C "$HOME/.local/share/herdr-vscode-web" rev-parse --short HEAD 2>/dev/null)"
ok "web service up $QA_WEB_URL http=200 pid=${job:-?} deployed=${deployed:-?}"
