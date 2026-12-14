#!/bin/sh
set -eu

pkill -x ocm-wallpaper 2>/dev/null || true
rm -f "$HOME/.local/bin/moto-dashboard-wallpaper"
rm -f "$HOME/.local/lib/opencodemonitor/ocm-wallpaper"
rm -f "$HOME/.config/autostart/moto-dashboard-wallpaper.desktop"

echo "OpenMonitorMobile dynamic wallpaper removed."
echo "The dashboard/CodeNomad SideCar service was not changed."
