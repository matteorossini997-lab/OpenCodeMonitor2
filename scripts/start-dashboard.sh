#!/bin/sh
set -eu

# The service runs as the same unprivileged user as OpenCode.
: "${HOME:?HOME must point to the service user's home directory}"
export PATH="$HOME/.opencode/bin:$HOME/.local/bin:${PATH:-/usr/local/bin:/usr/bin:/bin}"
SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
exec node "$SCRIPT_DIR/../server.mjs"
