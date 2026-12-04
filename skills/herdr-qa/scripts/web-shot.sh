#!/usr/bin/env bash
# web-shot.sh NAME: screenshot the web page to $QA_OUT/evidence/NAME.png. Fails when the file is missing or tiny.
set -u
. "$(dirname "$0")/lib.sh"
[ $# -ge 1 ] || fail "usage: web-shot.sh NAME"
file="$(evidence_path "$1" png)" || { echo "$file"; exit 1; }
out="$(timeout 45 playwright-cli -s="$QA_WEB_SESSION" screenshot --filename="$file" 2>&1)" || fail "screenshot failed: $(printf '%s' "$out" | head -c 200)"
[ -s "$file" ] || fail "no screenshot written at $file"
size="$(stat -f %z "$file")"
[ "$size" -gt 3000 ] || fail "screenshot too small ($size bytes): $file"
ok "$file $size bytes"
