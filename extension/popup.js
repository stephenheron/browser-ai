/**
 * Browser-AI Chrome Extension - Popup Script
 */

const statusEl = document.getElementById('status');
const statusTextEl = document.getElementById('status-text');
const connectBtn = document.getElementById('connect');
const pingBtn = document.getElementById('ping');
const messageInput = document.getElementById('message');
const sendBtn = document.getElementById('send');
const outputEl = document.getElementById('output');

let currentStatus = 'disconnected';

/**
 * Update the UI based on connection status
 */
function updateUI(status) {
  currentStatus = status;

  statusEl.className = 'status ' + status;

  switch (status) {
    case 'connected':
      statusTextEl.textContent = 'Connected to Browser-AI';
      connectBtn.textContent = 'Disconnect';
      connectBtn.className = 'btn-secondary';
      pingBtn.disabled = false;
      messageInput.disabled = false;
      sendBtn.disabled = false;
      break;

    case 'connecting':
      statusTextEl.textContent = 'Connecting...';
      connectBtn.textContent = 'Cancel';
      connectBtn.className = 'btn-secondary';
      pingBtn.disabled = true;
      messageInput.disabled = true;
      sendBtn.disabled = true;
      break;

    case 'disconnected':
    default:
      statusTextEl.textContent = 'Disconnected';
      connectBtn.textContent = 'Connect';
      connectBtn.className = 'btn-primary';
      pingBtn.disabled = true;
      messageInput.disabled = true;
      sendBtn.disabled = true;
      break;
  }
}

/**
 * Show output message
 */
function showOutput(text, isError = false) {
  outputEl.textContent = text;
  outputEl.className = 'output' + (isError ? ' error' : '');
}

/**
 * Append to output
 */
function appendOutput(text) {
  outputEl.textContent += text;
  outputEl.scrollTop = outputEl.scrollHeight;
}

/**
 * Get current status from background
 */
async function fetchStatus() {
  try {
    const response = await chrome.runtime.sendMessage({ action: 'getStatus' });
    updateUI(response.status);
  } catch (err) {
    console.error('Failed to get status:', err);
  }
}

/**
 * Connect/disconnect button handler
 */
connectBtn.addEventListener('click', async () => {
  if (currentStatus === 'connected') {
    await chrome.runtime.sendMessage({ action: 'disconnect' });
    updateUI('disconnected');
  } else {
    await chrome.runtime.sendMessage({ action: 'connect' });
    updateUI('connecting');

    // Poll for connection status
    let attempts = 0;
    const checkConnection = setInterval(async () => {
      attempts++;
      const response = await chrome.runtime.sendMessage({ action: 'getStatus' });
      updateUI(response.status);

      if (response.status === 'connected' || response.status === 'disconnected' || attempts > 10) {
        clearInterval(checkConnection);
      }
    }, 500);
  }
});

/**
 * Ping button handler
 */
pingBtn.addEventListener('click', async () => {
  pingBtn.disabled = true;
  showOutput('Pinging...');

  try {
    const response = await chrome.runtime.sendMessage({ action: 'ping' });
    if (response.success) {
      showOutput('Pong! Connection is working.');
    } else {
      showOutput('Ping failed: ' + response.error, true);
    }
  } catch (err) {
    showOutput('Ping error: ' + err.message, true);
  }

  pingBtn.disabled = false;
});

/**
 * Send message button handler
 */
sendBtn.addEventListener('click', async () => {
  const text = messageInput.value.trim();
  if (!text) return;

  sendBtn.disabled = true;
  messageInput.disabled = true;
  showOutput('Sending...');

  try {
    const response = await chrome.runtime.sendMessage({
      action: 'sendMessage',
      text: text
    });

    if (response.success) {
      showOutput('Message sent! Waiting for agent response...\n\n');
      messageInput.value = '';
    } else {
      showOutput('Failed to send: ' + response.error, true);
    }
  } catch (err) {
    showOutput('Error: ' + err.message, true);
  }

  sendBtn.disabled = false;
  messageInput.disabled = false;
  messageInput.focus();
});

/**
 * Allow sending with Enter (Shift+Enter for newline)
 */
messageInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendBtn.click();
  }
});

/**
 * Listen for status changes from background
 */
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'status-change') {
    updateUI(message.status);
  }

  // Handle push messages (agent output)
  if (message.type === 'agent-output') {
    appendOutput(message.data);
  }
});

// Initialize
fetchStatus();
