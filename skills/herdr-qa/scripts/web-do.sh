#!/usr/bin/env bash
# web-do.sh drives the web version in one visible playwright-cli browser session ($QA_WEB_SESSION).
#   open                      open the browser on $QA_WEB_URL (reuses the session when it is open)
#   view NAME                 go to $QA_WEB_URL/#view=NAME (explorer search scm history ci running scripts projects pending updates quick-open)
#   reload                    reload the page
#   click SELECTOR            click (CSS selector, or text=Label)
#   dblclick SELECTOR | hover SELECTOR | rclick SELECTOR
#   fill SELECTOR TEXT        replace the text of an input
#   type TEXT                 type into the focused element
#   press KEY                 for example Enter, Escape, Meta+p, Control+Backquote, Meta+s
#   text SELECTOR NAME        save innerText of the first match to evidence NAME.txt, print its start
#   count SELECTOR            print how many elements match
#   close                     close the browser session
set -u
. "$(dirname "$0")/lib.sh"
pw() { timeout 45 playwright-cli -s="$QA_WEB_SESSION" "$@" 2>&1; }
js_str() { node -e 'process.stdout.write(JSON.stringify(process.argv[1]))' "$1"; }
eval_js() {
  local out
  out="$(pw eval "$1")" || { echo "$out" | grep -m1 -i error; return 1; }
  printf '%s\n' "$out" | awk '/^### Result/{getline; print; exit}'
}
err() { printf '%s' "$1" | grep -v '^###' | grep -m1 -v '^\s*$' | cut -c1-200; }
cmd="${1:-}"; shift || true
case "$cmd" in
  open)
    mkdir -p .playwright-cli 2>/dev/null
    if pw eval '() => location.href' | grep -q '^"http'; then
      pw goto "$QA_WEB_URL/" >/dev/null || fail "goto failed"
      ok "session $QA_WEB_SESSION reused on $QA_WEB_URL"
    fi
    out="$(pw open "$QA_WEB_URL/" --headed --persistent)" || fail "open failed: $(err "$out")"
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
    val="$(eval_js "() => { const e = document.querySelector($sel); return e ? e.innerText : '<<no element>>'; }")" || fail "eval failed"
    node -e 'const v=JSON.parse(process.argv[1]||"\"\"");require("fs").writeFileSync(process.argv[2],v+"\n")' "$val" "$file" 2>/dev/null || fail "could not parse text of $1"
    [ "$(head -c 14 "$file")" = "<<no element>>" ] && fail "no element matches $1 (saved $file)"
    ok "$file: $(tr '\n' ' ' < "$file" | cut -c1-160)"
    ;;
  count)
    [ $# -ge 1 ] || fail "usage: web-do.sh count SELECTOR"
    sel="$(js_str "$1")"
    val="$(eval_js "() => document.querySelectorAll($sel).length")" || fail "eval failed"
    ok "count $1 = $val"
    ;;
  close)
    pw close >/dev/null
    ok "session $QA_WEB_SESSION closed"
    ;;
  *) fail "usage: web-do.sh open|view|reload|click|dblclick|hover|rclick|fill|type|press|text|count|close (see the header of this file)" ;;
esac
