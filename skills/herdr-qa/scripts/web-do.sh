#!/usr/bin/env bash
# web-do.sh drives the web version in one visible playwright-cli browser session ($QA_WEB_SESSION).
#   open                      open the browser on $QA_WEB_URL (reuses the session when it is open)
#   view NAME                 go to $QA_WEB_URL/#view=NAME (explorer search scm history ci running scripts projects pending updates quick-open)
#   reload                    reload the page
#   viewport W H              resize the browser window to W x H pixels (for example 390 844 for a phone)
#   click SELECTOR            click (CSS selector, or text=Label)
#   dblclick SELECTOR | hover SELECTOR | rclick SELECTOR
#   fill SELECTOR TEXT        replace the text of an input
#   type TEXT                 type into the focused element
#   press KEY                 for example Enter, Escape, Meta+p, Control+Backquote, Meta+s
#   text SELECTOR NAME        save innerText of the first match to evidence NAME.txt, print its start
#   value SELECTOR NAME       save the .value of the first input or textarea to evidence NAME.txt, print it (innerText does not show typed text)
#   count SELECTOR [NAME]     print how many elements match and optionally save the count
#   hasclass SELECTOR CLASS   print yes or no: whether the first match has the CSS class
#   close                     close the browser session
set -u
. "$(dirname "$0")/lib.sh"
require_web
command -v playwright-cli >/dev/null || fail "playwright-cli not found"
command -v timeout >/dev/null || fail "timeout not found"
mkdir -p "$QA_OUT/.playwright-cli" || fail "cannot create browser output directory"
cd "$QA_OUT/.playwright-cli" || fail "cannot enter browser output directory"
pw() {
  local output status
  output="$(timeout 25 playwright-cli -s="$QA_WEB_SESSION" "$@" 2>&1)"
  status=$?
  printf '%s\n' "$output"
  if [ "$status" -eq 124 ]; then echo 'Error: browser command timed out after 25 s'; fi
  [ "$status" -eq 0 ] && ! printf '%s\n' "$output" | grep -qiE '^error|^### Error'
}
js_str() { node -e 'process.stdout.write(JSON.stringify(process.argv[1]))' "$1"; }
eval_js() {
  local out
  out="$(pw eval "$1")" || { echo "$out" | grep -m1 -i error; return 1; }
  printf '%s\n' "$out" | awk '/^### Result/{if (getline) {print; found=1}; exit} END{if (!found) exit 1}'
}
err() { printf '%s' "$1" | grep -v '^###' | grep -m1 -v '^\s*$' | cut -c1-200; }
cmd="${1:-}"; shift || true
case "$cmd" in
  open)
    current="$(eval_js '() => location.origin' 2>/dev/null)" || current=""
    if [ "$current" = "\"$QA_WEB_URL\"" ]; then
      pw goto "$QA_WEB_URL/" >/dev/null || fail "goto failed"
      ok "session $QA_WEB_SESSION reused on $QA_WEB_URL"
    fi
    pw open "$QA_WEB_URL/?token=$QA_WEB_AUTH" --headed >/dev/null || fail "open failed: check sandbox and playwright-cli"
    sleep 2
    ok "session $QA_WEB_SESSION open on $QA_WEB_URL"
    ;;
  view)
    [ $# -ge 1 ] || fail "usage: web-do.sh view NAME"
    out="$(pw goto "$QA_WEB_URL/#view=$1")" || fail "goto failed: $(err "$out")"
    sleep 1.5
    ok "view $1"
    ;;
  reload)
    out="$(pw reload)" || fail "reload failed: $(err "$out")"
    sleep 2
    ok "reloaded"
    ;;
  click|dblclick|hover)
    [ $# -ge 1 ] || fail "usage: web-do.sh $cmd SELECTOR"
    out="$(pw "$cmd" "$1")"
    if [ $? -ne 0 ] || printf '%s' "$out" | grep -qiE '^error|### Error'; then fail "$cmd $1: $(err "$out")"; fi
    sleep 0.7
    ok "$cmd $1"
    ;;
  rclick)
    [ $# -ge 1 ] || fail "usage: web-do.sh rclick SELECTOR"
    out="$(pw click "$1" right)"
    if [ $? -ne 0 ] || printf '%s' "$out" | grep -qiE '^error|### Error'; then fail "rclick $1: $(err "$out")"; fi
    sleep 0.7
    ok "rclick $1"
    ;;
  fill)
    [ $# -ge 2 ] || fail "usage: web-do.sh fill SELECTOR TEXT"
    out="$(pw fill "$1" "$2")"
    if [ $? -ne 0 ] || printf '%s' "$out" | grep -qiE '^error|### Error'; then fail "fill $1: $(err "$out")"; fi
    sleep 1
    ok "fill $1"
    ;;
  type)
    [ $# -ge 1 ] || fail "usage: web-do.sh type TEXT"
    out="$(pw type "$*")" || fail "type failed: $(err "$out")"
    sleep 0.7
    ok "typed ${#1} chars"
    ;;
  press)
    [ $# -ge 1 ] || fail "usage: web-do.sh press KEY"
    out="$(pw press "$1")" || fail "press $1 failed: $(err "$out")"
    sleep 0.7
    ok "press $1"
    ;;
  text)
    [ $# -ge 2 ] || fail "usage: web-do.sh text SELECTOR NAME"
    file="$(evidence_path "$2" txt)" || { echo "$file"; exit 1; }
    sel="$(js_str "$1")"
    val="$(eval_js "() => { const e = document.querySelector($sel); return JSON.stringify(e ? e.innerText : null); }")" || fail "eval failed"
    node -e 'const v=JSON.parse(JSON.parse(process.argv[1])); if(v===null) process.exit(2); require("fs").writeFileSync(process.argv[2],v+"\n")' "$val" "$file" 2>/dev/null
    case $? in 0) ;; 2) fail "no element matches $1" ;; *) fail "could not parse text of $1" ;; esac
    ok "$file: $(tr '\n' ' ' < "$file" | cut -c1-160)"
    ;;
  value)
    [ $# -ge 2 ] || fail "usage: web-do.sh value SELECTOR NAME"
    file="$(evidence_path "$2" txt)" || { echo "$file"; exit 1; }
    sel="$(js_str "$1")"
    val="$(eval_js "() => { const e = document.querySelector($sel); return JSON.stringify(e && typeof e.value === 'string' ? e.value : null); }")" || fail "eval failed"
    node -e 'const v=JSON.parse(JSON.parse(process.argv[1])); if(v===null) process.exit(2); require("fs").writeFileSync(process.argv[2],v)' "$val" "$file" 2>/dev/null
    case $? in 0) ;; 2) fail "no input or textarea matches $1" ;; *) fail "could not parse value of $1" ;; esac
    ok "$file: $(tr '\n' '|' < "$file" | cut -c1-200)"
    ;;
  count)
    [ $# -ge 1 ] || fail "usage: web-do.sh count SELECTOR"
    sel="$(js_str "$1")"
    val="$(eval_js "() => document.querySelectorAll($sel).length")" || fail "eval failed"
    [[ "$val" =~ ^[0-9]+$ ]] || fail "invalid count for $1"
    if [ $# -eq 2 ]; then
      file="$(evidence_path "$2" txt)" || { echo "$file"; exit 1; }
      printf '%s\n' "$val" > "$file" || fail "cannot write $file"
    fi
    ok "count $1 = $val"
    ;;
  hasclass)
    [ $# -ge 2 ] || fail "usage: web-do.sh hasclass SELECTOR CLASS"
    [[ "$2" =~ ^[A-Za-z_-][A-Za-z0-9_-]*$ ]] || fail "class must be one CSS class name: $2"
    sel="$(js_str "$1")"
    cls="$(js_str "$2")"
    val="$(eval_js "() => { const e = document.querySelector($sel); return e ? (e.classList.contains($cls) ? 1 : 0) : -1; }")" || fail "eval failed"
    case "$val" in
      1) ok "hasclass $1 $2 = yes" ;;
      0) ok "hasclass $1 $2 = no" ;;
      -1) fail "no element matches $1" ;;
      *) fail "invalid result for $1: $val" ;;
    esac
    ;;
  viewport)
    [ $# -eq 2 ] || fail "usage: web-do.sh viewport WIDTH HEIGHT"
    [[ "$1" =~ ^[0-9]+$ && "$2" =~ ^[0-9]+$ ]] || fail "width and height must be whole pixels: $1 $2"
    [ "$1" -ge 200 ] && [ "$1" -le 4000 ] && [ "$2" -ge 200 ] && [ "$2" -le 4000 ] || fail "viewport must be 200 to 4000 px: $1 x $2"
    out="$(pw resize "$1" "$2")" || fail "viewport $1 $2 failed: $(err "$out")"
    sleep 1
    ok "viewport $1 x $2"
    ;;
  close)
    out="$(pw close)" || fail "close failed: $(err "$out")"
    ok "session $QA_WEB_SESSION closed"
    ;;
  *) fail "usage: web-do.sh open|view|reload|viewport|click|dblclick|hover|rclick|fill|type|press|text|value|count|hasclass|close (see the header of this file)" ;;
esac
