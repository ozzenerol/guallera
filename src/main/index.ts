import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { app, BrowserWindow, screen } from 'electron'

// Ensure GUI-launched macOS/Linux Electron inherits Homebrew and user-local binaries.
if (process.platform !== 'win32') {
  const extra = ['/opt/homebrew/bin', '/usr/local/bin', join(homedir(), '.local', 'bin')]
  const existing = (process.env.PATH ?? '').split(':').filter(Boolean)
  process.env.PATH = [...extra, ...existing].filter((entry, idx, arr) => arr.indexOf(entry) === idx).join(':')
}
import { ensureDefaultState } from './bootstrap'
import { AgentLoop } from './agent/loop'
import { getDatabasePath, openDatabase } from './db/database'
import { createRepositories } from './db/repositories'
import { registerIpc } from './ipc'
import { McpManager } from './mcp/mcpManager'
import { RigManager } from './rigs/rigManager'
import { PtyManager } from './terminal/ptyManager'
import { ipcChannels } from './ipcChannels'

declare const MAIN_WINDOW_VITE_DEV_SERVER_URL: string | undefined

const db = openDatabase()
db.prepare("UPDATE tool_calls SET status = 'error', result_json = ? WHERE status = 'running'")
  .run(JSON.stringify({ content: 'Interrupted by app restart', success: false, error: 'Interrupted by app restart' }))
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

const mcpManager = new McpManager({
  onChange: () => agentLoop.invalidatePrefixes(),
})

const agentLoop = new AgentLoop({
  repositories,
  rigManager,
  mcpManager,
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

registerIpc({ repositories, sessionId, dbPath, rigManager, mcpManager, agent: agentLoop, ptyManager })
rigManager.start()
void mcpManager.start().catch((error: unknown) => {
  console.error('Failed to start MCP servers', error)
})
ensureDefaultState(repositories)

let mainWindow: BrowserWindow | null = null

function createWindow(): void {
  const workArea = screen.getPrimaryDisplay().workAreaSize
  const width = Math.max(960, Math.min(1680, Math.round(workArea.width * 0.88)))
  const height = Math.max(640, Math.min(980, Math.round(workArea.height * 0.88)))
  const window = new BrowserWindow({
    width,
    height,
    minWidth: 960,
    minHeight: 640,
    center: true,
    show: false,
    frame: false,
    title: 'Guallera',
    icon: join(__dirname, '../../build/icon.png'),
    backgroundColor: '#181818',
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
    if (process.platform === 'darwin') {
      app.dock?.setIcon(join(__dirname, '../../build/icon.png'))
    }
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
  mcpManager.dispose()
  rigManager.dispose()
  if (db.open) {
    db.close()
  }
})
