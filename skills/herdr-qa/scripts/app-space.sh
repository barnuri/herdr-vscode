#!/usr/bin/env bash
# app-space.sh open    save the active space, the settings files, the layout theme and the Output log, install the
#                      fixture Output log, then make and show this run's space (qa-<id>) on $QA_FIXTURE/one
# app-space.sh show    show this run's space again (after a case switched away)
# app-space.sh close   close this run's space, restore the saved settings, theme and Output log, show the saved space
# Only closes the space whose ID this run saved. Never touches the user's other spaces or terminals.
set -u
. "$(dirname "$0")/lib.sh"
require_app
app() { timeout 12 herdr-app "$@"; }
name="qa-$(printf '%s' "$QA_OUT" | shasum | cut -c1-12)"
saved="$QA_CACHE/restore"
vscode_settings="$HOME/.config/herdr-vscode/settings.json"
app_settings="$HOME/.config/herdr-app/settings.json"
owned() {
  app ls | node -e 'const [name, folder]=process.argv.slice(1); const rows=JSON.parse(require("node:fs").readFileSync(0)).spaces.filter(s=>s.name===name&&s.folder===folder&&!s.machine); if(rows.length>1)process.exit(1); if(rows.length)console.log(rows[0].id)' "$name" "$QA_FIXTURE/one"
}
status_field() { app status | node -p 'JSON.parse(require("node:fs").readFileSync(0))[process.argv[1]] ?? ""' "$1"; }
layout_theme() { node -p 'JSON.stringify(JSON.parse(require("node:fs").readFileSync(process.argv[1])).theme ?? null)' "$HOME/.config/herdr-app/layouts/$1.json"; }

# Save what the run may change. Runs once per run, before the QA space exists.
save_state() {
  [ ! -e "$saved" ] || return 0
  local tmp="$saved.tmp" prev layout line
  mkdir -p "$tmp" || fail "cannot create $tmp"
  prev="$(status_field space)" && [ -n "$prev" ] || fail "cannot read the active space from herdr-app status"
  layout="$(status_field layout)" && [[ "$layout" =~ ^[A-Za-z0-9_.-]+$ ]] || fail "cannot read the layout from herdr-app status"
  printf '%s\n' "$prev" > "$tmp/space" || fail "cannot save the active space"
  printf '%s\n' "$layout" > "$tmp/layout"
  layout_theme "$layout" > "$tmp/theme.json" || fail "cannot read the theme of layout $layout"
  [ ! -f "$vscode_settings" ] || cp "$vscode_settings" "$tmp/herdr-vscode-settings.json" || fail "cannot back up $vscode_settings"
  [ ! -f "$app_settings" ] || cp "$app_settings" "$tmp/herdr-app-settings.json" || fail "cannot back up $app_settings"
  line="$("$QA_SCRIPTS/app-output-log.sh" install "$tmp")" || fail "${line#FAIL }"
  mv "$tmp" "$saved" || fail "cannot save $saved"
}

# Put back the settings files and the theme. Prints what it restored.
restore_state() {
  local done="" layout want got half line
  [ -d "$saved" ] || { echo "nothing saved"; return 0; }
  line="$("$QA_SCRIPTS/app-output-log.sh" restore "$saved")" || fail "${line#FAIL }"
  case "$line" in "OK log restored"*) done="$done output-log" ;; esac
  if [ -f "$saved/herdr-vscode-settings.json" ] && ! cmp -s "$saved/herdr-vscode-settings.json" "$vscode_settings"; then
    cp "$saved/herdr-vscode-settings.json" "$vscode_settings" || fail "cannot restore $vscode_settings (backup: $saved)"
    done="$done herdr-vscode-settings"
  fi
  if [ -f "$saved/herdr-app-settings.json" ] && ! cmp -s "$saved/herdr-app-settings.json" "$app_settings"; then
    cp "$saved/herdr-app-settings.json" "$app_settings" || fail "cannot restore $app_settings (backup: $saved)"
    done="$done herdr-app-settings"
  fi
  layout="$(cat "$saved/layout")"
  want="$(cat "$saved/theme.json")"
  got="$(layout_theme "$layout")" || fail "cannot read the theme of layout $layout"
  if [ "$got" != "$want" ]; then
    # app.theme sets the light or dark half that matches the theme's lightness.
    for half in $(node -e 'const t=JSON.parse(process.argv[1]); if(typeof t==="string")console.log(t); else if(t)console.log(t.light, t.dark)' "$want"); do
      app do app.theme --name "$half" >/dev/null || fail "app.theme $half failed (saved theme: $want)"
    done
    sleep 1
    got="$(layout_theme "$layout")"
    [ "$got" = "$want" ] || fail "theme of layout $layout is $got, expected $want: pick it in the theme menu"
    done="$done theme"
  fi
  echo "restored${done:- nothing (unchanged)}"
}

space="$(owned)" || fail "cannot identify the QA space from herdr-app ls"
case "${1:-}" in
  open|show)
    if [ -z "$space" ]; then
      [ "$1" = open ] || fail "no QA space: run app-space.sh open"
      [ ! -s "$QA_CACHE/space-id" ] || fail "saved QA space no longer exists; start a new run"
      save_state
      argv="$(node -p 'JSON.stringify(["/usr/bin/env","-i",`HOME=${process.env.QA_FIXTURE}/one`,"PATH=/usr/bin:/bin","TERM=xterm-256color","/bin/sh"])')"
      app do space.new --name "$name" --folder "$QA_FIXTURE/one" --argv "$argv" >/dev/null || fail "space.new failed"
      sleep 1
      space="$(owned)" || fail "cannot identify the new space"
      [ -n "$space" ] || fail "new space not listed"
    fi
    printf '%s\n' "$space" > "$QA_CACHE/space-id" || fail "cannot save space id"
    app do space.select --id "$space" >/dev/null || fail "space.select $space failed"
    require_active_space
    ok "space $name $space active in $QA_FIXTURE/one"
    ;;
  close)
    if [ -n "$space" ]; then
      [ -s "$QA_CACHE/space-id" ] && [ "$space" = "$(cat "$QA_CACHE/space-id")" ] || fail "refusing to close space without saved ID"
      app do space.close --id "$space" --confirmed true >/dev/null || fail "space.close $space failed"
      remaining="$(owned)" || fail "cannot check for closed space"
      [ -z "$remaining" ] || fail "space $space is still listed"
    fi
    [ ! -e "$QA_CACHE/space-id" ] || mv "$QA_CACHE/space-id" "$QA_CACHE/space-id.closed" || fail "cannot record closed space"
    restored="$(restore_state)" || fail "${restored#FAIL }"
    prev=""
    if [ -d "$saved" ]; then
      prev="$(cat "$saved/space")"
      if app ls | node -e 'process.exit(JSON.parse(require("node:fs").readFileSync(0)).spaces.some(s=>s.id===process.argv[1])?0:1)' "$prev"; then
        app do space.select --id "$prev" >/dev/null || fail "space closed but could not show $prev"
      else
        prev="none (saved space $prev is gone)"
      fi
      mv "$saved" "$saved.done.$(date +%s)" || fail "cannot record the restore"
    fi
    ok "space ${space:-none} closed, $restored, shown ${prev:-current}"
    ;;
  *) fail "usage: app-space.sh open|show|close" ;;
esac
