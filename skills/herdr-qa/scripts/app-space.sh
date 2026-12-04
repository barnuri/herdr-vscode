#!/usr/bin/env bash
set -u
. "$(dirname "$0")/lib.sh"
require_app
app() { timeout 12 herdr-app "$@"; }
name="qa-$(printf '%s' "$QA_OUT" | shasum | cut -c1-12)"
owned() {
  app ls | node -e 'const [name, folder]=process.argv.slice(1); const rows=JSON.parse(require("node:fs").readFileSync(0)).spaces.filter(s=>s.name===name&&s.folder===folder&&!s.machine); if(rows.length>1)process.exit(1); if(rows.length)console.log(rows[0].id)' "$name" "$QA_FIXTURE/one"
}
space="$(owned)" || fail "cannot identify the QA space from herdr-app ls"
case "${1:-}" in
  open|show)
    if [ -z "$space" ]; then
      [ "$1" = open ] || fail "no QA space: run app-space.sh open"
      [ ! -s "$QA_CACHE/space-id" ] || fail "saved QA space no longer exists; start a new run"
      argv="$(node -p 'JSON.stringify(["/usr/bin/env","-i",`HOME=${process.env.QA_FIXTURE}/one`,"PATH=/usr/bin:/bin","TERM=xterm-256color","/bin/sh"])')"
      app do space.new --name "$name" --folder "$QA_FIXTURE/one" --argv "$argv" >/dev/null || fail "space.new failed"
      space="$(owned)" || fail "cannot identify the new space"
      [ -n "$space" ] || fail "new space not listed"
    fi
    printf '%s\n' "$space" > "$QA_CACHE/space-id" || fail "cannot save space id"
    app do space.select --id "$space" >/dev/null || fail "space.select $space failed"
    require_active_space
    ok "space $name $space active in $QA_FIXTURE/one"
    ;;
  close)
    [ -n "$space" ] || ok "no QA space open"
    [ -s "$QA_CACHE/space-id" ] && [ "$space" = "$(cat "$QA_CACHE/space-id")" ] || fail "refusing to close space without saved ID"
    app do space.close --id "$space" --confirmed true >/dev/null || fail "space.close $space failed"
    remaining="$(owned)" || fail "cannot check for closed space"
    [ -z "$remaining" ] || fail "space $space is still listed"
    mv "$QA_CACHE/space-id" "$QA_CACHE/space-id.closed" || fail "cannot record closed space"
    ok "space $space closed"
    ;;
  *) fail "usage: app-space.sh open|show|close" ;;
esac
