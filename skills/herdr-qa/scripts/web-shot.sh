#!/usr/bin/env bash
# web-shot.sh NAME: screenshot the web page to $QA_OUT/evidence/NAME.png. Fails when the file is missing or tiny.
set -u
. "$(dirname "$0")/lib.sh"
require_web
[ $# -ge 1 ] || fail "usage: web-shot.sh NAME"
file="$(evidence_path "$1" png)" || { echo "$file"; exit 1; }
mkdir -p "$QA_OUT/.playwright-cli" || fail "cannot create browser output directory"
cd "$QA_OUT/.playwright-cli" || fail "cannot enter browser output directory"
tmp="${file%.png}.$$.png"
out="$(timeout 25 playwright-cli -s="$QA_WEB_SESSION" screenshot --filename="$tmp" 2>&1)" || fail "screenshot failed: $(printf '%s' "$out" | head -c 200)"
[ -s "$tmp" ] || fail "no screenshot written at $tmp"
mv "$tmp" "$file" || fail "cannot save screenshot"
[ -s "$file" ] || fail "no screenshot written at $file"
size="$(stat -f %z "$file")"
[ "$size" -gt 3000 ] || fail "screenshot too small ($size bytes): $file"
ok "$file $size bytes"
