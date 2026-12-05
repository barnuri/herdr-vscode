#!/usr/bin/env bash
# app-click.sh [click|double|right|move] X Y      X Y are pixels in the last app-shot.sh image
# app-click.sh [click|double|right|move] label TEXT [NTH|last] [DX DY]
#                                                 click DX DY pixels from the NTH (or lowest) match; the NTH (default 1, top to bottom) text line containing TEXT
#                                                 in the last app-shot.sh image (OCR). Prefer it to literal X Y.
# app-click.sh drag X1 Y1 X2 Y2
# app-click.sh drag label FROM_TEXT TO_TEXT       drag from a text line to another text line of the last image (first match each)
# app-click.sh drag label FROM_TEXT X Y           drag from a text line to X Y
# app-click.sh drag label FROM_TEXT +DX +DY       drag from a text line by DX DY pixels
# app-click.sh scroll X Y LINES                   LINES > 0 scrolls down
# Brings Herdr to the front first. Read X Y off the newest screenshot.
set -u
. "$(dirname "$0")/lib.sh"
action="click"
case "${1:-}" in click|double|right|move|drag|scroll) action="$1"; shift ;; esac
[ $# -ge 2 ] || fail "usage: app-click.sh [click|double|right|move] X Y | label TEXT [NTH] | drag X1 Y1 X2 Y2 | drag label FROM TO | scroll X Y LINES"
require_app
require_active_space
[ -s "$QA_CACHE/last-shot-size" ] || fail "no screenshot size yet: run app-shot.sh first"
read -r sw sh < "$QA_CACHE/last-shot-size"
tool="$(input_tool)" || { echo "$tool"; exit 1; }
if [ "$1" = "label" ]; then
  [ $# -ge 2 ] || fail "label needs TEXT"
  [ -s "$QA_CACHE/last-shot-file" ] || fail "no screenshot yet: run app-shot.sh first"
  shot="$(cat "$QA_CACHE/last-shot-file")"
  if [ "$action" = "drag" ]; then
    [ $# -ge 3 ] || fail "drag label needs FROM_TEXT and a target"
    from="$("$tool" find "$shot" "$2" 1)" || fail "$from"
    fx="${from% *}"; fy="${from#* }"
    if [ $# -ge 4 ] && [[ "$3" =~ ^[0-9]+$ ]] && [[ "$4" =~ ^[0-9]+$ ]]; then set -- "$fx" "$fy" "$3" "$4"
    elif [ $# -ge 4 ] && [[ "$3" =~ ^[+-][0-9]+$ ]] && [[ "$4" =~ ^[+-][0-9]+$ ]]; then set -- "$fx" "$fy" "$((fx + $3))" "$((fy + $4))"
    else
      to="$("$tool" find "$shot" "$3" 1)" || fail "$to"
      set -- "$fx" "$fy" "${to% *}" "${to#* }"
    fi
  else
    pos="$("$tool" find "$shot" "$2" "${3:-1}")" || fail "$pos"
    px="${pos% *}"; py="${pos#* }"
    if [ $# -ge 5 ]; then px=$((px + $4)); py=$((py + $5)); fi
    set -- "$px" "$py"
  fi
fi
case "$action" in
  drag) shot_point_check "$sw" "$sh" "$1" "$2" "$3" "$4" ;;
  scroll) shot_point_check "$sw" "$sh" "$1" "$2" ;;
  *) shot_point_check "$sw" "$sh" "$1" "$2" ;;
esac
herdr_front
require_active_space
timeout 8 "$tool" "$action" "$@" "$sw" "$sh" || fail "$action did not complete"
