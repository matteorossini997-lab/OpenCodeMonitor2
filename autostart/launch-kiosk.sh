#!/bin/sh
set -eu
SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
URL="$(node "$SCRIPT_DIR/../scripts/config.mjs" url)"
exec firefox --kiosk "$URL/"
