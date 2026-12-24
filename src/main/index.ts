import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { app, BrowserWindow } from 'electron'
import { ensureDefaultState } from './bootstrap'
import { AgentLoop } from './agent/loop'
import { getDatabasePath, openDatabase } from './db/database'
import { createRepositories } from './db/repositories'
import { registerIpc } from './ipc'
import { RigManager } from './rigs/rigManager'
import { PtyManager } from './terminal/ptyManager'
import { ipcChannels } from './ipcChannels'

declare const MAIN_WINDOW_VITE_DEV_SERVER_URL: string | undefined

const db = openDatabase()
app.setName('guallera')
if (process.platform === 'linux') {
  const linuxApp = app as unknown as { setDesktopName?: (name: string) => void }
  linuxApp.setDesktopName?.('guallera.desktop')
}
const repositories = createRepositories(db)
const sessionId = randomUUID()
const dbPath = getDatabasePath()
const rigManager = new RigManager({
  onSnapshot: (snapshot) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send(ipcChannels.rigs.snapshot, snapshot)
    }
  },
})

const agentLoop = new AgentLoop({
  repositories,
  rigManager,
  onEvent: (event) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send(ipcChannels.agent.event, event)
    }
  },
})

const ptyManager = new PtyManager({
  onData: (id, data) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send(ipcChannels.terminal.data, { id, data })
    }
  },
  onExit: (id, exitCode) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send(ipcChannels.terminal.exit, { id, exitCode })
    }
  },
})

registerIpc({ repositories, sessionId, dbPath, rigManager, agent: agentLoop, ptyManager })
rigManager.start()
ensureDefaultState(repositories)

let mainWindow: BrowserWindow | null = null

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1280,
    height: 720,
    minWidth: 960,
    minHeight: 640,
    show: false,
    frame: false,
    title: 'Guallera',
    icon: join(__dirname, '../../build/icon.png'),
    backgroundColor: '#0F1115',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  })
  mainWindow = window

  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.on('focus', () => rigManager.setFocused(true))
  window.on('blur', () => rigManager.setFocused(false))
  window.once('ready-to-show', () => window.show())
  window.on('closed', () => {
    if (mainWindow === window) {
      mainWindow = null
    }
  })

  void loadRenderer(window).catch((error: unknown) => {
    console.error('Failed to load the Guallera renderer', error)
  })
}

async function loadRenderer(window: BrowserWindow): Promise<void> {
  const legacyDevServerUrl =
    typeof MAIN_WINDOW_VITE_DEV_SERVER_URL === 'string'
      ? MAIN_WINDOW_VITE_DEV_SERVER_URL
      : undefined
  const rendererUrl = process.env.ELECTRON_RENDERER_URL ?? legacyDevServerUrl
  if (rendererUrl) {
    await window.loadURL(rendererUrl)
  } else {
    await window.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady()
  .then(() => {
    createWindow()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow()
      }
    })
  })
  .catch((error: unknown) => {
    console.error('Failed to start Guallera', error)
    app.quit()
  })

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('will-quit', () => {
  ptyManager.disposeAll()
  agentLoop.dispose()
  rigManager.dispose()
  if (db.open) {
    db.close()
  }
})
