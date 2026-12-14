#!/usr/bin/env bash
# fixture-port.sh start|stop|port: the fixture's own Ports listener, for the Ports cases.
#   start  start a TCP listener on 127.0.0.1 and an OS-picked free port, unless one already runs.
#          It records `listener_pid=` and `listener_port=` in the marker $QA_FIXTURE/.herdr-qa-fixture.
#   stop   stop the listener, only by the pid in the marker and only while that pid still runs the listener
#          (its command line has `herdr-qa-listener` and the fixture path). A stale pid is left alone.
#   port   print the listener port.
#   count  print how many distinct TCP ports listen now (the Ports tab badge and row count), the lowest and highest port
#          (the rows are sorted by port) and whether the fixture port is among them. Same lsof call as the Ports mod.
# The listener also exits by itself within 5 s when the marker is gone (fixture trashed),
# and always after 1 hour, so a fixture that is never trashed does not leak a listener.
set -u
. "$(dirname "$0")/lib.sh"
require_fixture_path
marker="$QA_FIXTURE/.herdr-qa-fixture"
[ -f "$marker" ] || fail "no fixture marker: run fixture-create.sh first"
field() { sed -n "s/^$1=//p" "$marker"; }
# Prints the pid when the marker's pid is still this fixture's listener.
running() {
  local pid cmd
  pid="$(field listener_pid)"
  [[ "$pid" =~ ^[0-9]+$ ]] || return 1
  cmd="$(ps -p "$pid" -o command= 2>/dev/null)"
  [[ "$cmd" == *herdr-qa-listener*"$QA_FIXTURE"* ]] || return 1
  echo "$pid"
}

case "${1:-}" in
  start)
    if pid="$(running)"; then
      ok "listener 127.0.0.1:$(field listener_port) pid $pid already running"
    fi
    listener_js='
const net = require("node:net"), fs = require("node:fs");
const marker = process.argv[2] + "/.herdr-qa-fixture";
net.createServer((socket) => socket.end()).listen(0, "127.0.0.1", function () { process.stdout.write(String(this.address().port)); });
setInterval(() => { if (!fs.existsSync(marker)) process.exit(0); }, 5000);
setTimeout(() => process.exit(0), 60 * 60 * 1000);
'
    portfile="$QA_FIXTURE/listener.port"
    : > "$portfile"
    nohup node -e "$listener_js" herdr-qa-listener "$QA_FIXTURE" > "$portfile" 2>/dev/null < /dev/null &
    pid=$!
    port=""
    for _ in $(seq 1 50); do
      port="$(tr -d '\n' < "$portfile")"
      [ -n "$port" ] && break
      sleep 0.1
    done
    [[ "$port" =~ ^[0-9]+$ ]] || { kill "$pid" 2>/dev/null; fail "fixture listener did not report a port"; }
    printf 'listener_pid=%s\nlistener_port=%s\n' "$pid" "$port" > "$marker"
    ok "listener 127.0.0.1:$port pid $pid started"
    ;;
  stop)
    if pid="$(running)"; then
      kill "$pid" 2>/dev/null
      for _ in $(seq 1 30); do kill -0 "$pid" 2>/dev/null || break; sleep 0.1; done
      ! kill -0 "$pid" 2>/dev/null || fail "fixture listener pid $pid did not stop"
      ok "listener pid $pid stopped"
    fi
    ok "no fixture listener running"
    ;;
  port)
    running >/dev/null || fail "no fixture listener running: run fixture-port.sh start"
    echo "$(field listener_port)"
    ;;
  count)
    running >/dev/null || fail "no fixture listener running: run fixture-port.sh start"
    ports="$(lsof -nP -iTCP -sTCP:LISTEN -F n 2>/dev/null | sed -n 's/^n//p' | sed 's/.*://' | sort -un)"
    [ -n "$ports" ] || fail "lsof listed no listening port"
    fixture="$(field listener_port)"
    in_list=no
    echo "$ports" | grep -qx "$fixture" && in_list=yes
    ok "$(echo "$ports" | wc -l | tr -d ' ') listening ports, lowest $(echo "$ports" | head -1), highest $(echo "$ports" | tail -1), fixture port $fixture listed: $in_list"
    ;;
  *) fail "usage: fixture-port.sh start|stop|port|count" ;;
esac
