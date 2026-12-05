import { join } from 'node:path'
import { app, BrowserWindow, ipcMain } from 'electron'
import type {
  CreateInterviewSessionInput,
  UpdateAppSettingsInput,
  UpdateInterviewSessionInput
} from '@shared/domain'
import { IPC_CHANNELS } from '@shared/ipc'
import { ElectronDesktopHost } from './adapters/electron-desktop-host'
import { createApplicationCore, type ApplicationCore } from './core/app-core'

let core: ApplicationCore | null = null
const desktopHost = new ElectronDesktopHost()

function registerIpcHandlers(appCore: ApplicationCore): void {
  ipcMain.handle(IPC_CHANNELS.SETTINGS_GET, () => appCore.getSettings())
  ipcMain.handle(IPC_CHANNELS.SETTINGS_UPDATE, (_event, patch: UpdateAppSettingsInput) =>
    appCore.updateSettings(patch)
  )
  ipcMain.handle(IPC_CHANNELS.SESSIONS_LIST, () => appCore.listSessions())
  ipcMain.handle(IPC_CHANNELS.SESSIONS_GET, (_event, id: string) => appCore.getSessionDetail(id))
  ipcMain.handle(IPC_CHANNELS.SESSIONS_CREATE, (_event, input?: CreateInterviewSessionInput) =>
    appCore.createSession(input)
  )
  ipcMain.handle(
    IPC_CHANNELS.SESSIONS_UPDATE,
    (_event, id: string, input: UpdateInterviewSessionInput) => appCore.updateSession(id, input)
  )
  ipcMain.handle(IPC_CHANNELS.SESSIONS_END, (_event, id: string) => appCore.endSession(id))
  ipcMain.handle(IPC_CHANNELS.SESSIONS_RESUME, (_event, id: string) => appCore.resumeSession(id))
  ipcMain.handle(IPC_CHANNELS.SESSIONS_DELETE, (_event, id: string) => appCore.deleteSession(id))
}

function createMainWindow(theme: 'light' | 'dark'): BrowserWindow {
  const window = new BrowserWindow({
    width: 1220,
    height: 780,
    minWidth: 960,
    minHeight: 620,
    show: false,
    autoHideMenuBar: true,
    title: 'Interview Assist',
    backgroundColor: theme === 'dark' ? '#12161d' : '#f8f7f4',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  desktopHost.attachMainWindow(window)

  window.on('ready-to-show', () => {
    window.show()
  })

  window.on('closed', () => {
    desktopHost.attachMainWindow(null)
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) {
    void window.loadURL(devUrl)
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return window
}

app.whenReady().then(() => {
  const dbPath = join(app.getPath('userData'), 'interview-assist.db')
  core = createApplicationCore({
    dbPath,
    ports: { desktopHost }
  })

  registerIpcHandlers(core)
  createMainWindow(core.getSettings().theme)

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow(core?.getSettings().theme ?? 'light')
    }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('before-quit', () => {
  core?.close()
  core = null
})
