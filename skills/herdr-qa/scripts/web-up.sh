#!/usr/bin/env bash
# web-up.sh: check the web service. Never installs, restarts or edits it.
# OK when the launchd job runs and GET / returns 200.
set -u
. "$(dirname "$0")/lib.sh"
code="$(curl -s -o /dev/null -m 5 -w '%{http_code}' "$QA_WEB_URL/")"
[ "$code" = "200" ] || fail "web service down: GET $QA_WEB_URL/ returned ${code:-nothing} (see runbooks/web.md, table row 'service down')"
job="$(launchctl list 2>/dev/null | awk '$3=="com.barnuri.herdr-vscode-web"{print $1}')"
deployed="$(git -C "$HOME/.local/share/herdr-vscode-web" rev-parse --short HEAD 2>/dev/null)"
ok "web service up $QA_WEB_URL http=200 pid=${job:-?} deployed=${deployed:-?}"
