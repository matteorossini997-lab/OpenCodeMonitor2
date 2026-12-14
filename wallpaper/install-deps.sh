#!/bin/sh
set -eu

if [ "$(id -u)" -eq 0 ]; then
    echo "Run this script as the normal postmarketOS user, not as root." >&2
    echo "It will use sudo only for apk." >&2
    exit 1
fi

echo "Installing Alpine/postmarketOS build dependencies..."
sudo apk add \
  build-base \
  pkgconf \
  gtk+3.0-dev \
  gtk-layer-shell-dev \
  webkit2gtk-4.1-dev

echo
echo "Dependencies installed."
