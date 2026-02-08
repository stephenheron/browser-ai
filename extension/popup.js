/**
 * Browser-AI Chrome Extension - Popup Script
 */

const statusEl = document.getElementById('status');
const statusTextEl = document.getElementById('status-text');
const connectBtn = document.getElementById('connect');
const messageInput = document.getElementById('message');
const sendBtn = document.getElementById('send');
const outputEl = document.getElementById('output');

let currentStatus = 'disconnected';
let activeAssistantBubble = null;
let hasShownAvailableTools = false;
let lastToolsSignature = '';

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
      messageInput.disabled = false;
      sendBtn.disabled = false;
      if (!hasShownAvailableTools) {
        fetchAvailableTools();
      }
      break;

    case 'connecting':
      statusTextEl.textContent = 'Connecting...';
      connectBtn.textContent = 'Cancel';
      connectBtn.className = 'btn-secondary';
      messageInput.disabled = true;
      sendBtn.disabled = true;
      break;

    case 'disconnected':
    default:
      statusTextEl.textContent = 'Disconnected';
      connectBtn.textContent = 'Connect';
      connectBtn.className = 'btn-primary';
      messageInput.disabled = true;
      sendBtn.disabled = true;
      hasShownAvailableTools = false;
      lastToolsSignature = '';
      break;
  }
}

/**
 * Create a chat message bubble
 */
function createBubble(role, text = '', isError = false) {
  const messageEl = document.createElement('div');
  messageEl.className = 'chat-message ' + role + (isError ? ' error' : '');

  const bubbleEl = document.createElement('div');
  bubbleEl.className = 'chat-bubble';
  bubbleEl.textContent = text;

  messageEl.appendChild(bubbleEl);
  outputEl.appendChild(messageEl);
  outputEl.scrollTop = outputEl.scrollHeight;

  return bubbleEl;
}

/**
 * Show a system status/error message
 */
function showOutput(text, isError = false) {
  createBubble('system', text, isError);
}

function humanizeToolName(name) {
  return name
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function formatToolDescription(description) {
  if (!description) {
    return 'No description available';
  }

  const withoutExtraInfo = description.split(/Additional Information:/i)[0];
  const normalized = withoutExtraInfo
    .replace(/\r/g, ' ')
    .replace(/\t/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return normalized || 'No description available';
}

function createToolsBubble(serverEntries) {
  const messageEl = document.createElement('div');
  messageEl.className = 'chat-message system';

  const bubbleEl = document.createElement('div');
  bubbleEl.className = 'chat-bubble tools-bubble';

  const titleEl = document.createElement('div');
  titleEl.className = 'tools-title';
  titleEl.textContent = 'Available MCP Tools';
  bubbleEl.appendChild(titleEl);

  for (const [server, names] of serverEntries) {
    const sectionEl = document.createElement('section');
    sectionEl.className = 'tools-server';

    const headerEl = document.createElement('div');
    headerEl.className = 'tools-server-header';

    const serverNameEl = document.createElement('div');
    serverNameEl.className = 'tools-server-name';
    serverNameEl.textContent = server;

    const serverCountEl = document.createElement('span');
    serverCountEl.className = 'tools-server-count';
    serverCountEl.textContent = `${names.length} tool${names.length === 1 ? '' : 's'}`;

    headerEl.appendChild(serverNameEl);
    headerEl.appendChild(serverCountEl);
    sectionEl.appendChild(headerEl);

    const listEl = document.createElement('div');
    listEl.className = 'tools-list';

    for (const tool of names) {
      const itemEl = document.createElement('div');
      itemEl.className = 'tool-item';

      const nameEl = document.createElement('div');
      nameEl.className = 'tool-name';
      nameEl.textContent = humanizeToolName(tool.name);

      const descriptionEl = document.createElement('div');
      descriptionEl.className = 'tool-description';
      descriptionEl.textContent = tool.description;

      itemEl.appendChild(nameEl);
      itemEl.appendChild(descriptionEl);
      listEl.appendChild(itemEl);
    }

    sectionEl.appendChild(listEl);
    bubbleEl.appendChild(sectionEl);
  }

  messageEl.appendChild(bubbleEl);
  outputEl.appendChild(messageEl);
  outputEl.scrollTop = outputEl.scrollHeight;
}

/**
 * Append a streamed assistant chunk
 */
function appendOutput(text) {
  if (!activeAssistantBubble) {
    activeAssistantBubble = createBubble('assistant');
  }

  const cleanedText = activeAssistantBubble.textContent.length === 0 && text.startsWith('Assistant: ')
    ? text.slice('Assistant: '.length)
    : text;

  activeAssistantBubble.textContent += cleanedText;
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
 * Fetch and display currently available MCP tools
 */
function renderAvailableTools(tools) {
  const toolsByServer = new Map();
  for (const tool of tools) {
    if (!tool || typeof tool.name !== 'string' || typeof tool.server !== 'string') {
      continue;
    }
    const description = typeof tool.description === 'string' && tool.description.trim()
      ? formatToolDescription(tool.description)
      : 'No description available';
    const serverTools = toolsByServer.get(tool.server) || [];
    serverTools.push({ name: tool.name, description });
    toolsByServer.set(tool.server, serverTools);
  }

  if (toolsByServer.size === 0) {
    return false;
  }

  const serverEntries = Array.from(toolsByServer.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([server, serverTools]) => {
      const uniqueTools = Array.from(
        new Map(serverTools.map((tool) => [tool.name, tool])).values()
      ).sort((a, b) => a.name.localeCompare(b.name));
      return [server, uniqueTools];
    });

  const signature = JSON.stringify(serverEntries);
  if (signature === lastToolsSignature) {
    return true;
  }

  createToolsBubble(serverEntries);
  hasShownAvailableTools = true;
  lastToolsSignature = signature;
  return true;
}

async function fetchAvailableTools() {
  try {
    const response = await chrome.runtime.sendMessage({ action: 'getAvailableTools' });
    if (!response.success || !Array.isArray(response.data)) {
      return;
    }

    if (response.data.length === 0) {
      showOutput('No MCP tools available yet. Agent is still starting.');
      return;
    }

    renderAvailableTools(response.data);
  } catch (err) {
    console.error('Failed to fetch available tools:', err);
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
 * Send message button handler
 */
sendBtn.addEventListener('click', async () => {
  const text = messageInput.value.trim();
  if (!text) return;

  createBubble('user', text);
  activeAssistantBubble = null;

  sendBtn.disabled = true;
  messageInput.disabled = true;

  try {
    const response = await chrome.runtime.sendMessage({
      action: 'sendMessage',
      text: text
    });

    if (response.success) {
      messageInput.value = '';
      activeAssistantBubble = createBubble('assistant');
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

  if (message.type === 'available-tools' && Array.isArray(message.data)) {
    renderAvailableTools(message.data);
  }
});

// Initialize
fetchStatus();
