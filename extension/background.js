/**
 * Browser-AI Chrome Extension - Background Service Worker
 *
 * Maintains a persistent connection to the native host using chrome.runtime.connectNative().
 * This allows bidirectional communication between the extension and the Electron app.
 */

const HOST_NAME = 'com.browserai.host';

let port = null;
let connectionStatus = 'disconnected';
let messageCallbacks = new Map(); // requestId -> callback
let pushMessageListeners = new Set(); // listeners for push messages

/**
 * Connect to the native host
 */
function connect() {
  if (port) {
    console.log('[Browser-AI] Already connected');
    return;
  }

  console.log('[Browser-AI] Connecting to native host...');
  connectionStatus = 'connecting';

  try {
    port = chrome.runtime.connectNative(HOST_NAME);

    port.onMessage.addListener((message) => {
      console.log('[Browser-AI] Received:', message);

      // Check if this is a response to a request
      if (message.requestId && messageCallbacks.has(message.requestId)) {
        const callback = messageCallbacks.get(message.requestId);
        messageCallbacks.delete(message.requestId);
        callback(message);
        return;
      }

      // Handle initial connection message
      if (message.type === 'connected' && message.success) {
        connectionStatus = 'connected';
        console.log('[Browser-AI] Connected to Electron app');
        notifyStatusChange();
        return;
      }

      // This is a push message from Electron
      notifyPushListeners(message);
    });

    port.onDisconnect.addListener(() => {
      const error = chrome.runtime.lastError;
      console.log('[Browser-AI] Disconnected:', error?.message || 'No error');

      port = null;
      connectionStatus = 'disconnected';
      notifyStatusChange();

      // Reject any pending callbacks
      for (const [requestId, callback] of messageCallbacks) {
        callback({ requestId, success: false, error: 'Disconnected' });
      }
      messageCallbacks.clear();
    });
  } catch (err) {
    console.error('[Browser-AI] Failed to connect:', err);
    connectionStatus = 'error';
    port = null;
  }
}

/**
 * Disconnect from the native host
 */
function disconnect() {
  if (port) {
    port.disconnect();
    port = null;
    connectionStatus = 'disconnected';
    notifyStatusChange();
  }
}

/**
 * Send a message to the Electron app
 */
function sendMessage(message) {
  return new Promise((resolve, reject) => {
    if (!port || connectionStatus !== 'connected') {
      reject(new Error('Not connected to Browser-AI app'));
      return;
    }

    // Generate request ID if not present
    if (!message.requestId) {
      message.requestId = generateRequestId();
    }

    // Store callback for response
    messageCallbacks.set(message.requestId, (response) => {
      if (response.success) {
        resolve(response);
      } else {
        reject(new Error(response.error || 'Unknown error'));
      }
    });

    // Set timeout for response
    setTimeout(() => {
      if (messageCallbacks.has(message.requestId)) {
        messageCallbacks.delete(message.requestId);
        reject(new Error('Request timed out'));
      }
    }, 30000);

    try {
      port.postMessage(message);
    } catch (err) {
      messageCallbacks.delete(message.requestId);
      reject(err);
    }
  });
}

/**
 * Send a message to the agent
 */
async function sendAgentMessage(text) {
  return sendMessage({
    type: 'agent-message',
    payload: { text },
    requestId: generateRequestId()
  });
}

/**
 * Ping the Electron app
 */
async function ping() {
  return sendMessage({
    type: 'ping',
    requestId: generateRequestId()
  });
}

/**
 * Generate a unique request ID
 */
function generateRequestId() {
  return `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
}

/**
 * Add a listener for push messages from Electron
 */
function addPushListener(callback) {
  pushMessageListeners.add(callback);
  return () => pushMessageListeners.delete(callback);
}

/**
 * Notify all push listeners
 */
function notifyPushListeners(message) {
  for (const listener of pushMessageListeners) {
    try {
      listener(message);
    } catch (err) {
      console.error('[Browser-AI] Push listener error:', err);
    }
  }
}

/**
 * Notify status change (for popup UI)
 */
function notifyStatusChange() {
  chrome.runtime.sendMessage({
    type: 'status-change',
    status: connectionStatus
  }).catch(() => {
    // Popup might not be open, ignore
  });
}

/**
 * Get current connection status
 */
function getStatus() {
  return connectionStatus;
}

// Handle messages from popup or content scripts
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  console.log('[Browser-AI] Internal message:', request);

  switch (request.action) {
    case 'connect':
      connect();
      sendResponse({ success: true });
      break;

    case 'disconnect':
      disconnect();
      sendResponse({ success: true });
      break;

    case 'getStatus':
      sendResponse({ status: connectionStatus });
      break;

    case 'ping':
      ping()
        .then((response) => sendResponse({ success: true, data: response }))
        .catch((err) => sendResponse({ success: false, error: err.message }));
      return true; // Keep channel open for async response

    case 'sendMessage':
      sendAgentMessage(request.text)
        .then((response) => sendResponse({ success: true, data: response }))
        .catch((err) => sendResponse({ success: false, error: err.message }));
      return true; // Keep channel open for async response

    case 'subscribePush':
      // Note: Service workers can't maintain long-lived connections to popup
      // The popup should poll or reconnect to get updates
      sendResponse({ success: true });
      break;

    default:
      sendResponse({ success: false, error: 'Unknown action' });
  }

  return false;
});

// Auto-connect on startup
connect();

console.log('[Browser-AI] Background service worker started');
