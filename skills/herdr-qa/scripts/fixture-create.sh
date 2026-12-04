#!/usr/bin/env bash
# fixture-create.sh: make the disposable QA workspace. Never touches real work files.
# Layout: $QA_FIXTURE/one (git repo with staged, modified, deleted and untracked files),
#         $QA_FIXTURE/two (git repo), $QA_FIXTURE/qa.code-workspace (both folders).
# It also saves a copy of ~/.config/herdr-vscode/settings.json; fixture-reset.sh restores it.
set -u
. "$(dirname "$0")/lib.sh"

case "$QA_FIXTURE" in
  "$HOME"/sandbox*|"$HOME"/code*|"$HOME"|/) fail "refusing fixture path $QA_FIXTURE: it may hold real work" ;;
esac
if [ -e "$QA_FIXTURE" ]; then
  [ -f "$QA_FIXTURE/.herdr-qa-fixture" ] || fail "$QA_FIXTURE exists and is not a QA fixture"
  ok "fixture exists $QA_FIXTURE (run fixture-reset.sh for a clean copy)"
fi

settings="$HOME/.config/herdr-vscode/settings.json"
if [ -f "$settings" ] && [ ! -f "$QA_CACHE/settings.backup.json" ]; then
  cp "$settings" "$QA_CACHE/settings.backup.json" || fail "could not back up $settings"
fi

set -e
mkdir -p "$QA_FIXTURE/one/src" "$QA_FIXTURE/one/.vscode" "$QA_FIXTURE/one/docs" "$QA_FIXTURE/two"
touch "$QA_FIXTURE/.herdr-qa-fixture"
g() { git -C "$1" -c user.name="herdr-qa" -c user.email="qa@example.invalid" -c commit.gpgsign=false "${@:2}"; }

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
g . rm -q deleted.txt                                                    # deleted, staged
printf 'untracked file\n' > untracked.txt                                # untracked

cd "$QA_FIXTURE/two"
printf 'file in folder two\nQA_NEEDLE two\n' > b.txt
g . init -q -b main
g . add -A
g . commit -q -m "qa: two initial"

cat > "$QA_FIXTURE/qa.code-workspace" <<'EOF'
{
  "folders": [{ "path": "one" }, { "path": "two" }],
  "settings": {}
}
EOF
ok "fixture created $QA_FIXTURE"
