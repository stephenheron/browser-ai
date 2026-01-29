#!/usr/bin/env node
/**
 * Native Messaging Host for Browser-AI
 *
 * This script bridges Chrome extension to the running Electron app via Unix socket.
 * Chrome launches this as a child process and communicates via stdin/stdout
 * using length-prefixed JSON messages.
 */

const net = require('net');
const fs = require('fs');

const SOCKET_PATH = '/tmp/browser-ai.sock';
const DEBUG_LOG = '/tmp/browser-ai-host.log';

// Debug logging
function debug(msg) {
  const timestamp = new Date().toISOString();
  fs.appendFileSync(DEBUG_LOG, `[${timestamp}] ${msg}\n`);
}

debug('=== Native host starting ===');

// Write a length-prefixed message to stdout
function writeMessage(message) {
  const json = JSON.stringify(message);
  const buffer = Buffer.from(json, 'utf8');
  const length = Buffer.alloc(4);
  length.writeUInt32LE(buffer.length, 0);

  process.stdout.write(length);
  process.stdout.write(buffer);
  debug(`Sent to Chrome: ${json}`);
}

// Send an error response
function sendError(error) {
  debug(`Error: ${error}`);
  writeMessage({ success: false, error });
}

// Main connection logic
let socket = null;
let socketBuffer = '';

function connectToElectron() {
  return new Promise((resolve, reject) => {
    debug(`Connecting to ${SOCKET_PATH}`);

    socket = net.createConnection(SOCKET_PATH, () => {
      debug('Connected to Electron');
      resolve();
    });

    socket.on('error', (err) => {
      debug(`Socket error: ${err.message}`);
      reject(err);
    });

    socket.on('close', () => {
      debug('Socket closed by Electron');
      process.exit(0);
    });

    // Handle incoming messages from Electron (push messages)
    socket.on('data', (data) => {
      socketBuffer += data.toString();
      debug(`Received from Electron: ${data.toString()}`);

      let newlineIndex;
      while ((newlineIndex = socketBuffer.indexOf('\n')) !== -1) {
        const line = socketBuffer.slice(0, newlineIndex);
        socketBuffer = socketBuffer.slice(newlineIndex + 1);

        if (line.trim()) {
          try {
            const message = JSON.parse(line);
            writeMessage(message);
          } catch (err) {
            debug(`Parse error: ${err.message}`);
          }
        }
      }
    });
  });
}

function forwardToElectron(message) {
  if (!socket || socket.destroyed) {
    sendError('Not connected to Electron app');
    return;
  }

  const json = JSON.stringify(message) + '\n';
  debug(`Sending to Electron: ${json.trim()}`);
  socket.write(json);
}

// Read messages from Chrome using data event (simpler approach)
let inputBuffer = Buffer.alloc(0);

function processInputBuffer() {
  // Need at least 4 bytes for length
  if (inputBuffer.length < 4) {
    return;
  }

  const messageLength = inputBuffer.readUInt32LE(0);
  debug(`Message length: ${messageLength}`);

  if (messageLength === 0) {
    debug('Zero length message, exiting');
    process.exit(0);
  }

  // Need full message
  if (inputBuffer.length < 4 + messageLength) {
    debug(`Waiting for more data: have ${inputBuffer.length}, need ${4 + messageLength}`);
    return;
  }

  // Extract message
  const messageBuffer = inputBuffer.slice(4, 4 + messageLength);
  inputBuffer = inputBuffer.slice(4 + messageLength);

  try {
    const message = JSON.parse(messageBuffer.toString('utf8'));
    debug(`Received from Chrome: ${JSON.stringify(message)}`);
    forwardToElectron(message);
  } catch (err) {
    debug(`Failed to parse message: ${err.message}`);
    sendError('Failed to parse message: ' + err.message);
  }

  // Process any remaining messages
  processInputBuffer();
}

// Main entry point
async function main() {
  try {
    await connectToElectron();

    // Send initial connection success
    writeMessage({ type: 'connected', success: true });

    // Set up stdin handling
    process.stdin.on('data', (chunk) => {
      debug(`stdin data: ${chunk.length} bytes`);
      inputBuffer = Buffer.concat([inputBuffer, chunk]);
      processInputBuffer();
    });

    process.stdin.on('end', () => {
      debug('stdin ended');
      if (socket) {
        socket.destroy();
      }
      process.exit(0);
    });

    process.stdin.on('error', (err) => {
      debug(`stdin error: ${err.message}`);
    });

    debug('Ready to receive messages from Chrome');

  } catch (err) {
    sendError('Failed to connect to Browser-AI app. Is it running? Error: ' + err.message);
    process.exit(1);
  }
}

// Handle uncaught errors
process.on('uncaughtException', (err) => {
  debug(`Uncaught exception: ${err.message}\n${err.stack}`);
  process.exit(1);
});

process.on('unhandledRejection', (reason) => {
  debug(`Unhandled rejection: ${reason}`);
  process.exit(1);
});

main();
