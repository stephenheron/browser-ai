import 'dotenv/config'
import { app, BrowserWindow, ipcMain, globalShortcut, session, dialog } from 'electron'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { exec } from 'child_process'
import { getAvailableTools, startAgent, sendMessage } from './agent.js'
import { getIPCServer, type ExtensionRequest, type ExtensionResponse } from './ipc-server.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.join(__dirname, '..')

let mainWindow: BrowserWindow | null = null

function bringMainWindowToFront(forceOnTop = false) {
  if (!mainWindow) {
    return
  }

  if (mainWindow.isMinimized()) {
    mainWindow.restore()
  }

  if (forceOnTop) {
    mainWindow.setAlwaysOnTop(true, 'pop-up-menu')
  }

  mainWindow.show()
  mainWindow.focus()
  mainWindow.moveTop()
  app.focus({ steal: true })
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 900,
    height: 700,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
    }
  })

  mainWindow.loadFile(path.join(__dirname, '../index.html'))
}

// Request tool permission from renderer UI
export function requestToolPermission(
  toolName: string,
  input: Record<string, unknown>
): Promise<{ allowed: boolean; always: boolean }> {
  return new Promise((resolve) => {
    if (!mainWindow) {
      resolve({ allowed: false, always: false })
      return
    }

    const wasAlwaysOnTop = mainWindow.isAlwaysOnTop()

    ipcMain.once('tool-permission-result', (_event, result) => {
      if (mainWindow && !wasAlwaysOnTop) {
        mainWindow.setAlwaysOnTop(false)
      }
      resolve(result)
    })

    bringMainWindowToFront(true)
    mainWindow.webContents.send('request-tool-permission', { toolName, input })
  })
}

// Open file picker for photos
export async function pickPhoto(): Promise<{ path: string; name: string; base64: string } | null> {
  if (!mainWindow) {
    return null
  }

  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Select a photo',
    filters: [
      { name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'gif', 'webp'] }
    ],
    properties: ['openFile']
  })

  if (result.canceled || result.filePaths.length === 0) {
    return null
  }

  const filePath = result.filePaths[0]
  const fileName = path.basename(filePath)
  const fileBuffer = fs.readFileSync(filePath)
  const base64 = fileBuffer.toString('base64')

  return { path: filePath, name: fileName, base64 }
}

// Get location from renderer's Geolocation API
export function getLocation(): Promise<{ lat: number; lng: number }> {
  return new Promise((resolve, reject) => {
    if (!mainWindow) {
      reject(new Error('No window available'))
      return
    }

    const timeout = setTimeout(() => {
      ipcMain.removeAllListeners('location-result')
      reject(new Error('Location request timed out'))
    }, 15000)

    ipcMain.once('location-result', (_event, result) => {
      clearTimeout(timeout)
      if (result.error) {
        reject(new Error(result.error))
      } else {
        resolve({ lat: result.lat, lng: result.lng })
      }
    })

    mainWindow.webContents.send('get-location')
  })
}

// IPC handlers
ipcMain.handle('start-agent', async () => {
  const ipcServer = getIPCServer()
  const log = (text: string) => {
    mainWindow?.webContents.send('agent-output', text)
    // Also broadcast to extension clients
    ipcServer.broadcastAgentOutput(text)
  }
  await startAgent(log, getLocation, requestToolPermission, pickPhoto)
  return 'started'
})

ipcMain.handle('send-message', async (_event, message: string) => {
  sendMessage(message)
  return 'sent'
})

app.whenReady().then(async () => {
  // Allow geolocation permission
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    if (permission === 'geolocation') {
      callback(true)
    } else {
      callback(false)
    }
  })

  // Initialize IPC server for Chrome extension communication
  const ipcServer = getIPCServer()
  try {
    await ipcServer.start()

    // Handle messages from extension
    ipcServer.onMessage((message: ExtensionRequest, respond: (response: ExtensionResponse) => void) => {
      if (message.type === 'agent-message' && message.payload?.text) {
        sendMessage(message.payload.text)
        respond({ requestId: message.requestId, success: true })
      } else if (message.type === 'get-tools') {
        respond({ requestId: message.requestId, success: true, data: getAvailableTools() })
      } else {
        respond({ requestId: message.requestId, success: false, error: 'Unknown message type' })
      }
    })
  } catch (err) {
    console.error('Failed to start IPC server:', err)
  }

  createWindow()

  // Cmd+R (Mac) / Ctrl+R (Win/Linux) to rebuild and reload
  globalShortcut.register('CommandOrControl+R', () => {
    console.log('Rebuilding TypeScript...')
    exec('npm run build', { cwd: projectRoot }, (error, stdout, stderr) => {
      if (error) {
        console.error('Build failed:', stderr)
      } else {
        console.log('Build complete, reloading...')
        mainWindow?.reload()
      }
    })
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
  // Clean up IPC server
  getIPCServer().stop()
})

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow()
  }
})
