#!/usr/bin/env bash
# app-space.sh open    save the current space id, then make and show space "qa-fixture" on $QA_FIXTURE/one
# app-space.sh show    show the qa-fixture space again (after a case switched away)
# app-space.sh close   close the qa-fixture space (confirmed) and show the saved space again
# Only ever closes the space this script made. Never touches the user's other spaces.
set -u
. "$(dirname "$0")/lib.sh"
saved="$QA_CACHE/app-space.json"
space_id() { herdr-app ls 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const l=JSON.parse(s).spaces||[];const f=l.find(x=>x.name===process.argv[1]);process.stdout.write(f?f.id:"")})' "$1"; }
current() { herdr-app status 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s).space||""))'; }
case "${1:-}" in
  open)
    [ -f "$QA_FIXTURE/.herdr-qa-fixture" ] || fail "no fixture: run fixture-create.sh first"
    existing="$(space_id qa-fixture)"
    if [ -z "$existing" ]; then
      prev="$(current)"
      [ -n "$prev" ] || fail "cannot read the current space from herdr-app status"
      printf '{"previous":"%s"}\n' "$prev" > "$saved"
      herdr-app do space.new --name qa-fixture --folder "$QA_FIXTURE/one" >/dev/null 2>&1 || fail "space.new failed"
      sleep 1.5
      existing="$(space_id qa-fixture)"
      [ -n "$existing" ] || fail "space qa-fixture did not appear in herdr-app ls"
    fi
    herdr-app do space.select --id "$existing" >/dev/null 2>&1 || fail "space.select $existing failed"
    ok "space qa-fixture $existing shown (previous saved in $saved)"
    ;;
  show)
    existing="$(space_id qa-fixture)"
    [ -n "$existing" ] || fail "no qa-fixture space: run app-space.sh open"
    herdr-app do space.select --id "$existing" >/dev/null 2>&1 || fail "space.select failed"
    ok "space qa-fixture $existing shown"
    ;;
  close)
    existing="$(space_id qa-fixture)"
    if [ -n "$existing" ]; then
      herdr-app do space.close --id "$existing" --confirmed true >/dev/null 2>&1 || fail "space.close $existing failed"
    fi
    prev=""
    [ -f "$saved" ] && prev="$(node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).previous||"")' "$saved")"
    if [ -n "$prev" ]; then
      herdr-app do space.select --id "$prev" >/dev/null 2>&1 || fail "closed qa-fixture but could not show $prev"
      mv "$saved" "$saved.done"
    fi
    ok "space qa-fixture closed${existing:+ ($existing)}, shown ${prev:-current}"
    ;;
  *) fail "usage: app-space.sh open|show|close" ;;
esac
