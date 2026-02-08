import net from 'net'
import fs from 'fs'
import path from 'path'

const SOCKET_PATH = '/tmp/browser-ai.sock'

// Message types from extension
export interface ExtensionRequest {
  type: 'agent-message' | 'ping' | 'get-tools'
  payload?: { text: string }
  requestId: string
}

// Response types to extension
export interface ExtensionResponse {
  requestId: string
  success: boolean
  data?: unknown
  error?: string
}

// Push message types (no requestId - broadcast)
export interface PushMessage {
  type: 'agent-output' | 'agent-status' | 'tool-request'
  data: unknown
}

type MessageHandler = (message: ExtensionRequest, respond: (response: ExtensionResponse) => void) => void

export class IPCServer {
  private server: net.Server | null = null
  private clients: Set<net.Socket> = new Set()
  private messageHandler: MessageHandler | null = null

  start(): Promise<void> {
    return new Promise((resolve, reject) => {
      // Clean up existing socket file
      if (fs.existsSync(SOCKET_PATH)) {
        fs.unlinkSync(SOCKET_PATH)
      }

      this.server = net.createServer((socket) => {
        console.log('[IPC] Client connected')
        this.clients.add(socket)

        let buffer = ''

        socket.on('data', (data) => {
          buffer += data.toString()

          // Messages are newline-delimited JSON
          let newlineIndex: number
          while ((newlineIndex = buffer.indexOf('\n')) !== -1) {
            const line = buffer.slice(0, newlineIndex)
            buffer = buffer.slice(newlineIndex + 1)

            if (line.trim()) {
              try {
                const message = JSON.parse(line) as ExtensionRequest
                this.handleMessage(socket, message)
              } catch (err) {
                console.error('[IPC] Failed to parse message:', err)
              }
            }
          }
        })

        socket.on('close', () => {
          console.log('[IPC] Client disconnected')
          this.clients.delete(socket)
        })

        socket.on('error', (err) => {
          console.error('[IPC] Socket error:', err)
          this.clients.delete(socket)
        })
      })

      this.server.on('error', (err) => {
        console.error('[IPC] Server error:', err)
        reject(err)
      })

      this.server.listen(SOCKET_PATH, () => {
        console.log(`[IPC] Server listening on ${SOCKET_PATH}`)
        resolve()
      })
    })
  }

  private handleMessage(socket: net.Socket, message: ExtensionRequest): void {
    const respond = (response: ExtensionResponse) => {
      this.sendToClient(socket, response)
    }

    if (message.type === 'ping') {
      respond({ requestId: message.requestId, success: true, data: 'pong' })
      return
    }

    if (this.messageHandler) {
      this.messageHandler(message, respond)
    } else {
      respond({ requestId: message.requestId, success: false, error: 'No handler registered' })
    }
  }

  private sendToClient(socket: net.Socket, message: ExtensionResponse | PushMessage): void {
    if (!socket.destroyed) {
      socket.write(JSON.stringify(message) + '\n')
    }
  }

  onMessage(handler: MessageHandler): void {
    this.messageHandler = handler
  }

  // Broadcast a push message to all connected clients
  broadcast(message: PushMessage): void {
    const data = JSON.stringify(message) + '\n'
    for (const client of this.clients) {
      if (!client.destroyed) {
        client.write(data)
      }
    }
  }

  // Broadcast agent output to all connected extension clients
  broadcastAgentOutput(text: string): void {
    this.broadcast({ type: 'agent-output', data: text })
  }

  // Broadcast agent status change
  broadcastAgentStatus(status: 'thinking' | 'idle' | 'tool-use'): void {
    this.broadcast({ type: 'agent-status', data: status })
  }

  stop(): void {
    if (this.server) {
      // Close all client connections
      for (const client of this.clients) {
        client.destroy()
      }
      this.clients.clear()

      this.server.close()
      this.server = null

      // Clean up socket file
      if (fs.existsSync(SOCKET_PATH)) {
        fs.unlinkSync(SOCKET_PATH)
      }
      console.log('[IPC] Server stopped')
    }
  }

  get clientCount(): number {
    return this.clients.size
  }
}

// Singleton instance
let serverInstance: IPCServer | null = null

export function getIPCServer(): IPCServer {
  if (!serverInstance) {
    serverInstance = new IPCServer()
  }
  return serverInstance
}
