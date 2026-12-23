#!/usr/bin/env bash
# Checks that every file parses. Needs only bun, so CI can run it without Herdr.
set -euo pipefail
cd "$(dirname "$0")/.."
for f in mods/sdlc/*.js mods/sdlc/lib/*.js; do bun build --no-bundle "$f" >/dev/null || { echo "does not parse: $f" >&2; exit 1; }; done
for f in package.json layouts/*.json mods/sdlc/*.json; do bun -e 'JSON.parse(await Bun.file(process.argv[1]).text())' "$f" || { echo "not valid JSON: $f" >&2; exit 1; }; done
for f in scripts/*.sh; do bash -n "$f"; done
echo "All files parse."
