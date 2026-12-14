#!/bin/sh
# Optional helper for Phosh/phoc. Run manually first.
# It rotates the first enabled Wayland output to 90 degrees if wlr-randr is available.
set -eu
command -v wlr-randr >/dev/null 2>&1 || {
  echo "wlr-randr not installed; browser layout is still landscape-aware."
  exit 0
}
OUTPUT="$(wlr-randr | awk '/^[^ ]/ {gsub(":","",$1); print $1; exit}')"
[ -n "$OUTPUT" ] || exit 0
echo "Rotating $OUTPUT to 90 degrees"
wlr-randr --output "$OUTPUT" --transform 90
