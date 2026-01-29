import 'dotenv/config'
import { app, BrowserWindow, ipcMain, globalShortcut, session, dialog } from 'electron'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { exec } from 'child_process'
import { startAgent, sendMessage } from './agent.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.join(__dirname, '..')

let mainWindow: BrowserWindow | null = null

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

    ipcMain.once('tool-permission-result', (_event, result) => {
      resolve(result)
    })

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
  const log = (text: string) => {
    mainWindow?.webContents.send('agent-output', text)
  }
  await startAgent(log, getLocation, requestToolPermission, pickPhoto)
  return 'started'
})

ipcMain.handle('send-message', async (_event, message: string) => {
  sendMessage(message)
  return 'sent'
})

app.whenReady().then(() => {
  // Allow geolocation permission
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    if (permission === 'geolocation') {
      callback(true)
    } else {
      callback(false)
    }
  })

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
})

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow()
  }
})
