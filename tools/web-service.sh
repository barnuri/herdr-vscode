#!/bin/sh
# herdr-vscode web as a service on port 3333.
#   tools/web-service.sh install   create the deploy worktree and the two launchd jobs, start them
#   tools/web-service.sh update    deploy local master now (the updater job runs this every 60 s)
#   tools/web-service.sh status    show the jobs, the deployed commit and the URL
# The server runs from a separate worktree (detached at master), so edits in other checkouts never
# restart it. Only a commit on local master does.
set -eu
REPO=$(cd "$(dirname "$0")/.." && pwd)
DEPLOY="$HOME/.local/share/herdr-vscode-web"
TOKEN_FILE="$HOME/.config/herdr-vscode/web.token"
LOG="$HOME/Library/Logs/herdr-vscode-web.log"
PORT=3333
SERVER=com.barnuri.herdr-vscode-web
UPDATER=com.barnuri.herdr-vscode-web.update
NODE=$(command -v node)
AGENTS="$HOME/Library/LaunchAgents"
UID_=$(id -u)

deploy() {
  [ -d "$DEPLOY" ] || git -C "$REPO" worktree add --detach "$DEPLOY" master
  before=$(git -C "$DEPLOY" rev-parse HEAD)
  git -C "$DEPLOY" checkout -q --detach master
  after=$(git -C "$DEPLOY" rev-parse HEAD)
  if [ ! -d "$DEPLOY/node_modules/ws" ] || ! git -C "$DEPLOY" diff --quiet "$before" "$after" -- package.json package-lock.json; then
    (cd "$DEPLOY" && npm install --omit=dev --no-audit --no-fund >/dev/null)
  fi
  [ "$before" = "$after" ] || echo "deployed $after"
  [ "$before" = "$after" ]
}

plist() { # label, then the ProgramArguments strings, then extra keys on stdin
  label=$1; shift
  {
    printf '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>\n<key>Label</key><string>%s</string>\n<key>ProgramArguments</key><array>\n' "$label"
    for arg in "$@"; do printf '<string>%s</string>\n' "$arg"; done
    printf '</array>\n'
    cat
    printf '<key>StandardOutPath</key><string>%s</string><key>StandardErrorPath</key><string>%s</string>\n</dict></plist>\n' "$LOG" "$LOG"
  } > "$AGENTS/$label.plist"
}

case "${1:-status}" in
  install)
    mkdir -p "$AGENTS" "$(dirname "$LOG")"
    deploy || true
    plist "$SERVER" "$NODE" "$DEPLOY/web/server/server.js" --port "$PORT" --token-file "$TOKEN_FILE" <<PL
<key>WorkingDirectory</key><string>$DEPLOY</string>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
<key>EnvironmentVariables</key><dict><key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string></dict>
PL
    plist "$UPDATER" /bin/sh "$REPO/tools/web-service.sh" update <<PL
<key>RunAtLoad</key><true/><key>StartInterval</key><integer>60</integer>
<key>EnvironmentVariables</key><dict><key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string></dict>
PL
    for label in "$SERVER" "$UPDATER"; do
      launchctl bootout "gui/$UID_/$label" 2>/dev/null || true
      launchctl bootstrap "gui/$UID_" "$AGENTS/$label.plist"
    done
    echo "up: http://127.0.0.1:$PORT/?token=$(cat "$TOKEN_FILE" 2>/dev/null || echo '<token appears after first start>')"
    ;;
  update)
    if deploy; then :; else launchctl kickstart -k "gui/$UID_/$SERVER"; fi
    ;;
  status)
    launchctl print "gui/$UID_/$SERVER" 2>&1 | grep -E "state =|pid =" || echo "$SERVER: not loaded"
    echo "deployed: $(git -C "$DEPLOY" rev-parse --short HEAD 2>/dev/null || echo none)  master: $(git -C "$REPO" rev-parse --short master)"
    echo "url: http://127.0.0.1:$PORT/?token=$(cat "$TOKEN_FILE" 2>/dev/null)"
    ;;
  *) echo "usage: $0 install|update|status" >&2; exit 2 ;;
esac
