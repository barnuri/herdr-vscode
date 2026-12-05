#!/usr/bin/env bash
# app-panel-size.sh grow [PX]   save the bottom panel's height, then resize it to PX (default 360)
# app-panel-size.sh restore     resize the bottom panel back to the saved height
# The user's panel can be as short as 103 px (setting panel.height, kept from the last drag): the Ports table then shows
# one row and Problems shows only its first group row. A case that reads either table runs `grow` first.
# The height is read from ~/.config/herdr-vscode/settings.json (panel.height, 260 when unset) and saved once per run.
set -u
. "$(dirname "$0")/lib.sh"
require_app
require_active_space
saved="$QA_CACHE/panel-height"
resize() { timeout 15 herdr-app do layout.resize --id bottom --px "$1" >/dev/null 2>&1 || fail "layout.resize bottom $1 failed"; }
case "${1:-}" in
  grow)
    px="${2:-360}"
    [[ "$px" =~ ^[0-9]+$ ]] && [ "$px" -ge 200 ] && [ "$px" -le 600 ] || fail "PX must be 200 to 600"
    if [ ! -s "$saved" ]; then
      node -e 'const s=JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8")); process.stdout.write(String(Number(s.panel?.height) || 260))' "$HOME/.config/herdr-vscode/settings.json" > "$saved" 2>/dev/null || fail "cannot read panel.height"
    fi
    resize "$px"
    sleep 2.5
    ok "bottom panel $px px (saved $(cat "$saved") px)"
    ;;
  restore)
    [ -s "$saved" ] || ok "bottom panel unchanged (nothing saved)"
    resize "$(cat "$saved")"
    sleep 1
    h="$(cat "$saved")"
    trash "$saved" 2>/dev/null || true
    ok "bottom panel back to $h px"
    ;;
  *) fail "usage: app-panel-size.sh grow [PX] | restore" ;;
esac
