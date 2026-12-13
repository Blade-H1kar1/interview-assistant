import { create } from 'zustand'
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_ASR_CONFIG,
  DEFAULT_AUDIO_CAPTURE_STATUS,
  DEFAULT_DESKTOP_WINDOW_STATE,
  DEFAULT_LLM_CONFIG,
  DEFAULT_PHONE_MIC_STATUS,
  DEFAULT_VOICEPRINT_PROFILE_SUMMARY,
  type AppSettings,
  type AskQuestionInput,
  type AsrConfigSummary,
  type AsrConnectionTestResult,
  type AudioCaptureStatus,
  type AudioChannel,
  type CreateInterviewSessionInput,
  type CreateKnowledgeBaseInput,
  type CreateKnowledgeDocumentInput,
  type CreateResumeInput,
  type DesktopEvent,
  type DesktopWindowState,
  type DocumentFileInspection,
  type ExportSessionMarkdownInput,
  type ExportSessionMarkdownResult,
  type HotwordExtractTargetType,
  type ImportDocumentOptions,
  type InterviewSession,
  type InterviewSessionDetail,
  type KnowledgeBase,
  type KnowledgeDocument,
  type LlmConfigSummary,
  type LlmConnectionTarget,
  type LlmConnectionTestResult,
  type ManualSpeaker,
  type NavSection,
  type OfflineCliTestResult,
  type PhoneMicEvent,
  type PhoneMicNoticeKind,
  type PhoneMicStatus,
  type QaStreamEvent,
  type Resume,
  type Speaker,
  type StreamingQaSnapshot,
  type TestOfflineCliInput,
  type TranscriptStreamEvent,
  type TurnPhase,
  type UpdateAppSettingsInput,
  type UpdateAsrConfigInput,
  type UpdateInterviewSessionInput,
  type UpdateKnowledgeBaseInput,
  type UpdateKnowledgeDocumentInput,
  type UpdateLlmConfigInput,
  type UpdateResumeInput,
  type VoiceprintDownloadProgress,
  type VoiceprintEnrollOptions,
  type VoiceprintMatchResult,
  type VoiceprintProfileSummary,
  type WindowMode
} from '@shared/domain'
import { rendererAudioCapture, type AudioLevels } from '@renderer/lib/audio-capture'

const ZERO_AUDIO_LEVELS: AudioLevels = { system: 0, mic: 0 }

export function isFloatingOverlayWindow(): boolean {
  if (typeof window === 'undefined') return false
  return new URLSearchParams(window.location.search).get('window') === 'floating'
}

async function syncMainWindowAudioCapture(
  status: AudioCaptureStatus,
  micDeviceId: string,
  onLevel?: (levels: AudioLevels) => void
): Promise<void> {
  if (isFloatingOverlayWindow()) return
  await rendererAudioCapture.sync(
    status.active,
    status.captureMode,
    status.transcribeMyVoice,
    (channel, pcmBytes, sampleSeq) =>
      window.interviewAssist.pushAudioPcm(channel, pcmBytes, sampleSeq),
    micDeviceId,
    onLevel
  )
}

function stopMainWindowAudioCapture(): void {
  if (isFloatingOverlayWindow()) return
  rendererAudioCapture.stopAll()
}

export interface AsrReconnectNotice {
  sessionId: string
  channel: AudioChannel
  attempt: number
  maxAttempts: number
  reason?: string
}

export interface AsrErrorState {
  sessionId: string | null
  message: string
}

export interface InterimTranscriptState {
  sessionId: string
  channel: AudioChannel
  speaker: Speaker
  text: string
  startMs: number
  endMs: number
}

export type StreamingQaState = StreamingQaSnapshot
type PendingQa = Extract<QaStreamEvent, { type: 'checking' | 'start' }>

function hasAnswer(answer: Pick<StreamingQaState, 'briefAnswer' | 'detailedAnswer'>): boolean {
  return Boolean(answer.briefAnswer.trim() || answer.detailedAnswer.trim())
}

export function selectQaDisplay(detail: InterviewSessionDetail | null, stream: StreamingQaState | null) {
  const records = detail?.qaRecords ?? []
  const current = stream?.sessionId === detail?.session.id ? stream : null
  return {
    qaRecords: current?.interrupted ? [...records, current] : records,
    activeStreaming: current?.interrupted ? null : current
  }
}

interface AppState {
  initialized: boolean
  busy: boolean
  error: string | null
  shortcutNotice: string | null
  activeNav: NavSection
  settings: AppSettings
  desktopWindowState: DesktopWindowState
  llmConfig: LlmConfigSummary
  asrConfig: AsrConfigSummary
  voiceprintProfile: VoiceprintProfileSummary
  voiceprintDownloadProgress: VoiceprintDownloadProgress | null
  phoneMicStatus: PhoneMicStatus
  phoneMicDialogOpen: boolean
  phoneMicNotice: { kind: PhoneMicNoticeKind; message: string } | null
  audioCaptureStatus: AudioCaptureStatus
  turnPhase: TurnPhase
  audioLevels: AudioLevels
  asrReconnectNotice: AsrReconnectNotice | null
  asrError: AsrErrorState | null
  interimTranscripts: Partial<Record<AudioChannel, InterimTranscriptState>>
  sessions: InterviewSession[]
  activeSessionDetail: InterviewSessionDetail | null
  streamingQa: StreamingQaState | null
  pendingQa: PendingQa | null
  resumes: Resume[]
  knowledgeBases: KnowledgeBase[]
  knowledgeDocumentsByKbId: Record<string, KnowledgeDocument[]>
  bootstrap: () => Promise<void>
  setActiveNav: (nav: NavSection) => void
  clearError: () => void
  clearAsrError: () => void
  clearShortcutNotice: () => void
  setPhoneMicDialogOpen: (open: boolean) => void
  clearPhoneMicNotice: () => void
  handlePhoneMicEvent: (event: PhoneMicEvent) => void
  selectPhoneMicAddress: (address: string) => Promise<void>
  refreshPhoneMicNetworks: () => Promise<void>
  resetPhoneMicToken: () => Promise<void>
  disconnectPhoneMicClient: () => Promise<void>
  updateSettings: (patch: UpdateAppSettingsInput) => Promise<void>
  setWindowMode: (mode: WindowMode, sessionId?: string) => Promise<void>
  setFloatingClickThrough: (enabled: boolean) => Promise<void>
  triggerScreenshotQa: (sessionId?: string) => Promise<void>
  handleDesktopEvent: (event: DesktopEvent) => void
  updateLlmConfig: (input: UpdateLlmConfigInput) => Promise<LlmConfigSummary>
  testLlmConnection: (
    override?: UpdateLlmConfigInput,
    target?: LlmConnectionTarget
  ) => Promise<LlmConnectionTestResult>
  testOfflineCli: (input: TestOfflineCliInput) => Promise<OfflineCliTestResult>
  updateAsrConfig: (input: UpdateAsrConfigInput) => Promise<AsrConfigSummary>
  testAsrConnection: (override?: UpdateAsrConfigInput) => Promise<AsrConnectionTestResult>
  enrollVoiceprint: (
    pcmData: Uint8Array,
    options?: VoiceprintEnrollOptions
  ) => Promise<VoiceprintProfileSummary>
  selectVoiceprint: (profileId: string) => Promise<VoiceprintProfileSummary>
  deleteVoiceprint: (profileId?: string) => Promise<VoiceprintProfileSummary>
  updateVoiceprintThreshold: (
    threshold: number,
    profileId?: string
  ) => Promise<VoiceprintProfileSummary>
  verifyVoiceprint: (pcmData: Uint8Array) => Promise<VoiceprintMatchResult>
  importVoiceprintModelFromDialog: () => Promise<VoiceprintProfileSummary | null>
  downloadVoiceprintModel: () => Promise<VoiceprintProfileSummary>
  deleteVoiceprintModel: () => Promise<VoiceprintProfileSummary>
  handleVoiceprintDownloadProgress: (progress: VoiceprintDownloadProgress) => void
  startAudioCapture: (sessionId: string) => Promise<void>
  stopAudioCapture: () => Promise<void>
  handleTranscriptStreamEvent: (event: TranscriptStreamEvent) => void
  openSession: (id: string) => Promise<void>
  closeSession: () => void
  createSession: (input?: CreateInterviewSessionInput) => Promise<InterviewSession>
  updateSession: (id: string, input: UpdateInterviewSessionInput) => Promise<void>
  endSession: (id: string) => Promise<void>
  resumeSession: (id: string) => Promise<void>
  deleteSession: (id: string) => Promise<void>
  exportSessionMarkdown: (
    input: ExportSessionMarkdownInput
  ) => Promise<ExportSessionMarkdownResult | null>
  askQuestion: (input: AskQuestionInput) => Promise<void>
  quickAnswer: (sessionId: string) => Promise<void>
  deleteQaRecord: (sessionId: string, qaRecordId: string) => Promise<void>
  deleteTranscriptSegment: (sessionId: string, segmentId: string) => Promise<void>
  updateTranscriptSegmentSpeaker: (
    sessionId: string,
    segmentId: string,
    speaker: ManualSpeaker
  ) => Promise<void>
  handleQaStreamEvent: (event: QaStreamEvent) => void
  pickAndInspectDocumentFiles: (options?: {
    title?: string
    multi?: boolean
  }) => Promise<DocumentFileInspection[]>
  createResume: (input: CreateResumeInput) => Promise<Resume>
  importResumeFile: (filePath: string, options?: ImportDocumentOptions) => Promise<Resume>
  updateResume: (id: string, input: UpdateResumeInput) => Promise<Resume>
  deleteResume: (id: string) => Promise<void>
  createKnowledgeBase: (input: CreateKnowledgeBaseInput) => Promise<KnowledgeBase>
  updateKnowledgeBase: (id: string, input: UpdateKnowledgeBaseInput) => Promise<KnowledgeBase>
  deleteKnowledgeBase: (id: string) => Promise<void>
  loadKnowledgeDocuments: (kbId: string) => Promise<void>
  createKnowledgeDocument: (input: CreateKnowledgeDocumentInput) => Promise<KnowledgeDocument>
  importKnowledgeDocumentFiles: (
    kbId: string,
    filePaths: string[],
    options?: ImportDocumentOptions
  ) => Promise<KnowledgeDocument[]>
  updateKnowledgeDocument: (
    kbId: string,
    id: string,
    input: UpdateKnowledgeDocumentInput
  ) => Promise<KnowledgeDocument>
  toggleDocumentPin: (docId: string, isPinned: boolean) => Promise<KnowledgeDocument>
  deleteKnowledgeDocument: (kbId: string, id: string) => Promise<void>
  enrichKnowledgeDocument: (kbId: string, docId: string) => Promise<void>
  extractHotwords: (targetType: HotwordExtractTargetType, targetId: string) => Promise<string[]>
}

function formatErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : '操作失败，请稍后重试'
}

async function refreshKnowledgeBaseDocs(
  set: (updater: (state: AppState) => Partial<AppState>) => void,
  kbId: string
): Promise<void> {
  const [docs, knowledgeBases] = await Promise.all([
    window.interviewAssist.listKnowledgeDocuments(kbId),
    window.interviewAssist.listKnowledgeBases()
  ])
  set((state) => ({
    knowledgeBases,
    knowledgeDocumentsByKbId: {
      ...state.knowledgeDocumentsByKbId,
      [kbId]: docs
    }
  }))
}

async function runSessionTransition(
  set: (partial: Partial<AppState>) => void,
  id: string,
  action: () => Promise<InterviewSession>
): Promise<void> {
  try {
    set({ busy: true, error: null })
    await action()
    const [sessions, detail] = await Promise.all([
      window.interviewAssist.listSessions(),
      window.interviewAssist.getSessionDetail(id)
    ])
    set({ sessions, activeSessionDetail: detail, busy: false,
      ...(detail?.session.status === 'ended' ? { streamingQa: null, pendingQa: null } : {})
    })
  } catch (err) {
    set({ error: formatErrorMessage(err), busy: false })
  }
}

// Overlapping detail loads share the event backlog. Only the latest may install its snapshot.
interface TranscriptHydration {
  sessionId?: string
  events: TranscriptStreamEvent[]
  latestStatus?: AudioCaptureStatus
}

let hydration: TranscriptHydration | null = null

function beginHydration(sessionId?: string) {
  const load: TranscriptHydration = { sessionId, events: hydration?.events ?? [], latestStatus: hydration?.latestStatus }
  hydration = load
  return load
}

function finishHydration(load: typeof hydration, replay: AppState['handleTranscriptStreamEvent']) {
  if (!load || hydration !== load) return
  hydration = null
  load.events.forEach(replay)
}

export const useAppStore = create<AppState>((set, get) => ({
  initialized: false,
  busy: false,
  error: null,
  shortcutNotice: null,
  activeNav: 'interviews',
  settings: DEFAULT_APP_SETTINGS,
  desktopWindowState: DEFAULT_DESKTOP_WINDOW_STATE,
  llmConfig: DEFAULT_LLM_CONFIG,
  asrConfig: DEFAULT_ASR_CONFIG,
  voiceprintProfile: DEFAULT_VOICEPRINT_PROFILE_SUMMARY,
  voiceprintDownloadProgress: null,
  phoneMicStatus: DEFAULT_PHONE_MIC_STATUS,
  phoneMicDialogOpen: false,
  phoneMicNotice: null,
  audioCaptureStatus: DEFAULT_AUDIO_CAPTURE_STATUS,
  turnPhase: 'listening',
  audioLevels: ZERO_AUDIO_LEVELS,
  asrReconnectNotice: null,
  asrError: null,
  interimTranscripts: {},
  sessions: [],
  activeSessionDetail: null,
  streamingQa: null,
  pendingQa: null,
  resumes: [],
  knowledgeBases: [],
  knowledgeDocumentsByKbId: {},

  bootstrap: async () => {
    const load = beginHydration()
    const previousDesktop = get().desktopWindowState
    try {
      set({ busy: true, error: null })
      const [
        settings,
        initialDesktop,
        llmConfig,
        asrConfig,
        voiceprintProfile,
        phoneMicStatus,
        audioCaptureStatus,
        activeQaStream,
        sessions,
        resumes,
        knowledgeBases
      ] = await Promise.all([
        window.interviewAssist.getSettings(),
        window.interviewAssist.getDesktopWindowState(),
        window.interviewAssist.getLlmConfig(),
        window.interviewAssist.getAsrConfig(),
        window.interviewAssist.getVoiceprintProfile(),
        window.interviewAssist.getPhoneMicStatus(),
        window.interviewAssist.getAudioCaptureStatus(),
        window.interviewAssist.getActiveQaStream(),
        window.interviewAssist.listSessions(),
        window.interviewAssist.listResumes(),
        window.interviewAssist.listKnowledgeBases()
      ])

      if (hydration !== load) return
      if (get().desktopWindowState === previousDesktop) set({ desktopWindowState: initialDesktop })
      const targetSession = () => {
        const status = load.latestStatus ?? audioCaptureStatus
        const desktopId = get().desktopWindowState.activeSessionId
        if (isFloatingOverlayWindow()) return desktopId ?? status.sessionId
        return status.active ? status.sessionId ?? desktopId : null
      }
      let activeSessionDetail = null
      for (let target = targetSession(); target; target = targetSession()) {
        const detail = await window.interviewAssist.getSessionDetail(target)
        if (hydration !== load) return
        if (target !== targetSession()) continue
        activeSessionDetail = detail
        break
      }

      set({
        settings,
        llmConfig,
        asrConfig,
        voiceprintProfile,
        phoneMicStatus,
        audioCaptureStatus,
        streamingQa: activeQaStream && hasAnswer(activeQaStream) ? activeQaStream : null,
        pendingQa: activeQaStream && !activeQaStream.interrupted
          ? { ...activeQaStream, type: 'start' }
          : null,
        sessions,
        activeSessionDetail,
        resumes,
        knowledgeBases,
        initialized: true,
        busy: false
      })
    } catch (err) {
      if (hydration === load) set({ error: formatErrorMessage(err), initialized: true, busy: false })
    } finally {
      finishHydration(load, get().handleTranscriptStreamEvent)
    }
  },

  setActiveNav: (nav) => {
    set({ activeNav: nav })
  },

  clearError: () => {
    set({ error: null })
  },

  clearAsrError: () => {
    set({ asrError: null })
  },

  clearShortcutNotice: () => {
    set({ shortcutNotice: null })
  },

  setPhoneMicDialogOpen: (open) => {
    set({ phoneMicDialogOpen: open })
  },

  clearPhoneMicNotice: () => {
    set({ phoneMicNotice: null })
  },

  handlePhoneMicEvent: (event) => {
    if (event.type === 'status') {
      set({ phoneMicStatus: event.status })
      return
    }
    if (event.type === 'level') {
      set((state) => ({
        phoneMicStatus: {
          ...state.phoneMicStatus,
          level: event.level
        }
      }))
      return
    }
    if (event.type === 'notice') {
      set({
        phoneMicNotice: {
          kind: event.kind,
          message: event.message
        }
      })
    }
  },

  selectPhoneMicAddress: async (address) => {
    try {
      set({ error: null })
      const phoneMicStatus = await window.interviewAssist.selectPhoneMicAddress(address)
      set({ phoneMicStatus })
    } catch (err) {
      set({ error: formatErrorMessage(err) })
    }
  },

  refreshPhoneMicNetworks: async () => {
    try {
      set({ error: null })
      const phoneMicStatus = await window.interviewAssist.refreshPhoneMicNetworks()
      set({ phoneMicStatus })
    } catch (err) {
      set({ error: formatErrorMessage(err) })
    }
  },

  resetPhoneMicToken: async () => {
    try {
      set({ error: null })
      const phoneMicStatus = await window.interviewAssist.resetPhoneMicToken()
      set({ phoneMicStatus })
    } catch (err) {
      set({ error: formatErrorMessage(err) })
    }
  },

  disconnectPhoneMicClient: async () => {
    try {
      set({ error: null })
      const phoneMicStatus = await window.interviewAssist.disconnectPhoneMicClient()
      set({ phoneMicStatus })
    } catch (err) {
      set({ error: formatErrorMessage(err) })
    }
  },

  updateSettings: async (patch) => {
    try {
      set({ error: null })
      const settings = await window.interviewAssist.updateSettings(patch)
      set({ settings })
      if (patch.micDeviceId !== undefined) {
        const status = get().audioCaptureStatus
        if (status.active) {
          await syncMainWindowAudioCapture(status, settings.micDeviceId, (audioLevels) =>
            set({ audioLevels })
          )
        }
      }
    } catch (err) {
      set({ error: formatErrorMessage(err) })
    }
  },

  setWindowMode: async (mode, sessionId) => {
    try {
      set({ error: null })
      const desktopWindowState = await window.interviewAssist.setWindowMode(mode, sessionId)
      set({ desktopWindowState })
    } catch (err) {
      set({ error: formatErrorMessage(err) })
    }
  },

  setFloatingClickThrough: async (enabled) => {
    try {
      set({ error: null })
      const desktopWindowState = await window.interviewAssist.setFloatingClickThrough(enabled)
      set({ desktopWindowState })
    } catch (err) {
      set({ error: formatErrorMessage(err) })
    }
  },

  triggerScreenshotQa: async (sessionId) => {
    try {
      set({ error: null })
      await window.interviewAssist.triggerScreenshotQa(sessionId)
    } catch (err) {
      set({ error: formatErrorMessage(err) })
    }
  },

  exportSessionMarkdown: async (input) => {
    try {
      set({ error: null })
      const result = await window.interviewAssist.exportSessionMarkdown(input)
      if (!result.canceled && result.filePath) {
        set({ shortcutNotice: `已导出复盘 Markdown：${result.filePath}` })
      }
      return result
    } catch (err) {
      set({ error: formatErrorMessage(err) })
      return null
    }
  },

  handleDesktopEvent: (event) => {
    if (event.type === 'windowState') {
      set({ desktopWindowState: event.state })
      const nextSessionId = event.state.activeSessionId
      if (!isFloatingOverlayWindow() || !get().initialized) return
      const currentSessionId = hydration?.sessionId ?? get().activeSessionDetail?.session.id ?? null
      if (nextSessionId === currentSessionId) return
      if (!nextSessionId) {
        set({ activeSessionDetail: null, interimTranscripts: {} })
        finishHydration(hydration, get().handleTranscriptStreamEvent)
        return
      }
      const load = beginHydration(nextSessionId)
      void window.interviewAssist.getSessionDetail(nextSessionId).then((detail) => {
        if (hydration === load) set({ activeSessionDetail: detail, interimTranscripts: {} })
      }).catch((err) => {
        if (hydration === load) set({ error: formatErrorMessage(err) })
      }).finally(() => finishHydration(load, get().handleTranscriptStreamEvent))
      return
    }

    if (event.type === 'settingsChanged') {
      const prevMicDeviceId = get().settings.micDeviceId
      set({ settings: event.settings })
      if (prevMicDeviceId !== event.settings.micDeviceId) {
        const status = get().audioCaptureStatus
        if (status.active) {
          void syncMainWindowAudioCapture(status, event.settings.micDeviceId, (audioLevels) =>
            set({ audioLevels })
          ).catch((err) => {
            set({ error: formatErrorMessage(err) })
          })
        }
      }
      return
    }

    if (event.type === 'sessionChanged') {
      void window.interviewAssist.listSessions().then((sessions) => {
        set({ sessions })
      })
      const current = get().activeSessionDetail
      if (current && current.session.id === event.sessionId) {
        void window.interviewAssist.getSessionDetail(event.sessionId).then((detail) => {
          if (get().activeSessionDetail?.session.id !== event.sessionId) return
          set({ activeSessionDetail: detail,
            ...(!detail || detail.session.status === 'ended' ? { streamingQa: null, pendingQa: null } : {})
          })
        })
      }
      return
    }

    if (event.type === 'shortcutAction' && event.message) {
      set({ shortcutNotice: event.message })
      return
    }

    if (event.type === 'turnPhase') {
      set({ turnPhase: event.phase })
      return
    }

    if (event.type === 'knowledgeDocumentUpdated') {
      set((state) => {
        const existing = state.knowledgeDocumentsByKbId[event.document.kbId]
        if (!existing) return state
        return {
          knowledgeDocumentsByKbId: {
            ...state.knowledgeDocumentsByKbId,
            [event.document.kbId]: existing.map((doc) =>
              doc.id === event.document.id ? event.document : doc
            )
          }
        }
      })
    }
  },

  updateLlmConfig: async (input) => {
    set({ error: null })
    try {
      const llmConfig = await window.interviewAssist.updateLlmConfig(input)
      set({ llmConfig })
      return llmConfig
    } catch (err) {
      set({ error: formatErrorMessage(err) })
      throw err
    }
  },

  testLlmConnection: async (override, target) => {
    return window.interviewAssist.testLlmConnection(override, target)
  },

  testOfflineCli: async (input) => {
    return window.interviewAssist.testOfflineCli(input)
  },

  updateAsrConfig: async (input) => {
    set({ error: null })
    try {
      const asrConfig = await window.interviewAssist.updateAsrConfig(input)
      set({ asrConfig })
      return asrConfig
    } catch (err) {
      set({ error: formatErrorMessage(err) })
      throw err
    }
  },

  testAsrConnection: async (override) => {
    return window.interviewAssist.testAsrConnection(override)
  },

  startAudioCapture: async (sessionId) => {
    set({ error: null, asrError: null, asrReconnectNotice: null })
    try {
      const status = await window.interviewAssist.startAudioCapture(sessionId)
      set({ audioCaptureStatus: status, interimTranscripts: {} })
      await syncMainWindowAudioCapture(status, get().settings.micDeviceId, (audioLevels) =>
        set({ audioLevels })
      )
    } catch (err) {
      stopMainWindowAudioCapture()
      await window.interviewAssist.stopAudioCapture().catch(() => {})
      const message = formatErrorMessage(err)
      set({
        audioCaptureStatus: DEFAULT_AUDIO_CAPTURE_STATUS,
        audioLevels: ZERO_AUDIO_LEVELS,
        asrReconnectNotice: null,
        asrError: { sessionId, message },
        interimTranscripts: {},
        error: message
      })
    }
  },

  stopAudioCapture: async () => {
    stopMainWindowAudioCapture()
    try {
      const status = await window.interviewAssist.stopAudioCapture()
      set({
        audioCaptureStatus: status,
        audioLevels: ZERO_AUDIO_LEVELS,
        asrReconnectNotice: null,
        asrError: null,
        interimTranscripts: {}
      })
    } catch (err) {
      set({
        audioCaptureStatus: DEFAULT_AUDIO_CAPTURE_STATUS,
        audioLevels: ZERO_AUDIO_LEVELS,
        asrReconnectNotice: null,
        interimTranscripts: {},
        error: formatErrorMessage(err)
      })
    }
  },

  handleTranscriptStreamEvent: (event) => {
    if (hydration) {
      hydration.events.push(event)
      if (event.type === 'status') hydration.latestStatus = event.status
      return
    }
    if (event.type === 'status') {
      set({
        audioCaptureStatus: event.status,
        ...(event.status.active
          ? {}
          : {
              turnPhase: 'listening' as TurnPhase,
              interimTranscripts: {},
              audioLevels: ZERO_AUDIO_LEVELS,
              asrReconnectNotice: null
            })
      })
      void syncMainWindowAudioCapture(
        event.status,
        get().settings.micDeviceId,
        (audioLevels) => set({ audioLevels })
      ).catch((err) => {
        set({ error: formatErrorMessage(err) })
      })
      return
    }

    if (
      (event.type === 'interim' || event.type === 'interimCleared' || event.type === 'final') &&
      event.sessionId !== get().activeSessionDetail?.session.id
    ) return

    if (event.type === 'interim') {
      set((state) => ({
        interimTranscripts: {
          ...state.interimTranscripts,
          [event.channel]: {
            sessionId: event.sessionId,
            channel: event.channel,
            speaker: event.speaker,
            text: event.text,
            startMs: event.startMs,
            endMs: event.endMs
          }
        }
      }))
      return
    }

    if (event.type === 'interimCleared') {
      set((state) => {
        if (!state.interimTranscripts[event.channel]) return state
        const nextInterims = { ...state.interimTranscripts }
        delete nextInterims[event.channel]
        return { interimTranscripts: nextInterims }
      })
      return
    }

    if (event.type === 'final') {
      set((state) => {
        const nextInterims = { ...state.interimTranscripts }
        delete nextInterims[event.channel]

        const detail = state.activeSessionDetail
        const nextDetail =
          detail && detail.session.id === event.sessionId
            ? {
                ...detail,
                transcriptSegments: detail.transcriptSegments.some((s) => s.id === event.segment.id)
                  ? detail.transcriptSegments
                  : [...detail.transcriptSegments, event.segment]
              }
            : detail

        return {
          interimTranscripts: nextInterims,
          activeSessionDetail: nextDetail
        }
      })
      return
    }

    if (event.type === 'segmentUpdated') {
      set((state) => {
        const detail = state.activeSessionDetail
        if (!detail || detail.session.id !== event.sessionId) return state
        let changed = false
        const nextSegments = detail.transcriptSegments.map((segment) => {
          if (segment.id !== event.segmentId) {
            return segment
          }
          const nextSpeaker = event.speaker ?? segment.speaker
          const nextText = event.text ?? segment.text
          if (nextSpeaker === segment.speaker && nextText === segment.text) {
            return segment
          }
          changed = true
          return { ...segment, speaker: nextSpeaker, text: nextText, rawText: event.rawText ?? segment.rawText }
        })
        if (!changed) return state
        return {
          activeSessionDetail: {
            ...detail,
            transcriptSegments: nextSegments
          }
        }
      })
      return
    }

    if (event.type === 'segmentRemoved') {
      set((state) => {
        const detail = state.activeSessionDetail
        if (!detail || detail.session.id !== event.sessionId) return state
        const nextSegments = detail.transcriptSegments.filter(
          (segment) => segment.id !== event.segmentId
        )
        if (nextSegments.length === detail.transcriptSegments.length) return state
        return {
          activeSessionDetail: {
            ...detail,
            transcriptSegments: nextSegments
          }
        }
      })
      return
    }

    if (event.type === 'reconnecting') {
      set({
        asrError: null,
        asrReconnectNotice: {
          sessionId: event.sessionId,
          channel: event.channel,
          attempt: event.attempt,
          maxAttempts: event.maxAttempts,
          reason: event.reason
        }
      })
      return
    }

    if (event.type === 'reconnected') {
      set({
        asrReconnectNotice: null,
        asrError: null,
        shortcutNotice: '语音识别连接已恢复'
      })
      return
    }

    if (event.type === 'error') {
      set({
        error: event.message,
        asrReconnectNotice: null,
        asrError: {
          sessionId: event.sessionId,
          message: event.message
        }
      })
    }
  },

  openSession: async (id) => {
    const load = beginHydration(id)
    try {
      set({ busy: true, error: null })
      const [detail, desktopWindowState] = await Promise.all([
        window.interviewAssist.getSessionDetail(id),
        window.interviewAssist.setActiveSession(id)
      ])
      if (hydration !== load) return
      set({
        activeSessionDetail: detail,
        interimTranscripts: {},
        desktopWindowState,
        activeNav: 'interviews',
        busy: false
      })
    } catch (err) {
      if (hydration === load) set({ error: formatErrorMessage(err), busy: false })
    } finally {
      finishHydration(load, get().handleTranscriptStreamEvent)
    }
  },

  closeSession: () => {
    const wasCapturing = get().audioCaptureStatus.active
    set({ activeSessionDetail: null, interimTranscripts: {}, busy: false })
    finishHydration(hydration, get().handleTranscriptStreamEvent)
    void window.interviewAssist.setActiveSession(null)
    if (wasCapturing) {
      void get().stopAudioCapture()
    }
  },

  createSession: async (input) => {
    set({ busy: true, error: null })
    try {
      const created = await window.interviewAssist.createSession(input)
      const [sessions, detail, desktopWindowState] = await Promise.all([
        window.interviewAssist.listSessions(),
        window.interviewAssist.getSessionDetail(created.id),
        window.interviewAssist.setActiveSession(created.id)
      ])
      set({
        sessions,
        activeSessionDetail: detail,
        desktopWindowState,
        activeNav: 'interviews',
        busy: false
      })
      return created
    } catch (err) {
      set({ error: formatErrorMessage(err), busy: false })
      throw err
    }
  },

  updateSession: async (id, input) => {
    set({ busy: true, error: null })
    try {
      await window.interviewAssist.updateSession(id, input)
      const sessions = await window.interviewAssist.listSessions()
      const current = get().activeSessionDetail
      const activeSessionDetail =
        current && current.session.id === id
          ? await window.interviewAssist.getSessionDetail(id)
          : current
      set({ sessions, activeSessionDetail, busy: false })
    } catch (err) {
      set({ error: formatErrorMessage(err), busy: false })
      throw err
    }
  },

  endSession: async (id) => {
    await runSessionTransition(set, id, () => window.interviewAssist.endSession(id))
  },

  resumeSession: async (id) => {
    await runSessionTransition(set, id, () => window.interviewAssist.resumeSession(id))
  },

  deleteSession: async (id) => {
    try {
      set({ busy: true, error: null })
      await window.interviewAssist.deleteSession(id)
      const sessions = await window.interviewAssist.listSessions()
      const current = get().activeSessionDetail
      const activeSessionDetail = current && current.session.id === id ? null : current
      set({ sessions, activeSessionDetail, busy: false })
    } catch (err) {
      set({ error: formatErrorMessage(err), busy: false })
    }
  },

  askQuestion: async (input) => {
    set({ error: null })
    try {
      await window.interviewAssist.askQuestion(input)
      const sessions = await window.interviewAssist.listSessions()
      set({ sessions })
    } catch (err) {
      set({ error: formatErrorMessage(err) })
      throw err
    }
  },

  quickAnswer: async (sessionId) => {
    set({ error: null })
    try {
      const record = await window.interviewAssist.quickAnswer(sessionId)
      if (record) {
        const sessions = await window.interviewAssist.listSessions()
        set({ sessions })
      } else {
        set({ shortcutNotice: '当前没有未答的新转写片段' })
      }
    } catch (err) {
      set({ error: formatErrorMessage(err) })
      throw err
    }
  },

  deleteQaRecord: async (sessionId, qaRecordId) => {
    set({ error: null })
    try {
      const detail = await window.interviewAssist.deleteQaRecord(sessionId, qaRecordId)
      const sessions = await window.interviewAssist.listSessions()
      set((state) => ({
        sessions,
        activeSessionDetail:
          state.activeSessionDetail?.session.id === sessionId ? detail : state.activeSessionDetail
      }))
    } catch (err) {
      set({ error: formatErrorMessage(err) })
    }
  },

  deleteTranscriptSegment: async (sessionId, segmentId) => {
    set({ error: null })
    try {
      const detail = await window.interviewAssist.deleteTranscriptSegment(sessionId, segmentId)
      const sessions = await window.interviewAssist.listSessions()
      set((state) => ({
        sessions,
        activeSessionDetail:
          state.activeSessionDetail?.session.id === sessionId ? detail : state.activeSessionDetail
      }))
    } catch (err) {
      set({ error: formatErrorMessage(err) })
    }
  },

  updateTranscriptSegmentSpeaker: async (sessionId, segmentId, speaker) => {
    set({ error: null })
    try {
      const updated = await window.interviewAssist.updateTranscriptSegmentSpeaker(
        sessionId,
        segmentId,
        speaker
      )
      set((state) => {
        const detail = state.activeSessionDetail
        if (!detail || detail.session.id !== sessionId) return state
        return {
          activeSessionDetail: {
            ...detail,
            transcriptSegments: detail.transcriptSegments.map((seg) =>
              seg.id === segmentId ? { ...seg, speaker: updated.speaker } : seg
            )
          }
        }
      })
    } catch (err) {
      set({ error: formatErrorMessage(err) })
    }
  },

  handleQaStreamEvent: (event) => {
    const { pendingQa, streamingQa, activeSessionDetail } = get()
    if (event.type === 'checking' || event.type === 'start') {
      set({ pendingQa: event })
      return
    }

    const matchesStream = streamingQa?.requestId === event.requestId &&
      streamingQa.sessionId === event.sessionId
    if (pendingQa?.requestId !== event.requestId || pendingQa.sessionId !== event.sessionId) {
      if (matchesStream && (event.type === 'aborted' || event.type === 'error')) {
        set({ streamingQa: { ...streamingQa, interrupted: true } })
      }
      return
    }
    if (event.type === 'delta') {
      if (pendingQa.type !== 'start' || !hasAnswer(event)) return
      set({
        streamingQa: {
          requestId: event.requestId,
          sessionId: event.sessionId,
          sequenceNo: pendingQa.sequenceNo,
          questionText: pendingQa.questionText,
          triggerType: pendingQa.triggerType,
          sourceBadges: pendingQa.sourceBadges,
          rawAnswer: event.rawAnswer,
          briefAnswer: event.briefAnswer,
          detailedAnswer: event.detailedAnswer
        }
      })
      return
    }

    if (event.type === 'done' && hasAnswer(event.record)) {
      const detail = activeSessionDetail
      const append = detail?.session.id === event.sessionId &&
        !detail.qaRecords.some((record) => record.id === event.record.id)
      set({
        pendingQa: null,
        streamingQa: null,
        activeSessionDetail: append
          ? { ...detail, qaRecords: [...detail.qaRecords, event.record] }
          : detail
      })
      return
    }

    set({
      pendingQa: null,
      streamingQa: matchesStream
        ? { ...streamingQa, interrupted: true }
        : streamingQa,
      ...(event.type === 'error' ? { error: event.message } : {})
    })
  },

  pickAndInspectDocumentFiles: async (options) => {
    set({ error: null })
    try {
      const paths = await window.interviewAssist.pickDocumentFiles(options)
      if (paths.length === 0) return []
      return await Promise.all(
        paths.map((filePath) => window.interviewAssist.inspectDocumentFile(filePath))
      )
    } catch (err) {
      set({ error: formatErrorMessage(err) })
      throw err
    }
  },

  createResume: async (input) => {
    set({ busy: true, error: null })
    try {
      const created = await window.interviewAssist.createResume(input)
      const resumes = await window.interviewAssist.listResumes()
      set({ resumes, busy: false })
      return created
    } catch (err) {
      set({ error: formatErrorMessage(err), busy: false })
      throw err
    }
  },

  importResumeFile: async (filePath, options) => {
    set({ busy: true, error: null })
    try {
      const imported = await window.interviewAssist.importResumeFile(filePath, options)
      const resumes = await window.interviewAssist.listResumes()
      set({ resumes, busy: false })
      return imported
    } catch (err) {
      set({ error: formatErrorMessage(err), busy: false })
      throw err
    }
  },

  updateResume: async (id, input) => {
    set({ busy: true, error: null })
    try {
      const updated = await window.interviewAssist.updateResume(id, input)
      const resumes = await window.interviewAssist.listResumes()
      set({ resumes, busy: false })
      return updated
    } catch (err) {
      set({ error: formatErrorMessage(err), busy: false })
      throw err
    }
  },

  deleteResume: async (id) => {
    set({ busy: true, error: null })
    try {
      await window.interviewAssist.deleteResume(id)
      const [resumes, sessions] = await Promise.all([
        window.interviewAssist.listResumes(),
        window.interviewAssist.listSessions()
      ])
      const current = get().activeSessionDetail
      const activeSessionDetail =
        current && current.session.resumeId === id
          ? await window.interviewAssist.getSessionDetail(current.session.id)
          : current
      set({ resumes, sessions, activeSessionDetail, busy: false })
    } catch (err) {
      set({ error: formatErrorMessage(err), busy: false })
    }
  },

  createKnowledgeBase: async (input) => {
    set({ busy: true, error: null })
    try {
      const created = await window.interviewAssist.createKnowledgeBase(input)
      const knowledgeBases = await window.interviewAssist.listKnowledgeBases()
      set({ knowledgeBases, busy: false })
      return created
    } catch (err) {
      set({ error: formatErrorMessage(err), busy: false })
      throw err
    }
  },

  updateKnowledgeBase: async (id, input) => {
    set({ busy: true, error: null })
    try {
      const updated = await window.interviewAssist.updateKnowledgeBase(id, input)
      const knowledgeBases = await window.interviewAssist.listKnowledgeBases()
      set({ knowledgeBases, busy: false })
      return updated
    } catch (err) {
      set({ error: formatErrorMessage(err), busy: false })
      throw err
    }
  },

  deleteKnowledgeBase: async (id) => {
    set({ busy: true, error: null })
    try {
      await window.interviewAssist.deleteKnowledgeBase(id)
      const [knowledgeBases, sessions] = await Promise.all([
        window.interviewAssist.listKnowledgeBases(),
        window.interviewAssist.listSessions()
      ])
      const nextDocsMap = { ...get().knowledgeDocumentsByKbId }
      delete nextDocsMap[id]
      const current = get().activeSessionDetail
      const activeSessionDetail =
        current && current.session.mountedKbIds.includes(id)
          ? await window.interviewAssist.getSessionDetail(current.session.id)
          : current
      set({
        knowledgeBases,
        knowledgeDocumentsByKbId: nextDocsMap,
        sessions,
        activeSessionDetail,
        busy: false
      })
    } catch (err) {
      set({ error: formatErrorMessage(err), busy: false })
    }
  },

  loadKnowledgeDocuments: async (kbId) => {
    try {
      const docs = await window.interviewAssist.listKnowledgeDocuments(kbId)
      set((state) => ({
        knowledgeDocumentsByKbId: {
          ...state.knowledgeDocumentsByKbId,
          [kbId]: docs
        }
      }))
    } catch (err) {
      set({ error: formatErrorMessage(err) })
    }
  },

  createKnowledgeDocument: async (input) => {
    set({ busy: true, error: null })
    try {
      const created = await window.interviewAssist.createKnowledgeDocument(input)
      await refreshKnowledgeBaseDocs(set, input.kbId)
      set({ busy: false })
      return created
    } catch (err) {
      set({ error: formatErrorMessage(err), busy: false })
      throw err
    }
  },

  importKnowledgeDocumentFiles: async (kbId, filePaths, options) => {
    if (filePaths.length === 0) return []
    set({ busy: true, error: null })
    const imported: KnowledgeDocument[] = []
    try {
      for (const filePath of filePaths) {
        imported.push(
          await window.interviewAssist.importKnowledgeDocumentFile(kbId, filePath, options)
        )
      }
      await refreshKnowledgeBaseDocs(set, kbId)
      set({ busy: false })
      return imported
    } catch (err) {
      if (imported.length > 0) {
        await refreshKnowledgeBaseDocs(set, kbId)
      }
      set({ error: formatErrorMessage(err), busy: false })
      throw err
    }
  },

  updateKnowledgeDocument: async (kbId, id, input) => {
    set({ busy: true, error: null })
    try {
      const updated = await window.interviewAssist.updateKnowledgeDocument(id, input)
      await refreshKnowledgeBaseDocs(set, kbId)
      set({ busy: false })
      return updated
    } catch (err) {
      set({ error: formatErrorMessage(err), busy: false })
      throw err
    }
  },

  toggleDocumentPin: async (docId, isPinned) => {
    set({ error: null })
    try {
      const updated = await window.interviewAssist.updateKnowledgeDocument(docId, { isPinned })
      set((state) => {
        const existing = state.knowledgeDocumentsByKbId[updated.kbId]
        if (!existing) return state
        return {
          knowledgeDocumentsByKbId: {
            ...state.knowledgeDocumentsByKbId,
            [updated.kbId]: existing.map((doc) => (doc.id === updated.id ? updated : doc))
          }
        }
      })
      return updated
    } catch (err) {
      set({ error: formatErrorMessage(err) })
      throw err
    }
  },

  deleteKnowledgeDocument: async (kbId, id) => {
    set({ busy: true, error: null })
    try {
      await window.interviewAssist.deleteKnowledgeDocument(id)
      await refreshKnowledgeBaseDocs(set, kbId)
      set({ busy: false })
    } catch (err) {
      set({ error: formatErrorMessage(err), busy: false })
    }
  },

  enrichKnowledgeDocument: async (kbId, docId) => {
    set({ error: null })
    try {
      const updated = await window.interviewAssist.enrichKnowledgeDocument(docId)
      set((state) => {
        const existing = state.knowledgeDocumentsByKbId[kbId]
        if (!existing) return state
        return {
          knowledgeDocumentsByKbId: {
            ...state.knowledgeDocumentsByKbId,
            [kbId]: existing.map((doc) => (doc.id === updated.id ? updated : doc))
          }
        }
      })
    } catch (err) {
      set({ error: formatErrorMessage(err) })
    }
  },

  extractHotwords: async (targetType, targetId) => {
    set({ error: null })
    try {
      const result = await window.interviewAssist.extractHotwords({ targetType, targetId })
      if (targetType === 'resume') {
        set((state) => ({
          resumes: state.resumes.map((item) =>
            item.id === targetId ? { ...item, hotwords: result.hotwords } : item
          )
        }))
      } else if (targetType === 'knowledgeBase') {
        set((state) => ({
          knowledgeBases: state.knowledgeBases.map((item) =>
            item.id === targetId ? { ...item, hotwords: result.hotwords } : item
          )
        }))
      } else if (targetType === 'session') {
        set((state) => ({
          sessions: state.sessions.map((item) =>
            item.id === targetId ? { ...item, hotwords: result.hotwords } : item
          ),
          activeSessionDetail:
            state.activeSessionDetail && state.activeSessionDetail.session.id === targetId
              ? {
                  ...state.activeSessionDetail,
                  session: {
                    ...state.activeSessionDetail.session,
                    hotwords: result.hotwords
                  }
                }
              : state.activeSessionDetail
        }))
      }
      return result.hotwords
    } catch (err) {
      set({ error: formatErrorMessage(err) })
      throw err
    }
  },

  enrollVoiceprint: async (pcmData, options) => {
    const profile = await window.interviewAssist.enrollVoiceprint(pcmData, options)
    set({ voiceprintProfile: profile })
    return profile
  },

  selectVoiceprint: async (profileId) => {
    const profile = await window.interviewAssist.selectVoiceprint(profileId)
    set({ voiceprintProfile: profile })
    return profile
  },

  deleteVoiceprint: async (profileId) => {
    const profile = await window.interviewAssist.deleteVoiceprint(profileId)
    set({ voiceprintProfile: profile })
    return profile
  },

  updateVoiceprintThreshold: async (threshold, profileId) => {
    const profile = await window.interviewAssist.updateVoiceprintThreshold(threshold, profileId)
    set({ voiceprintProfile: profile })
    return profile
  },

  verifyVoiceprint: async (pcmData) => {
    return window.interviewAssist.verifyVoiceprint(pcmData)
  },

  importVoiceprintModelFromDialog: async () => {
    const filePath = await window.interviewAssist.pickVoiceprintModelFile()
    if (!filePath) return null
    const profile = await window.interviewAssist.importVoiceprintModel(filePath)
    set({ voiceprintProfile: profile })
    return profile
  },

  downloadVoiceprintModel: async () => {
    set({
      voiceprintDownloadProgress: {
        status: 'downloading',
        receivedBytes: 0,
        totalBytes: null,
        percent: 0
      }
    })
    try {
      const profile = await window.interviewAssist.downloadVoiceprintModel()
      set({ voiceprintProfile: profile, voiceprintDownloadProgress: null })
      return profile
    } catch (err) {
      set({ voiceprintDownloadProgress: null })
      throw err
    }
  },

  deleteVoiceprintModel: async () => {
    const profile = await window.interviewAssist.deleteVoiceprintModel()
    set({ voiceprintProfile: profile, voiceprintDownloadProgress: null })
    return profile
  },

  handleVoiceprintDownloadProgress: (progress) => {
    if (progress.status === 'done' || progress.status === 'error') {
      set({ voiceprintDownloadProgress: null })
      return
    }
    set({ voiceprintDownloadProgress: progress })
  }
}))
