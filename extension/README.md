# Browser-AI Chrome Extension

Bidirectional communication between a Chrome extension and the Browser-AI Electron app using Chrome's Native Messaging API.

- **Extension → Electron**: Send page content, trigger agent prompts
- **Electron → Extension**: Push agent responses, status updates, notifications

## Architecture

```
Chrome Extension  <--stdio (persistent port)-->  Native Host  <--Unix Socket-->  Electron App
     ↑↓                                           (host.js)                        (ipc-server.ts)
  Both directions                                    ↑↓                               ↑↓
                                              Stays alive while               Tracks connected
                                              extension connected             clients, can broadcast
```

The extension uses `chrome.runtime.connectNative()` to establish a persistent port connection. Chrome launches `native-host/host.js` as a child process, which connects to the running Electron app via a Unix socket at `/tmp/browser-ai.sock`.

### Message Flow

1. Extension sends message via native port (length-prefixed JSON over stdio)
2. Native host forwards to Electron via Unix socket (newline-delimited JSON)
3. Electron processes message, sends response back through the same path
4. Agent output is broadcast to all connected extension clients

## Setup Instructions

### 1. Build and run the Electron app

```bash
npm start
```

Verify the IPC server starts by checking for `[IPC] Server listening on /tmp/browser-ai.sock` in the console.

### 2. Load the extension in Chrome

1. Open Chrome and navigate to `chrome://extensions`
2. Enable **Developer mode** (toggle in top right)
3. Click **Load unpacked**
4. Select the `extension/` folder from this project
5. Copy the **extension ID** shown on the extension card (e.g., `abcdefghijklmnopabcdefghijklmnop`)

### 3. Install the native messaging host

Run the install script with your extension ID:

```bash
./scripts/install-native-host.sh YOUR_EXTENSION_ID
```

This copies the native host manifest to Chrome's Native Messaging Hosts directory:
`~/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.browserai.host.json`

### 4. Test the connection

1. Make sure the Electron app is running
2. Click the Browser-AI extension icon in Chrome
3. Click **Connect**
4. Click **Ping** to verify the connection
5. Type a message and click **Send Message** to interact with the agent

## Troubleshooting

**"Failed to connect to Browser-AI app"**
- Make sure the Electron app is running before connecting from the extension

**Extension shows "Disconnected" immediately after connecting**
- Check that you ran `install-native-host.sh` with the correct extension ID
- Verify the manifest exists: `cat ~/Library/Application\ Support/Google/Chrome/NativeMessagingHosts/com.browserai.host.json`
- Check that the `path` in the manifest points to the correct location of `host.js`

**No response from agent**
- Check the Electron app console for errors
- Make sure the agent has been started (click in the main window first)

## Message Protocol

### Extension → Electron (requests)

```json
{ "type": "agent-message", "payload": { "text": "Hello" }, "requestId": "123" }
{ "type": "ping", "requestId": "456" }
```

### Electron → Extension (responses)

```json
{ "requestId": "123", "success": true, "data": "optional data" }
{ "requestId": "456", "success": false, "error": "error message" }
```

### Electron → Extension (push messages)

```json
{ "type": "agent-output", "data": "Agent response text..." }
{ "type": "agent-status", "data": "thinking" }
```
