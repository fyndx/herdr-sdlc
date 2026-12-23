#!/bin/sh
# Links the mod into Herdr and adds the layout. Never replaces something that is already there.
set -eu
here=$(cd "$(dirname "$0")/.." && pwd)
app=${HERDR_APP_HOME:-"$HOME/.config/herdr-app"}
[ -d "$app/mods" ] || { echo "Herdr's folder was not found at $app. Open Herdr once, then try again." >&2; exit 1; }
link="$app/mods/sdlc"
if [ -L "$link" ] && [ "$(readlink "$link")" = "$here/mods/sdlc" ]; then echo "Mod already linked."
elif [ -e "$link" ] || [ -L "$link" ]; then echo "$link already exists and is not this project. Move it first." >&2; exit 1
else ln -s "$here/mods/sdlc" "$link"; echo "Linked the mod."; fi
if [ ! -e "$app/layouts/sdlc.json" ]; then cp "$here/layouts/sdlc.json" "$app/layouts/sdlc.json"; echo "Added the SDLC layout."
elif cmp -s "$here/layouts/sdlc.json" "$app/layouts/sdlc.json"; then echo "Layout already there."
else echo "Kept your existing layouts/sdlc.json, which differs from this version."; fi
echo "Switch to it with: herdr-app do layout.switch --name sdlc   (Cmd+Shift+L goes back; Ctrl+Shift+L on Linux and Windows)"
