#!/bin/bash
#
# Install Browser-AI Native Messaging Host for Chrome
#
# Usage: ./install-native-host.sh [EXTENSION_ID]
#
# If EXTENSION_ID is not provided, you'll need to manually edit the manifest
# after loading the extension and getting its ID from chrome://extensions
#

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
HOST_SCRIPT="$PROJECT_DIR/native-host/host.sh"
MANIFEST_TEMPLATE="$PROJECT_DIR/native-host/com.browserai.host.json"

# Chrome Native Messaging Hosts directory (macOS)
CHROME_HOSTS_DIR="$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts"

# Extension ID (passed as argument or placeholder)
EXTENSION_ID="${1:-EXTENSION_ID}"

echo "Installing Browser-AI Native Messaging Host..."
echo ""

# Check if host script exists
if [ ! -f "$HOST_SCRIPT" ]; then
    echo "Error: Host script not found at $HOST_SCRIPT"
    exit 1
fi

# Create Chrome hosts directory if it doesn't exist
mkdir -p "$CHROME_HOSTS_DIR"

# Create the manifest with correct paths
MANIFEST_CONTENT=$(cat <<EOF
{
  "name": "com.browserai.host",
  "description": "Browser-AI Native Messaging Host",
  "path": "$HOST_SCRIPT",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://$EXTENSION_ID/"]
}
EOF
)

# Write manifest to Chrome's Native Messaging Hosts directory
MANIFEST_PATH="$CHROME_HOSTS_DIR/com.browserai.host.json"
echo "$MANIFEST_CONTENT" > "$MANIFEST_PATH"

echo "Manifest installed to: $MANIFEST_PATH"
echo ""
echo "Contents:"
echo "$MANIFEST_CONTENT"
echo ""

if [ "$EXTENSION_ID" = "EXTENSION_ID" ]; then
    echo "WARNING: You need to update the extension ID!"
    echo ""
    echo "1. Load the extension in Chrome (chrome://extensions, Developer mode)"
    echo "2. Copy the extension's ID"
    echo "3. Run this script again with the ID:"
    echo "   ./install-native-host.sh YOUR_EXTENSION_ID"
    echo ""
    echo "Or manually edit: $MANIFEST_PATH"
else
    echo "Installation complete!"
    echo ""
    echo "Next steps:"
    echo "1. Make sure the Electron app is running"
    echo "2. Load/reload the extension in Chrome"
    echo "3. Test the connection from the extension popup"
fi
