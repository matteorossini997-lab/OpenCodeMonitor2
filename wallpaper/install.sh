#!/bin/sh
set -eu

if [ "$(id -u)" -eq 0 ]; then
    echo "Run install.sh as the normal Phosh user, not with sudo." >&2
    exit 1
fi

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
BIN="$SCRIPT_DIR/build/moto-dashboard-wallpaper"
# Validate the shared config before generating any autostart files.
node "$SCRIPT_DIR/../scripts/config.mjs" wallpaper-url >/dev/null

if [ ! -x "$BIN" ]; then
    echo "Binary not found; building first..."
    "$SCRIPT_DIR/build.sh"
fi

mkdir -p "$HOME/.local/bin" "$HOME/.local/lib/opencodemonitor" "$HOME/.config/autostart"
install -m 0755 "$BIN" "$HOME/.local/lib/opencodemonitor/ocm-wallpaper"
# Preserve the public launcher command; read the actual .env on every launch.
ln -sfn "$SCRIPT_DIR/launch.sh" "$HOME/.local/bin/moto-dashboard-wallpaper"

# Escape the absolute launcher path for a quoted Desktop Entry Exec argument.
desktop_path="$(printf '%s' "$HOME/.local/bin/moto-dashboard-wallpaper" | sed 's/\\/\\\\\\\\/g; s/["`$]/\\\\&/g; s/%/%%/g')"
cat > "$HOME/.config/autostart/moto-dashboard-wallpaper.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=OpenCodeMonitor Wallpaper
Comment=Dynamic CodeNomad/OpenCode dashboard wallpaper for Phosh
Exec="$desktop_path"
Terminal=false
StartupNotify=false
X-GNOME-Autostart-enabled=true
EOF

echo "Installed: $HOME/.local/bin/moto-dashboard-wallpaper"
echo "The launcher reads the checkout's .env at every start."
echo "Test from a terminal inside Phosh: $HOME/.local/bin/moto-dashboard-wallpaper"
