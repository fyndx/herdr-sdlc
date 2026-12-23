#!/bin/sh
# Loads every part of the mod in Herdr's checker, not only the first one.
set -eu
here=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
for part in tasks head canvas detail new-task start send-back attach approve archive project settings personas; do
  rm -rf "$tmp/sdlc"; cp -R "$here/mods/sdlc" "$tmp/sdlc"
  sed "s/^const DEFAULT = .*/const DEFAULT = \"$part\";/" "$here/mods/sdlc/main.js" > "$tmp/sdlc/main.js"
  printf '%-10s ' "$part"; herdr-app check "$tmp/sdlc" 2>&1 | sed "s#$tmp/##"
done
