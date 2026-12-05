# Shared helpers for the herdr-qa scripts. Source it: . "$(dirname "$0")/lib.sh"
# Every helper prints one result line: "OK ..." on success, "FAIL ..." on failure (exit 1).

QA_SCRIPTS="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
QA_SKILL="$(dirname "$QA_SCRIPTS")"
QA_CACHE="${QA_CACHE:-$HOME/.cache/herdr-qa}"

ok() { echo "OK $*"; exit 0; }
fail() { echo "FAIL $*"; exit 1; }

# Helpers that touch fixtures or drive input require an explicit run directory.
qa_out() {
  printf '%s\n' "${QA_OUT:-}"
}

require_session() {
  local dir
  dir="$(qa_out)"
  [ -n "$dir" ] && [ -f "$dir/session.json" ] || fail "export QA_OUT with the run path printed by qa.mjs start or recheck"
  QA_OUT="$(cd "$dir" && pwd -P)" || fail "cannot read QA output folder"
  [ "$(node -p 'JSON.parse(require("node:fs").readFileSync(process.argv[1])).surface' "$QA_OUT/session.json")" = "$1" ] || fail "expected a $1 QA session"
  export QA_OUT
}

require_fixture_path() {
  local dir
  dir="$(qa_out)"
  [ -n "$dir" ] && [ -f "$dir/session.json" ] || fail "export QA_OUT with the run path printed by qa.mjs start or recheck"
  QA_OUT="$(cd "$dir" && pwd -P)" || fail "cannot read QA output folder"
  [ -z "${QA_FIXTURE:-}" ] || [ "$QA_FIXTURE" = "$QA_OUT/fixture" ] || fail 'QA_FIXTURE must be $QA_OUT/fixture'
  export QA_FIXTURE="$QA_OUT/fixture"
  [ ! -L "$QA_FIXTURE" ] || fail "fixture must not be a symlink"
}

require_web() {
  require_session web
  [ -f "$QA_OUT/web.json" ] || fail "isolated web server is not configured: run web-sandbox.mjs start"
  QA_WEB_URL="$(node -p 'JSON.parse(require("node:fs").readFileSync(process.argv[1])).origin' "$QA_OUT/web.json")" || fail "cannot read web server state"
  [[ "$QA_WEB_URL" =~ ^http://127\.0\.0\.1:[0-9]+$ && "$QA_WEB_URL" != *:3333 ]] || fail "invalid sandbox URL"
  QA_WEB_SESSION="$(node -p 'JSON.parse(require("node:fs").readFileSync(process.argv[1])).browser' "$QA_OUT/web.json")" || fail "cannot read browser state"
  [[ "$QA_WEB_SESSION" =~ ^herdr-qa-[a-f0-9]{12}(-[a-z0-9-]+)?$ ]] || fail "invalid sandbox browser name"
  QA_WEB_AUTH="$(node -p 'JSON.parse(require("node:fs").readFileSync(process.argv[1])).auth' "$QA_OUT/web.json")" || fail "cannot read sandbox authentication"
  [[ "$QA_WEB_AUTH" =~ ^[A-Za-z0-9_-]{32}$ ]] || fail "invalid sandbox authentication"
}

require_app() {
  require_session app
  require_fixture_path
  QA_CACHE="$QA_OUT/native"
  mkdir -p "$QA_CACHE" || fail "cannot create native QA state"
  [ -f "$QA_FIXTURE/.herdr-qa-fixture" ] || fail "run fixture-create.sh first"
}

require_active_space() {
  local active
  [ -s "$QA_CACHE/space-id" ] || fail "no owned space: run app-space.sh open"
  active="$(timeout 8 herdr-app status | node -p 'JSON.parse(require("node:fs").readFileSync(0)).space')" || fail "cannot read active space"
  [ "$active" = "$(cat "$QA_CACHE/space-id")" ] || fail "QA space is not active: run app-space.sh show"
}

# evidence_path <name> [ext]: an absolute file path under $QA_OUT/evidence.
evidence_path() {
  local out name="$1" ext="${2:-png}"
  out="$(qa_out)"
  [ -n "$out" ] || fail "no QA session: run node $QA_SCRIPTS/qa.mjs start --surface web|app first"
  [ -f "$out/session.json" ] && [ -d "$out/evidence" ] && [ ! -L "$out/evidence" ] || fail "invalid evidence directory"
  [[ "$name" =~ ^[A-Za-z0-9][A-Za-z0-9_.-]*$ ]] || fail "evidence name must be a file name, not a path"
  local file
  case "$name" in
    *.*) file="$out/evidence/$name" ;;
    *) file="$out/evidence/$name.$ext" ;;
  esac
  [ ! -L "$file" ] || fail "evidence file must not be a symlink"
  echo "$file"
}

# The input tool for the native window (mouse, keys, frame, brightness). Built once from input.swift.
input_tool() {
  local bin="$QA_CACHE/herdr-qa-input" src="$QA_SCRIPTS/input.swift"
  mkdir -p "$QA_CACHE" || fail "cannot create $QA_CACHE"
  if [ ! -x "$bin" ] || [ "$src" -nt "$bin" ]; then
    timeout 60 swiftc -O -o "$bin" "$src" >"$QA_CACHE/swiftc.log" 2>&1 || fail "swiftc could not build $src (see $QA_CACHE/swiftc.log)"
  fi
  echo "$bin"
}

# shot_point_check SW SH X Y [X Y ...]: every X Y must be whole image pixels inside the last app-shot.sh image (0..SW, 0..SH).
# A negative or screen-sized value is a screen coordinate, not an image pixel: fail before any input.
shot_point_check() {
  local sw="$1" sh="$2" x y
  shift 2
  while [ $# -ge 2 ]; do
    x="$1"; y="$2"; shift 2
    [[ "$x" =~ ^-?[0-9]+$ && "$y" =~ ^-?[0-9]+$ ]] || fail "$x $y is not a whole-pixel point: pass image pixels from the last screenshot"
    if [ "$((10#$x))" -lt 0 ] || [ "$((10#$x))" -gt "$sw" ] || [ "$((10#$y))" -lt 0 ] || [ "$((10#$y))" -gt "$sh" ]; then
      fail "$x $y is outside the last screenshot (${sw}x${sh}): pass image pixels, not screen coordinates"
    fi
  done
}

# Bring the Herdr window to the front. Never starts or restarts the app.
herdr_front() {
  [ "$(pgrep -u "$(id -u)" -x Herdr | wc -l | tr -d ' ')" = 1 ] || fail "expected one running Herdr process owned by this account"
  timeout 8 osascript -e 'tell application "System Events" to set frontmost of first application process whose name is "Herdr" to true' >/dev/null 2>&1 || fail "could not focus Herdr"
  local i front
  for i in 1 2 3 4 5 6 7 8 9 10; do
    front="$(timeout 2 osascript -e 'tell application "System Events" to get name of first process whose frontmost is true' 2>/dev/null)"
    [ "$front" = "Herdr" ] && return 0
    sleep 0.2
  done
  fail "Herdr is not frontmost (frontmost: $front)"
}
