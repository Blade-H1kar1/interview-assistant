import { create } from 'zustand'
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_ASR_CONFIG,
  DEFAULT_AUDIO_CAPTURE_STATUS,
  DEFAULT_LLM_CONFIG,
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
  type InterviewSession,
  type InterviewSessionDetail,
  type KnowledgeBase,
  type KnowledgeDocument,
  type LlmConfigSummary,
  type LlmConnectionTestResult,
  type NavSection,
  type QaStreamEvent,
  type QaTriggerType,
  type Resume,
  type Speaker,
  type TranscriptStreamEvent,
  type UpdateAppSettingsInput,
  type UpdateAsrConfigInput,
  type UpdateInterviewSessionInput,
  type UpdateKnowledgeBaseInput,
  type UpdateKnowledgeDocumentInput,
  type UpdateLlmConfigInput,
  type UpdateResumeInput
} from '@shared/domain'
import { rendererAudioCapture } from '@renderer/lib/audio-capture'

export interface InterimTranscriptState {
  sessionId: string
  channel: AudioChannel
  speaker: Speaker
  text: string
  startMs: number
  endMs: number
}

export interface StreamingQaState {
  requestId: string
  sessionId: string
  sequenceNo: number
  questionText: string
  triggerType: QaTriggerType
  sourceBadges: string[]
  rawAnswer: string
  briefAnswer: string
  detailedAnswer: string
}

interface AppState {
  initialized: boolean
  busy: boolean
  error: string | null
  activeNav: NavSection
  settings: AppSettings
  llmConfig: LlmConfigSummary
  asrConfig: AsrConfigSummary
  audioCaptureStatus: AudioCaptureStatus
  interimTranscripts: Partial<Record<AudioChannel, InterimTranscriptState>>
  sessions: InterviewSession[]
  activeSessionDetail: InterviewSessionDetail | null
  streamingQa: StreamingQaState | null
  resumes: Resume[]
  knowledgeBases: KnowledgeBase[]
  knowledgeDocumentsByKbId: Record<string, KnowledgeDocument[]>
  bootstrap: () => Promise<void>
  setActiveNav: (nav: NavSection) => void
  clearError: () => void
  updateSettings: (patch: UpdateAppSettingsInput) => Promise<void>
  updateLlmConfig: (input: UpdateLlmConfigInput) => Promise<LlmConfigSummary>
  testLlmConnection: (override?: UpdateLlmConfigInput) => Promise<LlmConnectionTestResult>
  updateAsrConfig: (input: UpdateAsrConfigInput) => Promise<AsrConfigSummary>
  testAsrConnection: (override?: UpdateAsrConfigInput) => Promise<AsrConnectionTestResult>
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
  askQuestion: (input: AskQuestionInput) => Promise<void>
  quickAnswer: (sessionId: string) => Promise<void>
  handleQaStreamEvent: (event: QaStreamEvent) => void
  createResume: (input: CreateResumeInput) => Promise<Resume>
  importResumeFromDialog: () => Promise<Resume | null>
  updateResume: (id: string, input: UpdateResumeInput) => Promise<Resume>
  deleteResume: (id: string) => Promise<void>
  createKnowledgeBase: (input: CreateKnowledgeBaseInput) => Promise<KnowledgeBase>
  updateKnowledgeBase: (id: string, input: UpdateKnowledgeBaseInput) => Promise<KnowledgeBase>
  deleteKnowledgeBase: (id: string) => Promise<void>
  loadKnowledgeDocuments: (kbId: string) => Promise<void>
  createKnowledgeDocument: (input: CreateKnowledgeDocumentInput) => Promise<KnowledgeDocument>
  importKnowledgeDocumentsFromDialog: (kbId: string) => Promise<KnowledgeDocument[]>
  updateKnowledgeDocument: (
    kbId: string,
    id: string,
    input: UpdateKnowledgeDocumentInput
  ) => Promise<KnowledgeDocument>
  deleteKnowledgeDocument: (kbId: string, id: string) => Promise<void>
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
    set({ sessions, activeSessionDetail: detail, busy: false })
  } catch (err) {
    set({ error: formatErrorMessage(err), busy: false })
  }
}

export const useAppStore = create<AppState>((set, get) => ({
  initialized: false,
  busy: false,
  error: null,
  activeNav: 'interviews',
  settings: DEFAULT_APP_SETTINGS,
  llmConfig: DEFAULT_LLM_CONFIG,
  asrConfig: DEFAULT_ASR_CONFIG,
  audioCaptureStatus: DEFAULT_AUDIO_CAPTURE_STATUS,
  interimTranscripts: {},
  sessions: [],
  activeSessionDetail: null,
  streamingQa: null,
  resumes: [],
  knowledgeBases: [],
  knowledgeDocumentsByKbId: {},

  bootstrap: async () => {
    try {
      set({ busy: true, error: null })
      const [settings, llmConfig, asrConfig, audioCaptureStatus, sessions, resumes, knowledgeBases] =
        await Promise.all([
          window.interviewAssist.getSettings(),
          window.interviewAssist.getLlmConfig(),
          window.interviewAssist.getAsrConfig(),
          window.interviewAssist.getAudioCaptureStatus(),
          window.interviewAssist.listSessions(),
          window.interviewAssist.listResumes(),
          window.interviewAssist.listKnowledgeBases()
        ])
      set({
        settings,
        llmConfig,
        asrConfig,
        audioCaptureStatus,
        sessions,
        resumes,
        knowledgeBases,
        initialized: true,
        busy: false
      })
    } catch (err) {
      set({ error: formatErrorMessage(err), initialized: true, busy: false })
    }
  },

  setActiveNav: (nav) => {
    set({ activeNav: nav })
  },

  clearError: () => {
    set({ error: null })
  },

  updateSettings: async (patch) => {
    try {
      set({ error: null })
      const settings = await window.interviewAssist.updateSettings(patch)
      set({ settings })
      if (patch.micDeviceId !== undefined) {
        const status = get().audioCaptureStatus
        if (status.active) {
          await rendererAudioCapture.sync(
            status.active,
            status.captureMode,
            status.transcribeMyVoice,
            (channel, pcmBytes) => window.interviewAssist.pushAudioPcm(channel, pcmBytes),
            settings.micDeviceId
          )
        }
      }
    } catch (err) {
      set({ error: formatErrorMessage(err) })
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

  testLlmConnection: async (override) => {
    return window.interviewAssist.testLlmConnection(override)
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
    set({ error: null })
    try {
      const status = await window.interviewAssist.startAudioCapture(sessionId)
      set({ audioCaptureStatus: status, interimTranscripts: {} })
      await rendererAudioCapture.sync(
        status.active,
        status.captureMode,
        status.transcribeMyVoice,
        (channel, pcmBytes) => window.interviewAssist.pushAudioPcm(channel, pcmBytes),
        get().settings.micDeviceId
      )
    } catch (err) {
      rendererAudioCapture.stopAll()
      await window.interviewAssist.stopAudioCapture().catch(() => {})
      set({
        audioCaptureStatus: DEFAULT_AUDIO_CAPTURE_STATUS,
        interimTranscripts: {},
        error: formatErrorMessage(err)
      })
    }
  },

  stopAudioCapture: async () => {
    rendererAudioCapture.stopAll()
    try {
      const status = await window.interviewAssist.stopAudioCapture()
      set({ audioCaptureStatus: status, interimTranscripts: {} })
    } catch (err) {
      set({
        audioCaptureStatus: DEFAULT_AUDIO_CAPTURE_STATUS,
        interimTranscripts: {},
        error: formatErrorMessage(err)
      })
    }
  },

  handleTranscriptStreamEvent: (event) => {
    if (event.type === 'status') {
      set({
        audioCaptureStatus: event.status,
        ...(event.status.active ? {} : { interimTranscripts: {} })
      })
      void rendererAudioCapture
        .sync(
          event.status.active,
          event.status.captureMode,
          event.status.transcribeMyVoice,
          (channel, pcmBytes) => window.interviewAssist.pushAudioPcm(channel, pcmBytes),
          get().settings.micDeviceId
        )
        .catch((err) => {
          set({ error: formatErrorMessage(err) })
        })
      return
    }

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

    if (event.type === 'error') {
      set({ error: event.message })
    }
  },

  openSession: async (id) => {
    try {
      set({ busy: true, error: null })
      const detail = await window.interviewAssist.getSessionDetail(id)
      set({
        activeSessionDetail: detail,
        activeNav: 'interviews',
        busy: false
      })
    } catch (err) {
      set({ error: formatErrorMessage(err), busy: false })
    }
  },

  closeSession: () => {
    set({ activeSessionDetail: null })
  },

  createSession: async (input) => {
    set({ busy: true, error: null })
    try {
      const created = await window.interviewAssist.createSession(input)
      const [sessions, detail] = await Promise.all([
        window.interviewAssist.listSessions(),
        window.interviewAssist.getSessionDetail(created.id)
      ])
      set({
        sessions,
        activeSessionDetail: detail,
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
      set({ error: formatErrorMessage(err), streamingQa: null })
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
      }
    } catch (err) {
      set({ error: formatErrorMessage(err), streamingQa: null })
      throw err
    }
  },

  handleQaStreamEvent: (event) => {
    if (event.type === 'start') {
      set({
        streamingQa: {
          requestId: event.requestId,
          sessionId: event.sessionId,
          sequenceNo: event.sequenceNo,
          questionText: event.questionText,
          triggerType: event.triggerType,
          sourceBadges: event.sourceBadges,
          rawAnswer: '',
          briefAnswer: '',
          detailedAnswer: ''
        }
      })
      return
    }

    if (event.type === 'delta') {
      const current = get().streamingQa
      if (!current || current.requestId !== event.requestId) return
      set({
        streamingQa: {
          ...current,
          rawAnswer: event.rawAnswer,
          briefAnswer: event.briefAnswer,
          detailedAnswer: event.detailedAnswer
        }
      })
      return
    }

    if (event.type === 'done') {
      const detail = get().activeSessionDetail
      const nextDetail =
        detail && detail.session.id === event.sessionId
          ? {
              ...detail,
              qaRecords: detail.qaRecords.some((r) => r.id === event.record.id)
                ? detail.qaRecords
                : [...detail.qaRecords, event.record]
            }
          : detail

      set({
        activeSessionDetail: nextDetail,
        streamingQa: null
      })
      return
    }

    if (event.type === 'error') {
      set({
        streamingQa: null,
        error: event.message
      })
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

  importResumeFromDialog: async () => {
    set({ error: null })
    const paths = await window.interviewAssist.pickDocumentFiles({
      title: '导入简历（PDF / Markdown）',
      multi: false
    })
    if (paths.length === 0) return null

    set({ busy: true, error: null })
    try {
      const imported = await window.interviewAssist.importResumeFile(paths[0])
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

  importKnowledgeDocumentsFromDialog: async (kbId) => {
    set({ error: null })
    const paths = await window.interviewAssist.pickDocumentFiles({
      title: '导入知识文档（PDF / Markdown）',
      multi: true
    })
    if (paths.length === 0) return []

    set({ busy: true, error: null })
    const imported: KnowledgeDocument[] = []
    try {
      for (const filePath of paths) {
        imported.push(await window.interviewAssist.importKnowledgeDocumentFile(kbId, filePath))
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

  deleteKnowledgeDocument: async (kbId, id) => {
    set({ busy: true, error: null })
    try {
      await window.interviewAssist.deleteKnowledgeDocument(id)
      await refreshKnowledgeBaseDocs(set, kbId)
      set({ busy: false })
    } catch (err) {
      set({ error: formatErrorMessage(err), busy: false })
    }
  }
}))
