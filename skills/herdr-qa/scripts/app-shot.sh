#!/usr/bin/env bash
# app-shot.sh NAME: screenshot the native Herdr window to $QA_OUT/evidence/NAME.png with `herdr-app shot`.
# Scales the image to 1400 px wide, so X Y read off it are the X Y app-click.sh takes.
# Saves the path for app-click.sh label. Fails when the file is missing, tiny or black. Saves the image size for app-click.sh.
set -u
. "$(dirname "$0")/lib.sh"
[ $# -ge 1 ] || fail "usage: app-shot.sh NAME"
require_app
require_active_space
file="$(evidence_path "$1" png)" || { echo "$file"; exit 1; }
tmp="${file%.png}.$$.png"
timeout 15 herdr-app shot "$tmp" >/dev/null 2>"$QA_CACHE/shot.err" || fail "herdr-app shot failed: $(head -c 200 "$QA_CACHE/shot.err")"
[ -s "$tmp" ] || fail "no screenshot written at $tmp"
mv "$tmp" "$file" || fail "cannot save screenshot"
[ -s "$file" ] || fail "no screenshot written at $file"
size="$(stat -f %z "$file")"
[ "$size" -gt 5000 ] || fail "screenshot too small ($size bytes): $file"
sips --resampleWidth 1400 "$file" >/dev/null 2>&1 || fail "sips could not scale $file"
w="$(sips -g pixelWidth "$file" 2>/dev/null | awk '/pixelWidth/{print $2}')"
h="$(sips -g pixelHeight "$file" 2>/dev/null | awk '/pixelHeight/{print $2}')"
[ -n "$w" ] && [ -n "$h" ] || fail "cannot read image size of $file"
echo "$w $h" > "$QA_CACHE/last-shot-size"
echo "$file" > "$QA_CACHE/last-shot-file"
tool="$(input_tool)" || { echo "$tool"; exit 1; }
"$tool" frame > "$QA_CACHE/last-shot-frame" 2>/dev/null || rm -f "$QA_CACHE/last-shot-frame"
bright="$("$tool" bright "$file")" || fail "brightness check failed: $bright"
lit="${bright##*lit=}"
awk -v l="$lit" 'BEGIN{exit !(l < 0.01)}' && fail "screenshot black ($bright): $file"
ok "$file ${w}x${h} $bright"
