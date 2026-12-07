#!/usr/bin/env bash
# app-guard.sh: snapshot the user-scope files a native case may write, and put them back byte for byte.
# The app has no setting or environment variable for another config folder, so the run guards the real files:
#   ~/.config/herdr-vscode/settings.json         settings.json, Settings editor, Ports filter
#   ~/.config/herdr-vscode/settings-export.json  Export Settings
#   ~/.config/herdr-app/settings.json            Herdr's own settings
#   ~/.config/herdr-app/keys.json                keybindings
#   ~/.config/herdr/plugins/config/barnuri.project-manager/projects.json   Projects view config (app-sources.sh)
#   ~/.config/herdr/plugins/state/barnuri.project-manager/projects-cache.json   Projects view cache (the view rewrites it)
#   save TAG      copy each file and write a SHA-256 manifest (a missing file is recorded as absent)
#   check TAG     compare every file with the manifest (FAIL names the changed files)
#   leaks [SKIP]  list every saved guard that was never restored (an interrupted case), except tag SKIP. FAIL names each
#                 tag with the files that differ from its snapshot. Restore each with `restore TAG`.
#   restore TAG   put every changed file back (a file that was absent is moved to the Trash), compare the
#                 SHA-256 of every file again, then close TAG. FAIL leaves the snapshot in place.
# TAG is a short word (run, or a case ID). `app-space.sh open` saves TAG run, `close` restores it.
# A case that writes one of these files runs `save <case id>` in setup and `restore <case id>` in cleanup.
# QA_GUARD_HOME replaces $HOME for the file paths (selftest only).
set -u
. "$(dirname "$0")/lib.sh"
require_fixture_path
QA_CACHE="$QA_OUT/native"
home="${QA_GUARD_HOME:-$HOME}"
files=(.config/herdr-vscode/settings.json .config/herdr-vscode/settings-export.json .config/herdr-app/settings.json .config/herdr-app/keys.json .config/herdr/plugins/config/barnuri.project-manager/projects.json .config/herdr/plugins/state/barnuri.project-manager/projects-cache.json)

if [ "${1:-}" = leaks ]; then
  skip="${2:-}"; open=""
  for d in "$QA_CACHE"/guard-*; do
    [ -f "$d/manifest" ] || continue
    t="${d##*/guard-}"
    case "$t" in *.done.*|*.tmp) continue ;; esac
    [ "$t" != "$skip" ] || continue
    open="$open $t"
  done
  [ -z "$open" ] || fail "unrestored guards:$open (run app-guard.sh restore TAG for each, then retry)"
  ok "no unrestored guards"
fi

tag="${2:-}"
[[ "$tag" =~ ^[A-Za-z0-9_-]+$ ]] || fail "usage: app-guard.sh save|check|restore TAG (TAG: letters, digits, - and _)"
dir="$QA_CACHE/guard-$tag"
sum() { if [ -f "$1" ]; then shasum -a 256 "$1" | cut -d' ' -f1; else echo absent; fi; }
# Prints the relative path of every file whose SHA-256 differs from the manifest.
changed() {
  local i want
  for i in "${!files[@]}"; do
    want="$(sed -n "$((i + 1))p" "$dir/manifest")"
    [ "$(sum "$home/${files[$i]}")" = "$want" ] || echo "${files[$i]}"
  done
}

case "${1:-}" in
  save)
    [ ! -e "$dir/manifest" ] || ok "guard $tag already saved ($(wc -l < "$dir/manifest" | tr -d ' ') files)"
    mkdir -p "$dir.tmp" || fail "cannot create $dir.tmp"
    : > "$dir.tmp/manifest"
    for i in "${!files[@]}"; do
      f="$home/${files[$i]}"
      if [ -e "$f" ]; then
        [ -f "$f" ] && [ ! -L "$f" ] || fail "$f is not a regular file"
        cp "$f" "$dir.tmp/$i" || fail "cannot back up $f"
        [ "$(sum "$dir.tmp/$i")" = "$(sum "$f")" ] || fail "backup of $f differs from the file"
      fi
      sum "$f" >> "$dir.tmp/manifest"
    done
    mv "$dir.tmp" "$dir" || fail "cannot save $dir"
    ok "guard $tag saved ${#files[@]} files"
    ;;
  check)
    [ -e "$dir/manifest" ] || fail "guard $tag was not saved: run app-guard.sh save $tag"
    list="$(changed)"
    [ -z "$list" ] || fail "guard $tag: changed $(echo $list)"
    ok "guard $tag unchanged (${#files[@]} files)"
    ;;
  restore)
    [ -e "$dir/manifest" ] || ok "guard $tag not saved, nothing to restore"
    list="$(changed)"
    for f in $list; do
      i=0; while [ "${files[$i]}" != "$f" ]; do i=$((i + 1)); done
      if [ "$(sed -n "$((i + 1))p" "$dir/manifest")" = absent ]; then
        command -v trash >/dev/null || fail "trash command not found (never use rm)"
        trash "$home/$f" || fail "cannot move $home/$f to the Trash (the user had no such file)"
      else
        mkdir -p "$(dirname "$home/$f")" || fail "cannot create the folder of $home/$f"
        cp "$dir/$i" "$home/$f.qa-restore.$$" && mv "$home/$f.qa-restore.$$" "$home/$f" || fail "cannot restore $home/$f (backup: $dir/$i)"
      fi
    done
    left="$(changed)"
    [ -z "$left" ] || fail "guard $tag: SHA-256 still differs after restore: $(echo $left) (backup: $dir)"
    mv "$dir" "$dir.done.$(date +%s)" || fail "cannot close $dir"
    if [ -n "$list" ]; then ok "guard $tag restored $(echo $list), SHA-256 matches"; else ok "guard $tag unchanged, SHA-256 matches"; fi
    ;;
  *) fail "usage: app-guard.sh save|check|restore TAG" ;;
esac
