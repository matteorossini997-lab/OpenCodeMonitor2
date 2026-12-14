#!/bin/sh
set -eu

BIN="${HOME}/.local/bin/moto-dashboard-wallpaper"

if [ -z "${WAYLAND_DISPLAY:-}" ]; then
    echo "WAYLAND_DISPLAY is not set."
    echo "Run this script from a terminal opened inside the Phosh session."
    exit 1
fi

if [ ! -x "$BIN" ]; then
    echo "Wallpaper binary is not installed: $BIN"
    exit 1
fi

echo "Wayland: ${WAYLAND_DISPLAY}"
echo "XDG_RUNTIME_DIR: ${XDG_RUNTIME_DIR:-<unset>}"
echo "Starting wallpaper in BOTTOM layer..."
exec "$BIN" "$@"
