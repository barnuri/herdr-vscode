#!/usr/bin/env bash
# app-workspace.sh open   open $QA_FIXTURE as the Explorer workspace "qa (Workspace)" (roots one, two)
# app-workspace.sh close  run the Explorer menu "Close Workspace" (back to one-folder mode)
# Drives the Explorer "⋯" menu and "Open Workspace…" button with clicks and the macOS folder panel with keys (cmd-shift-g, path, enter).
# Coordinates are for the 1400 px wide app-shot.sh image of the herdr-vscode layout.
# Check the result yourself: app-shot.sh, then read the Explorer title.
set -u
. "$(dirname "$0")/lib.sh"
here="$(dirname "$0")"
mode="${1:-}"
[ "$mode" = open ] || [ "$mode" = close ] || fail "usage: app-workspace.sh open|close"
[ -f "$QA_FIXTURE/qa.code-workspace" ] || fail "no fixture at $QA_FIXTURE (run fixture-create.sh)"
osascript -l JavaScript "$here/app-panel.js" cancel >/dev/null 2>&1
"$here/app-key.sh" escape >/dev/null || fail "app-key.sh escape failed"
"$here/app-do.sh" layout.select --stack sidebar-views --child explorer >/dev/null || fail "could not show the Explorer"
sleep 0.8
# Workspace state from the screenshot: with a workspace open, the Explorer title row has 4 icons
# (box 228,66 70x16 has bright pixels); with none open it is empty.
ws_closed() {
  local shot max
  "$here/app-shot.sh" ws-state >/dev/null || fail "app-shot.sh failed"
  shot="$(qa_out)/evidence/ws-state.png"
  max="$("$(input_tool)" region "$shot" 228 66 70 16 | sed 's/max=//')"
  [ "${max:-0}" -lt 90 ] && echo 1 || echo 0
}
closed="$(ws_closed)"
if [ "$mode" = close ] && [ "$closed" = 1 ]; then
  ok "no workspace is open (nothing to close)"
fi
if [ "$mode" = close ]; then
  "$here/app-click.sh" 307 74 >/dev/null || fail "click on the Explorer menu failed"
  sleep 0.7
  # Menu with a workspace open: Add Folder, New, Open, Reveal, Close (5th row), [Undo].
  "$here/app-click.sh" 367 170 >/dev/null || fail "click on Close Workspace failed"
  sleep 1.5
  [ "$(ws_closed)" = 1 ] || fail "Close Workspace did not take (Explorer title icons still shown): run app-shot.sh"
  ok "workspace closed"
fi
# Open: close the current workspace first, so the Explorer shows its "Open Workspace…" button.
if [ "$closed" != 1 ]; then
  line="$("$0" close)" || fail "$line"
fi
"$here/app-click.sh" 103 120 >/dev/null || fail "click on Open Workspace failed"
# Wait up to 5 s for the macOS folder panel ("Open" window), then type the path into it.
found=0
for _ in 1 2 3 4 5 6 7 8 9 10; do
  sleep 0.5
  [ "$(osascript -l JavaScript "$here/app-panel.js" count)" -ge 1 ] && { found=1; break; }
done
[ "$found" = 1 ] || fail "the folder panel did not open (the menu click missed): run app-shot.sh and look at the Explorer"
line="$(osascript -l JavaScript "$here/app-panel.js" choose "$QA_FIXTURE" 2>&1)"
case "$line" in OK*) ;; *) osascript -l JavaScript "$here/app-panel.js" cancel >/dev/null 2>&1; fail "folder panel: $line" ;; esac
sleep 1
[ "$(ws_closed)" = 0 ] || fail "no workspace open after the folder panel: run app-shot.sh"
ok "workspace $QA_FIXTURE opened (check: app-shot.sh, Explorer title reads qa (Workspace))"
