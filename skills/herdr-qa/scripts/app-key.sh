#!/usr/bin/env bash
# app-key.sh KEY        one key or chord, for example: f1  cmd-p  cmd-shift-f  ctrl-`  escape  enter  down
# app-key.sh type TEXT  type TEXT as keystrokes
# Brings Herdr to the front first, then sends the key with macOS System Events.
set -u
. "$(dirname "$0")/lib.sh"
[ $# -ge 1 ] || fail "usage: app-key.sh KEY | app-key.sh type TEXT"
require_app
require_active_space
herdr_front
require_active_space
if [ "$1" = "type" ]; then
  shift
  text="$*"
  esc="${text//\\/\\\\}"; esc="${esc//\"/\\\"}"
  timeout 8 osascript -e "tell application \"System Events\" to keystroke \"$esc\"" >/dev/null 2>&1 || fail "keystroke failed (Accessibility permission?)"
  sleep 0.3
  ok "typed ${#text} chars"
fi
chord="$1"
mods=()
key="$chord"
while :; do
  case "$key" in
    cmd-*) mods+=("command down"); key="${key#cmd-}" ;;
    shift-*) mods+=("shift down"); key="${key#shift-}" ;;
    alt-*|opt-*) mods+=("option down"); key="${key#*-}" ;;
    ctrl-*) mods+=("control down"); key="${key#ctrl-}" ;;
    *) break ;;
  esac
done
code=""
case "$key" in
  f1) code=122 ;; f2) code=120 ;; f3) code=99 ;; f4) code=118 ;; f5) code=96 ;; f6) code=97 ;;
  f7) code=98 ;; f8) code=100 ;; f9) code=101 ;; f10) code=109 ;; f11) code=103 ;; f12) code=111 ;;
  escape|esc) code=53 ;; enter|return) code=36 ;; tab) code=48 ;; space) code=49 ;;
  backspace|delete) code=51 ;; up) code=126 ;; down) code=125 ;; left) code=123 ;; right) code=124 ;;
  home) code=115 ;; end) code=119 ;; pageup) code=116 ;; pagedown) code=121 ;;
esac
using=""
if [ ${#mods[@]} -gt 0 ]; then
  using=" using {$(IFS=,; echo "${mods[*]}" | sed 's/,/, /g')}"
fi
if [ -n "$code" ]; then
  script="tell application \"System Events\" to key code $code$using"
else
  [ ${#key} -eq 1 ] || fail "unknown key '$key' in '$chord'"
  k="$key"; [ "$k" = "\"" ] && k="\\\""; [ "$k" = "\\" ] && k="\\\\"
  script="tell application \"System Events\" to keystroke \"$k\"$using"
fi
# Two escapes within readline's 500 ms key timeout read as ESC ESC (a completion list in a shell): wait 0.8 s first.
[ "$code" = 53 ] && [ -z "$using" ] && sleep 0.8
timeout 8 osascript -e "$script" >/dev/null 2>&1 || fail "key $chord failed (Accessibility permission?)"
sleep 0.4
ok "key $chord"
