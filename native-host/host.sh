#!/bin/bash
#
# Native Messaging Host wrapper for Browser-AI
# This script finds node and executes the actual host script.
#

DIR="$(cd "$(dirname "$0")" && pwd)"

# Find node in common locations
if command -v node &> /dev/null; then
    NODE="node"
elif [ -x "/opt/homebrew/bin/node" ]; then
    NODE="/opt/homebrew/bin/node"
elif [ -x "/usr/local/bin/node" ]; then
    NODE="/usr/local/bin/node"
elif [ -x "$HOME/.nvm/current/bin/node" ]; then
    NODE="$HOME/.nvm/current/bin/node"
else
    echo '{"success":false,"error":"Node.js not found"}' >&2
    exit 1
fi

exec "$NODE" "$DIR/host.cjs"
