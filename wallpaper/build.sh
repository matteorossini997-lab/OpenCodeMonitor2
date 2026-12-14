#!/bin/sh
set -eu

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
OUT_DIR="$SCRIPT_DIR/build"
OUT="$OUT_DIR/moto-dashboard-wallpaper"

need_pkg() {
    pkg-config --exists "$1" || {
        echo "Missing pkg-config dependency: $1" >&2
        exit 1
    }
}

need_pkg gtk+-3.0
need_pkg gtk-layer-shell-0
need_pkg webkit2gtk-4.1

mkdir -p "$OUT_DIR"

echo "Building OpenMonitorMobile wallpaper renderer..."
cc \
  -O2 \
  -Wall \
  -Wextra \
  -Wpedantic \
  -o "$OUT" \
  "$SCRIPT_DIR/moto-dashboard-wallpaper.c" \
  $(pkg-config --cflags --libs gtk+-3.0 gtk-layer-shell-0 webkit2gtk-4.1)

strip "$OUT" 2>/dev/null || true

echo "Built:"
echo "  $OUT"
