#!/usr/bin/env bash
# fixture-create.sh: make the disposable QA workspace. Never touches real work files.
# Layout: $QA_FIXTURE/one (git repo with staged, modified, deleted and untracked files),
#         $QA_FIXTURE/two (git repo), $QA_FIXTURE/qa.code-workspace (both folders),
#         $QA_FIXTURE/pending-root/qa-pending (git repo with one unpushed commit, origin $QA_FIXTURE/pending-remote.git),
#         $QA_FIXTURE/output.log (the Output view's fixture log, see app-output-log.sh),
#         a loopback TCP listener on a free port for the Ports cases (fixture-port.sh).
set -u
. "$(dirname "$0")/lib.sh"

require_fixture_path
if [ -e "$QA_FIXTURE" ]; then
  [ -f "$QA_FIXTURE/.herdr-qa-fixture" ] || fail "$QA_FIXTURE exists and is not a QA fixture"
  ok "fixture exists $QA_FIXTURE (run fixture-reset.sh for a clean copy)"
fi

set -e
mkdir "$QA_FIXTURE"
trap 'echo "FAIL fixture incomplete at $QA_FIXTURE; keep it for inspection and start a new run"' ERR
mkdir -p "$QA_FIXTURE/one/src" "$QA_FIXTURE/one/.vscode" "$QA_FIXTURE/one/docs" "$QA_FIXTURE/two"
if [ "${QA_PARITY:-0}" = 1 ]; then
  mkdir -p "$QA_FIXTURE/one/src/deep/level-three"
fi
g() { GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null git -C "$1" -c core.hooksPath=/dev/null -c user.name="herdr-qa" -c user.email="qa@example.invalid" -c commit.gpgsign=false "${@:2}"; }
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_OBJECT_DIRECTORY GIT_COMMON_DIR GIT_CONFIG GIT_CONFIG_COUNT GIT_CONFIG_PARAMETERS

cd "$QA_FIXTURE/one"
cat > README.md <<'EOF'
# QA Fixture One

This folder is a disposable fixture for the herdr-qa skill.

- item one
- item two
EOF
cat > src/app.js <<'EOF'
// QA fixture app.
export function qaGreeting(name) {
  return `qa-hello ${name}`;
}

export const QA_NEEDLE = "needle-in-app";
EOF
cat > src/util.js <<'EOF'
export function add(a, b) {
  return a + b;
}
EOF
printf 'QA_NEEDLE alpha line\nsecond line\nthird line\n' > notes.txt
printf 'this file is deleted by the fixture\n' > deleted.txt
printf '{\n  "name": "qa-data",\n  "count": 3\n}\n' > data.json
cat > package.json <<'EOF'
{
  "name": "qa-fixture-one",
  "version": "1.0.0",
  "private": true,
  "scripts": {
    "qa-echo": "echo qa-echo-ok",
    "qa-fail": "node -e \"process.exit(3)\""
  }
}
EOF
cat > page.html <<'EOF'
<!doctype html>
<html><body><h1>QA Fixture Page</h1></body></html>
EOF
cat > image.svg <<'EOF'
<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#e33"/></svg>
EOF
printf 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==' | base64 -D > image.png
printf '# Guide\n\nQA_NEEDLE in docs\n' > docs/guide.md
printf '{\n}\n' > .vscode/settings.json
printf 'node_modules\n' > .gitignore
g . init -q -b main
g . add -A
g . commit -q -m "qa: initial fixture"
printf 'export function sub(a, b) {\n  return a - b;\n}\n' >> src/util.js
g . commit -q -am "qa: add sub"
printf 'fourth line\n' >> notes.txt
g . commit -q -am "qa: extend notes"
# Working tree state for Source Control cases.
printf 'export function mul(a, b) {\n  return a * b;\n}\n' >> src/util.js   # modified, unstaged
printf '{\n  "name": "qa-data",\n  "count": 4\n}\n' > data.json && g . add data.json   # staged
trash deleted.txt                                                        # deleted, staged
g . add -u -- deleted.txt
printf 'untracked file\n' > untracked.txt                                # untracked
if [ "${QA_PARITY:-0}" = 1 ]; then
  printf 'deep parity fixture\nQA_NEEDLE deep tree\n' > src/deep/level-three/parity.txt
  g . add src/deep/level-three/parity.txt
  printf 'parity staged\n' >> src/deep/level-three/parity.txt
  g . add src/deep/level-three/parity.txt
  printf 'parity unstaged\n' >> src/deep/level-three/parity.txt
fi

cd "$QA_FIXTURE/two"
printf 'file in folder two\nQA_NEEDLE two\n' > b.txt
g . init -q -b main
g . add -A
g . commit -q -m "qa: two initial"

# Pending Repos fixture: $QA_FIXTURE/pending-root holds one repo, qa-pending, with a pushed commit and one commit
# that is not pushed (the origin is a bare repo outside the scan root). It is the only repo the fixture audit sees.
mkdir -p "$QA_FIXTURE/pending-root/qa-pending"
g "$QA_FIXTURE" init -q --bare -b main pending-remote.git
g "$QA_FIXTURE/pending-root/qa-pending" init -q -b main
cd "$QA_FIXTURE/pending-root/qa-pending"
printf 'pending fixture\n' > pending.txt
g . add -A
g . commit -q -m "qa: pending initial"
g . remote add origin "$QA_FIXTURE/pending-remote.git"
g . push -q -u origin main
printf 'unpushed change\n' >> pending.txt
g . commit -q -am "qa: unpushed commit"

# Fixture audit script. The Pending Repos mod runs its audit script as `python3 -I <script> --json --root DIR`,
# so it must be Python: a shell file cannot run there. It wraps the bundled repo-pending-audit scan.
PENDING_AUDIT="$(cd "$QA_SCRIPTS/../../../mods/herdr-vscode-pending" && pwd -P)/repo_pending_audit.py"
[ -f "$PENDING_AUDIT" ] || fail "bundled repo_pending_audit.py not found at $PENDING_AUDIT"
cat > "$QA_FIXTURE/audit.py" <<EOF
#!/usr/bin/env python3
# Fixture audit: one line per fixture repo with changes, the repo-pending-audit format.
import runpy
import sys

sys.argv[0] = "repo_pending_audit.py"
runpy.run_path("$PENDING_AUDIT", run_name="__main__")
EOF
chmod +x "$QA_FIXTURE/audit.py"

if [ "${QA_PARITY_PENDING_DEFAULT:-0}" = 1 ]; then
  mkdir -p "$QA_FIXTURE/sandbox/qa-dirty" "$QA_FIXTURE/sandbox/qa-clean"
  for repo in dirty clean; do
    g "$QA_FIXTURE/sandbox/qa-$repo" init -q -b main
    printf '%s fixture\n' "$repo" > "$QA_FIXTURE/sandbox/qa-$repo/fixture.txt"
    g "$QA_FIXTURE/sandbox/qa-$repo" add -A
    g "$QA_FIXTURE/sandbox/qa-$repo" commit -q -m "qa: $repo initial"
  done
  printf 'pending change\n' >> "$QA_FIXTURE/sandbox/qa-dirty/fixture.txt"
fi

# Fixture Output log. app-space.sh open installs it as the log the Output view reads, so the Output cases
# never show the user's log. Dated 2000-01-01 (older than any real line); every line has the qa-fixture-log marker.
# Even lines are Git channel lines ([herdr-vscode-changes]), odd lines are not.
for i in $(seq 1 80); do
  stamp="$(printf '2000-01-01T00:%02d:%02dZ' $((i / 60)) $((i % 60)))"
  if [ $((i % 2)) -eq 0 ]; then
    echo "$stamp INFO [herdr-vscode-changes] git status --porcelain qa-fixture-log line $i"
  else
    echo "$stamp INFO [herdr-vscode-files] opened src/app.js qa-fixture-log line $i"
  fi
done > "$QA_FIXTURE/output.log"

cat > "$QA_FIXTURE/qa.code-workspace" <<'EOF'
{
  "folders": [{ "path": "one" }, { "path": "two" }],
  "settings": {}
}
EOF
touch "$QA_FIXTURE/.herdr-qa-fixture"

line="$("$QA_SCRIPTS/fixture-port.sh" start)" || fail "${line#FAIL }"
ok "fixture created $QA_FIXTURE; ${line#OK }"
