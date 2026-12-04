#!/usr/bin/env bash
# app-click.sh [click|double|right|move] X Y      X Y are pixels in the last app-shot.sh image
# app-click.sh drag X1 Y1 X2 Y2
# app-click.sh scroll X Y LINES                   LINES > 0 scrolls down
# Brings Herdr to the front first. Read X Y off the newest screenshot.
set -u
. "$(dirname "$0")/lib.sh"
action="click"
case "${1:-}" in click|double|right|move|drag|scroll) action="$1"; shift ;; esac
[ $# -ge 2 ] || fail "usage: app-click.sh [click|double|right|move] X Y | drag X1 Y1 X2 Y2 | scroll X Y LINES"
require_app
require_active_space
[ -s "$QA_CACHE/last-shot-size" ] || fail "no screenshot size yet: run app-shot.sh first"
read -r sw sh < "$QA_CACHE/last-shot-size"
tool="$(input_tool)" || { echo "$tool"; exit 1; }
herdr_front
require_active_space
timeout 8 "$tool" "$action" "$@" "$sw" "$sh" || fail "$action did not complete"
