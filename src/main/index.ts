import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app, BrowserWindow, desktopCapturer, ipcMain, nativeImage, session } from 'electron'
import {
  DEFAULT_PHONE_MIC_STATUS,
  isPhoneMicDeviceId,
  PHONE_MIC_DEVICE_ID,
  type AskQuestionInput,
  type AudioChannel,
  type CreateInterviewSessionInput,
  type CreateKnowledgeBaseInput,
  type CreateKnowledgeDocumentInput,
  type CreateResumeInput,
  type DesktopEvent,
  type ExportSessionMarkdownInput,
  type ExtractHotwordsInput,
  type FloatingWindowBounds,
  type ImportDocumentOptions,
  type LlmConnectionTarget,
  type ManualSpeaker,
  type PhoneMicEvent,
  type QaStreamEvent,
  type TestOfflineCliInput,
  type TranscriptStreamEvent,
  type UpdateAppSettingsInput,
  type UpdateAsrConfigInput,
  type UpdateInterviewSessionInput,
  type UpdateKnowledgeBaseInput,
  type UpdateKnowledgeDocumentInput,
  type UpdateLlmConfigInput,
  type UpdateResumeInput,
  type VoiceprintDownloadProgress,
  type VoiceprintEnrollOptions,
  type WindowMode
} from '@shared/domain'
import { IPC_CHANNELS } from '@shared/ipc'
import { ElectronDesktopHost } from './adapters/electron-desktop-host'
import { LocalDocumentParser } from './adapters/local-document-parser'
import { OfflineCliRunner } from './adapters/offline-cli-runner'
import { OpenAiLlmClient } from './adapters/openai-llm-client'
import { PhoneMicServer } from './adapters/phone-mic-server'
import { RealtimeAsrProvider } from './adapters/realtime-asr-provider'
import { SherpaOnnxVoiceprintMatcher } from './adapters/sherpa-voiceprint-matcher'
import { createApplicationCore, type ApplicationCore } from './core/app-core'
import { decodeBundledSharePayload } from './core/share-config'

declare const __BUNDLED_SHARE_PAYLOAD__: string | undefined
declare const __REPLAY_LAB__: boolean

let core: ApplicationCore | null = null
let phoneMicServer: PhoneMicServer | null = null
let labVoiceprintMatcher: SherpaOnnxVoiceprintMatcher | null = null
let pcmMirrorEnabled = false
let previousMicDeviceId = ''
let isQuitting = false
let unsubscribeQaStream: (() => void) | null = null
let unsubscribeTranscriptStream: (() => void) | null = null
let unsubscribeDesktopEvent: (() => void) | null = null
const desktopHost = new ElectronDesktopHost()
const llmClient = new OpenAiLlmClient()
const offlineLlmRunner = new OfflineCliRunner()
const asrProvider = new RealtimeAsrProvider()
const documentParser = new LocalDocumentParser()

function resolveAppIcon(): Electron.NativeImage | undefined {
  const candidates = [
    join(app.getAppPath(), 'build', 'icon.png'),
    join(process.resourcesPath, 'icon.png')
  ]
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue
    const image = nativeImage.createFromPath(candidate)
    if (!image.isEmpty()) return image
  }
  return undefined
}

function preserveLegacyUserDataPath(): void {
  const currentUserData = app.getPath('userData')
  const currentDb = join(currentUserData, 'interview-assist.db')
  if (existsSync(currentDb)) return
  for (const legacyName of ['Interview Assistant', 'interview-assist']) {
    const legacyUserData = join(app.getPath('appData'), legacyName)
    if (legacyUserData !== currentUserData && existsSync(join(legacyUserData, 'interview-assist.db'))) {
      app.setPath('userData', legacyUserData)
      return
    }
  }
}

preserveLegacyUserDataPath()

function broadcastQaStreamEvent(event: QaStreamEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.QA_STREAM_EVENT, event)
    }
  }
}

function broadcastTranscriptStreamEvent(event: TranscriptStreamEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.TRANSCRIPT_STREAM_EVENT, event)
    }
  }
}

function broadcastDesktopEvent(event: DesktopEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.DESKTOP_EVENT, event)
    }
  }
}

function broadcastVoiceprintDownloadProgress(progress: VoiceprintDownloadProgress): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.VOICEPRINT_DOWNLOAD_PROGRESS, progress)
    }
  }
}

function broadcastPhoneMicEvent(event: PhoneMicEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.PHONE_MIC_EVENT, event)
    }
  }
}

function broadcastPhoneMicPcm(pcmData: Uint8Array): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.PHONE_MIC_PCM, pcmData)
    }
  }
}

function configureSystemAudioLoopback(): void {
  session.defaultSession.setDisplayMediaRequestHandler((_request, callback) => {
    desktopCapturer
      .getSources({ types: ['screen'] })
      .then((sources) => {
        if (sources.length > 0) {
          callback({ video: sources[0], audio: 'loopback' })
        } else {
          callback({})
        }
      })
      .catch(() => {
        callback({})
      })
  })
}

function registerIpcHandlers(appCore: ApplicationCore): void {
  ipcMain.handle(IPC_CHANNELS.SETTINGS_GET, () => appCore.getSettings())
  ipcMain.handle(IPC_CHANNELS.SETTINGS_UPDATE, (_event, patch: UpdateAppSettingsInput) =>
    appCore.updateSettings(patch)
  )
  ipcMain.handle(IPC_CHANNELS.DESKTOP_GET_STATE, () => appCore.getDesktopWindowState())
  ipcMain.handle(
    IPC_CHANNELS.DESKTOP_SET_WINDOW_MODE,
    (_event, mode: WindowMode, sessionId?: string) => appCore.setWindowMode(mode, sessionId)
  )
  ipcMain.handle(IPC_CHANNELS.DESKTOP_SET_ACTIVE_SESSION, (_event, sessionId: string | null) =>
    appCore.setActiveSession(sessionId)
  )
  ipcMain.handle(IPC_CHANNELS.DESKTOP_SET_FLOATING_CLICK_THROUGH, (_event, enabled: boolean) =>
    appCore.setFloatingClickThrough(enabled)
  )
  ipcMain.handle(IPC_CHANNELS.DESKTOP_TRIGGER_SCREENSHOT_QA, (_event, sessionId?: string) =>
    appCore.triggerScreenshotQa(sessionId)
  )
  ipcMain.on(IPC_CHANNELS.DESKTOP_RESIZE_FLOATING_HEIGHT, (_event, height: number) => {
    desktopHost.setFloatingContentHeight(height)
  })
  ipcMain.handle(IPC_CHANNELS.LLM_CONFIG_GET, () => appCore.getLlmConfig())
  ipcMain.handle(IPC_CHANNELS.LLM_CONFIG_UPDATE, (_event, input: UpdateLlmConfigInput) =>
    appCore.updateLlmConfig(input)
  )
  ipcMain.handle(
    IPC_CHANNELS.LLM_TEST_CONNECTION,
    (_event, override?: UpdateLlmConfigInput, target?: LlmConnectionTarget) =>
      appCore.testLlmConnection(override, target)
  )
  ipcMain.handle(IPC_CHANNELS.LLM_TEST_OFFLINE_CLI, (_event, input: TestOfflineCliInput) =>
    appCore.testOfflineCli(input)
  )
  ipcMain.handle(IPC_CHANNELS.ASR_CONFIG_GET, () => appCore.getAsrConfig())
  ipcMain.handle(IPC_CHANNELS.ASR_CONFIG_UPDATE, (_event, input: UpdateAsrConfigInput) =>
    appCore.updateAsrConfig(input)
  )
  ipcMain.handle(IPC_CHANNELS.ASR_TEST_CONNECTION, (_event, override?: UpdateAsrConfigInput) =>
    appCore.testAsrConnection(override)
  )
  ipcMain.handle(IPC_CHANNELS.AUDIO_START_CAPTURE, (_event, sessionId: string) =>
    appCore.startAudioCapture(sessionId)
  )
  ipcMain.handle(IPC_CHANNELS.AUDIO_STOP_CAPTURE, () => appCore.stopAudioCapture())
  ipcMain.handle(IPC_CHANNELS.AUDIO_GET_STATUS, () => appCore.getAudioCaptureStatus())
  ipcMain.on(
    IPC_CHANNELS.AUDIO_PUSH_PCM,
    (_event, channel: AudioChannel, pcmData: Uint8Array, sampleSeq?: number) => {
      if (channel === 'mic' && isPhoneMicDeviceId(appCore.getSettings().micDeviceId)) {
        return
      }
      appCore.pushAudioPcm(channel, pcmData, sampleSeq)
    }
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
  ipcMain.handle(
    IPC_CHANNELS.SESSIONS_EXPORT_MARKDOWN,
    (_event, input: ExportSessionMarkdownInput) => appCore.exportSessionMarkdown(input)
  )
  ipcMain.handle(IPC_CHANNELS.QA_ASK, (_event, input: AskQuestionInput) =>
    appCore.askQuestion(input)
  )
  ipcMain.handle(IPC_CHANNELS.QA_QUICK_ANSWER, (_event, sessionId: string) =>
    appCore.quickAnswer(sessionId)
  )
  ipcMain.handle(
    IPC_CHANNELS.QA_DELETE_RECORD,
    (_event, sessionId: string, qaRecordId: string) => appCore.deleteQaRecord(sessionId, qaRecordId)
  )
  ipcMain.handle(
    IPC_CHANNELS.TRANSCRIPT_DELETE_SEGMENT,
    (_event, sessionId: string, segmentId: string) =>
      appCore.deleteTranscriptSegment(sessionId, segmentId)
  )
  ipcMain.handle(
    IPC_CHANNELS.TRANSCRIPT_UPDATE_SPEAKER,
    (_event, sessionId: string, segmentId: string, speaker: ManualSpeaker) =>
      appCore.updateTranscriptSegmentSpeaker(sessionId, segmentId, speaker)
  )
  ipcMain.handle(IPC_CHANNELS.QA_GET_ACTIVE_STREAM, () => appCore.getActiveQaStream())
  ipcMain.handle(IPC_CHANNELS.QA_READ_IMAGE_DATA_URL, (_event, imagePath: string) =>
    appCore.readQaImageDataUrl(imagePath)
  )
  ipcMain.handle(
    IPC_CHANNELS.DIALOG_PICK_DOCUMENT_FILES,
    (_event, options?: { title?: string; multi?: boolean }) =>
      desktopHost.pickDocumentFiles(options)
  )
  ipcMain.handle(IPC_CHANNELS.DOCUMENTS_INSPECT_FILE, (_event, filePath: string) =>
    appCore.inspectDocumentFile(filePath)
  )
  ipcMain.handle(IPC_CHANNELS.RESUMES_LIST, () => appCore.listResumes())
  ipcMain.handle(IPC_CHANNELS.RESUMES_CREATE, (_event, input: CreateResumeInput) =>
    appCore.createResume(input)
  )
  ipcMain.handle(
    IPC_CHANNELS.RESUMES_IMPORT_FILE,
    (_event, filePath: string, options?: ImportDocumentOptions) =>
      appCore.importResumeFile(filePath, options)
  )
  ipcMain.handle(IPC_CHANNELS.RESUMES_UPDATE, (_event, id: string, input: UpdateResumeInput) =>
    appCore.updateResume(id, input)
  )
  ipcMain.handle(IPC_CHANNELS.RESUMES_DELETE, (_event, id: string) => appCore.deleteResume(id))
  ipcMain.handle(IPC_CHANNELS.KBS_LIST, () => appCore.listKnowledgeBases())
  ipcMain.handle(IPC_CHANNELS.KBS_CREATE, (_event, input: CreateKnowledgeBaseInput) =>
    appCore.createKnowledgeBase(input)
  )
  ipcMain.handle(
    IPC_CHANNELS.KBS_UPDATE,
    (_event, id: string, input: UpdateKnowledgeBaseInput) => appCore.updateKnowledgeBase(id, input)
  )
  ipcMain.handle(IPC_CHANNELS.KBS_DELETE, (_event, id: string) => appCore.deleteKnowledgeBase(id))
  ipcMain.handle(IPC_CHANNELS.KB_DOCS_LIST, (_event, kbId: string) =>
    appCore.listKnowledgeDocuments(kbId)
  )
  ipcMain.handle(IPC_CHANNELS.KB_DOCS_CREATE, (_event, input: CreateKnowledgeDocumentInput) =>
    appCore.createKnowledgeDocument(input)
  )
  ipcMain.handle(
    IPC_CHANNELS.KB_DOCS_IMPORT_FILE,
    (_event, kbId: string, filePath: string, options?: ImportDocumentOptions) =>
      appCore.importKnowledgeDocumentFile(kbId, filePath, options)
  )
  ipcMain.handle(
    IPC_CHANNELS.KB_DOCS_UPDATE,
    (_event, id: string, input: UpdateKnowledgeDocumentInput) =>
      appCore.updateKnowledgeDocument(id, input)
  )
  ipcMain.handle(IPC_CHANNELS.KB_DOCS_DELETE, (_event, id: string) =>
    appCore.deleteKnowledgeDocument(id)
  )
  ipcMain.handle(IPC_CHANNELS.KB_DOCS_ENRICH, (_event, id: string) =>
    appCore.enrichKnowledgeDocument(id)
  )
  ipcMain.handle(IPC_CHANNELS.HOTWORDS_EXTRACT, (_event, input: ExtractHotwordsInput) =>
    appCore.extractHotwords(input)
  )
  ipcMain.handle(IPC_CHANNELS.DIALOG_PICK_VOICEPRINT_MODEL_FILE, () =>
    desktopHost.pickVoiceprintModelFile()
  )
  ipcMain.handle(IPC_CHANNELS.VOICEPRINT_GET_PROFILE, () => appCore.getVoiceprintProfile())
  ipcMain.handle(
    IPC_CHANNELS.VOICEPRINT_ENROLL,
    (_event, pcmData: Uint8Array, options?: VoiceprintEnrollOptions) =>
      appCore.enrollVoiceprint(pcmData, options)
  )
  ipcMain.handle(IPC_CHANNELS.VOICEPRINT_SELECT, (_event, profileId: string) =>
    appCore.selectVoiceprint(profileId)
  )
  ipcMain.handle(IPC_CHANNELS.VOICEPRINT_DELETE, (_event, profileId?: string) =>
    appCore.deleteVoiceprint(profileId)
  )
  ipcMain.handle(
    IPC_CHANNELS.VOICEPRINT_UPDATE_THRESHOLD,
    (_event, threshold: number, profileId?: string) =>
      appCore.updateVoiceprintThreshold(threshold, profileId)
  )
  ipcMain.handle(IPC_CHANNELS.VOICEPRINT_VERIFY, (_event, pcmData: Uint8Array) =>
    appCore.verifyVoiceprint(pcmData)
  )
  ipcMain.handle(IPC_CHANNELS.VOICEPRINT_IMPORT_MODEL, (_event, filePath: string) =>
    appCore.importVoiceprintModel(filePath)
  )
  ipcMain.handle(IPC_CHANNELS.VOICEPRINT_DOWNLOAD_MODEL, () =>
    appCore.downloadVoiceprintModel(broadcastVoiceprintDownloadProgress)
  )
  ipcMain.handle(IPC_CHANNELS.VOICEPRINT_DELETE_MODEL, () => appCore.deleteVoiceprintModel())
  ipcMain.handle(
    IPC_CHANNELS.PHONE_MIC_GET_STATUS,
    () => phoneMicServer?.getStatus() ?? { ...DEFAULT_PHONE_MIC_STATUS }
  )
  ipcMain.handle(IPC_CHANNELS.PHONE_MIC_SELECT_ADDRESS, (_event, address: string) =>
    phoneMicServer ? phoneMicServer.selectAddress(address) : { ...DEFAULT_PHONE_MIC_STATUS }
  )
  ipcMain.handle(IPC_CHANNELS.PHONE_MIC_REFRESH_NETWORKS, () =>
    phoneMicServer ? phoneMicServer.refreshNetworks() : { ...DEFAULT_PHONE_MIC_STATUS }
  )
  ipcMain.handle(IPC_CHANNELS.PHONE_MIC_RESET_TOKEN, () =>
    phoneMicServer ? phoneMicServer.resetToken() : { ...DEFAULT_PHONE_MIC_STATUS }
  )
  ipcMain.handle(IPC_CHANNELS.PHONE_MIC_DISCONNECT_CLIENT, () =>
    phoneMicServer ? phoneMicServer.disconnectClient() : { ...DEFAULT_PHONE_MIC_STATUS }
  )
  ipcMain.on(IPC_CHANNELS.PHONE_MIC_SET_PCM_MIRROR, (_event, enabled: boolean) => {
    pcmMirrorEnabled = Boolean(enabled)
  })
}

function createFloatingWindow(options: {
  bounds: FloatingWindowBounds
  opacity: number
  contentProtectionEnabled: boolean
}): BrowserWindow {
  const isDarkTheme = core?.getSettings().theme === 'dark'
  const window = new BrowserWindow({
    x: options.bounds.x,
    y: options.bounds.y,
    width: options.bounds.width,
    height: options.bounds.height,
    minWidth: 440,
    minHeight: 180,
    frame: false,
    transparent: false,
    roundedCorners: true,
    resizable: true,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    hasShadow: true,
    autoHideMenuBar: true,
    title: '',
    backgroundColor: isDarkTheme ? '#141416' : '#ffffff',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  })

  window.setMenu(null)
  window.setMenuBarVisibility(false)
  window.on('page-title-updated', (event) => {
    event.preventDefault()
  })
  window.setContentProtection(options.contentProtectionEnabled)
  window.setOpacity(options.opacity)
  window.setAlwaysOnTop(true, 'screen-saver')

  window.on('close', (event) => {
    if (!isQuitting && core) {
      event.preventDefault()
      core.setWindowMode('main')
    }
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) {
    const targetUrl = new URL(devUrl)
    targetUrl.searchParams.set('window', 'floating')
    void window.loadURL(targetUrl.toString())
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'), {
      query: { window: 'floating' }
    })
  }

  return window
}

function createMainWindow(theme: 'light' | 'dark'): BrowserWindow {
  const window = new BrowserWindow({
    width: 1220,
    height: 780,
    minWidth: 960,
    minHeight: 620,
    show: false,
    autoHideMenuBar: true,
    title: '面试助手',
    icon: resolveAppIcon(),
    backgroundColor: theme === 'dark' ? '#0e0e10' : '#f4f4f5',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  })

  desktopHost.attachMainWindow(window)

  window.on('ready-to-show', () => {
    window.show()
    window.focus()
  })

  window.on('closed', () => {
    desktopHost.attachMainWindow(null)
    desktopHost.destroyFloatingWindow()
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
  configureSystemAudioLoopback()
  desktopHost.setFloatingWindowFactory(createFloatingWindow)

  const dbPath = join(app.getPath('userData'), 'interview-assist.db')
  const voiceprintMatcher = new SherpaOnnxVoiceprintMatcher({
    modelsDir: join(app.getPath('userData'), 'models', 'voiceprint')
  })
  const isDevMode = Boolean(process.env['ELECTRON_RENDERER_URL'])
  const bundledShareConfig = decodeBundledSharePayload(
    typeof __BUNDLED_SHARE_PAYLOAD__ === 'string' ? __BUNDLED_SHARE_PAYLOAD__ : undefined
  )
  core = createApplicationCore({
    dbPath,
    llmDebugLogDir: isDevMode ? join(process.cwd(), 'logs', 'llm') : undefined,
    bundledShareConfig,
    ports: { desktopHost, llmClient, offlineLlmRunner, asrProvider, documentParser, voiceprintMatcher }
  })

  phoneMicServer = new PhoneMicServer({
    storageDir: app.getPath('userData'),
    onStatusChange: (status) => {
      broadcastPhoneMicEvent({ type: 'status', status })
    },
    onLevel: (level) => {
      broadcastPhoneMicEvent({ type: 'level', level })
    },
    onPcm: (pcm, _level, sampleSeq) => {
      if (
        core &&
        isPhoneMicDeviceId(core.getSettings().micDeviceId) &&
        core.getAudioCaptureStatus().active
      ) {
        core.pushAudioPcm('mic', pcm, sampleSeq)
      }
      if (pcmMirrorEnabled) {
        broadcastPhoneMicPcm(pcm)
      }
    },
    onStreamingStarted: () => {
      if (!core) return
      const currentMicDeviceId = core.getSettings().micDeviceId
      if (!isPhoneMicDeviceId(currentMicDeviceId)) {
        previousMicDeviceId = currentMicDeviceId
        core.updateSettings({ micDeviceId: PHONE_MIC_DEVICE_ID })
        broadcastPhoneMicEvent({
          type: 'notice',
          kind: 'autoSwitched',
          message: '手机麦克风已连接，已自动切换为手机收音'
        })
      }
    },
    onClientDisconnected: () => {
      if (!core) return
      if (isPhoneMicDeviceId(core.getSettings().micDeviceId)) {
        const restoreDeviceId = isPhoneMicDeviceId(previousMicDeviceId) ? '' : previousMicDeviceId
        core.updateSettings({ micDeviceId: restoreDeviceId })
        broadcastPhoneMicEvent({
          type: 'notice',
          kind: 'disconnectedFallback',
          message: core.getAudioCaptureStatus().active
            ? '手机麦克风已断开，已切回本机默认麦克风，请检查收音或重新连接'
            : '手机麦克风已断开，已切回本机默认麦克风'
        })
      }
    }
  })
  void phoneMicServer.start()

  registerIpcHandlers(core)
  unsubscribeQaStream = core.onQaStreamEvent(broadcastQaStreamEvent)
  unsubscribeTranscriptStream = core.onTranscriptStreamEvent(broadcastTranscriptStreamEvent)
  unsubscribeDesktopEvent = core.onDesktopEvent(broadcastDesktopEvent)
  if (__REPLAY_LAB__ && isDevMode && !app.isPackaged) {
    void import('./lab/ipc').then(({ registerLab }) => {
      labVoiceprintMatcher = new SherpaOnnxVoiceprintMatcher({
        modelsDir: join(app.getPath('userData'), 'models', 'voiceprint')
      })
      registerLab(labVoiceprintMatcher, asrProvider)
      createMainWindow(core!.getSettings().theme)
    })
  } else {
    createMainWindow(core.getSettings().theme)
  }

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
  isQuitting = true
  void phoneMicServer?.stop()
  phoneMicServer = null
  unsubscribeQaStream?.()
  unsubscribeQaStream = null
  unsubscribeTranscriptStream?.()
  unsubscribeTranscriptStream = null
  unsubscribeDesktopEvent?.()
  unsubscribeDesktopEvent = null
  desktopHost.destroyFloatingWindow()
  labVoiceprintMatcher?.close()
  labVoiceprintMatcher = null
  core?.close()
  core = null
})
