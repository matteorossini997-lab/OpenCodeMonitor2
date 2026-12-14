#!/bin/sh
set -eu

# The installed command is a symlink to this launcher. Resolve it to find the
# checkout's shared configuration, regardless of the graphical session's cwd.
SELF="$(readlink -f "$0")"
SCRIPT_DIR="$(dirname "$SELF")"
CONFIG="$SCRIPT_DIR/../scripts/config.mjs"
BIN="$HOME/.local/lib/opencodemonitor/ocm-wallpaper"

if [ ! -x "$BIN" ]; then
    echo "Wallpaper not installed; run wallpaper/install.sh first." >&2
    exit 1
fi

URL="$(node "$CONFIG" wallpaper-url)"
LAYER="$(node "$CONFIG" wallpaper-layer)"
exec "$BIN" --url "$URL" --layer "$LAYER" "$@"
