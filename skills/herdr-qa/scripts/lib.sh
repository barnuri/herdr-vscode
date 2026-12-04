# Shared helpers for the herdr-qa scripts. Source it: . "$(dirname "$0")/lib.sh"
# Every helper prints one result line: "OK ..." on success, "FAIL ..." on failure (exit 1).

QA_SCRIPTS="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
QA_SKILL="$(dirname "$QA_SCRIPTS")"
QA_CACHE="${QA_CACHE:-$HOME/.cache/herdr-qa}"
QA_TMP="${TMPDIR:-/tmp}"
QA_FIXTURE="${QA_FIXTURE:-${QA_TMP%/}/herdr-qa-fixture}"
QA_FIXTURE="${QA_FIXTURE%/}"
export QA_FIXTURE
QA_WEB_URL="${QA_WEB_URL:-http://127.0.0.1:3333}"
QA_WEB_SESSION="${QA_WEB_SESSION:-herdr-qa}"
mkdir -p "$QA_CACHE"

ok() { echo "OK $*"; exit 0; }
fail() { echo "FAIL $*"; exit 1; }

# The session output folder: $QA_OUT, else the one `qa.mjs start` saved, else none.
qa_out() {
  if [ -n "${QA_OUT:-}" ]; then echo "$QA_OUT"; return; fi
  if [ -s "$QA_CACHE/current" ]; then cat "$QA_CACHE/current"; return; fi
  echo ""
}

# evidence_path <name> [ext]: an absolute file path under $QA_OUT/evidence.
evidence_path() {
  local out name="$1" ext="${2:-png}"
  out="$(qa_out)"
  [ -n "$out" ] || fail "no QA session: run node $QA_SCRIPTS/qa.mjs start --surface web|app first"
  mkdir -p "$out/evidence"
  case "$name" in
    /*) echo "$name" ;;
    *.*) echo "$out/evidence/$name" ;;
    *) echo "$out/evidence/$name.$ext" ;;
  esac
}

# The input tool for the native window (mouse, keys, frame, brightness). Built once from input.swift.
input_tool() {
  local bin="$QA_CACHE/herdr-qa-input" src="$QA_SCRIPTS/input.swift"
  if [ ! -x "$bin" ] || [ "$src" -nt "$bin" ]; then
    swiftc -O -o "$bin" "$src" >"$QA_CACHE/swiftc.log" 2>&1 || fail "swiftc could not build $src (see $QA_CACHE/swiftc.log)"
  fi
  echo "$bin"
}

# Bring the Herdr window to the front. Never starts or restarts the app.
herdr_front() {
  pgrep -x Herdr >/dev/null || pgrep -f "herdr-app" >/dev/null || fail "Herdr is not running. Do not start or restart it: record the case blocked"
  osascript -e 'tell application "Herdr" to activate' >/dev/null 2>&1 || fail "could not activate Herdr"
  local i front
  for i in 1 2 3 4 5 6 7 8 9 10; do
    front="$(osascript -e 'tell application "System Events" to get name of first process whose frontmost is true' 2>/dev/null)"
    [ "$front" = "Herdr" ] && return 0
    sleep 0.2
  done
  fail "Herdr is not frontmost (frontmost: $front)"
}
