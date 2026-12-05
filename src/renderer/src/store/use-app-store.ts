import { create } from 'zustand'
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_LLM_CONFIG,
  type AppSettings,
  type AskQuestionInput,
  type CreateInterviewSessionInput,
  type InterviewSession,
  type InterviewSessionDetail,
  type LlmConfigSummary,
  type LlmConnectionTestResult,
  type NavSection,
  type QaStreamEvent,
  type QaTriggerType,
  type UpdateAppSettingsInput,
  type UpdateInterviewSessionInput,
  type UpdateLlmConfigInput
} from '@shared/domain'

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
  sessions: InterviewSession[]
  activeSessionDetail: InterviewSessionDetail | null
  streamingQa: StreamingQaState | null
  bootstrap: () => Promise<void>
  setActiveNav: (nav: NavSection) => void
  clearError: () => void
  updateSettings: (patch: UpdateAppSettingsInput) => Promise<void>
  updateLlmConfig: (input: UpdateLlmConfigInput) => Promise<LlmConfigSummary>
  testLlmConnection: (override?: UpdateLlmConfigInput) => Promise<LlmConnectionTestResult>
  openSession: (id: string) => Promise<void>
  closeSession: () => void
  createSession: (input?: CreateInterviewSessionInput) => Promise<InterviewSession>
  updateSession: (id: string, input: UpdateInterviewSessionInput) => Promise<void>
  endSession: (id: string) => Promise<void>
  resumeSession: (id: string) => Promise<void>
  deleteSession: (id: string) => Promise<void>
  askQuestion: (input: AskQuestionInput) => Promise<void>
  handleQaStreamEvent: (event: QaStreamEvent) => void
}

function formatErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : '操作失败，请稍后重试'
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
  sessions: [],
  activeSessionDetail: null,
  streamingQa: null,

  bootstrap: async () => {
    try {
      set({ busy: true, error: null })
      const [settings, llmConfig, sessions] = await Promise.all([
        window.interviewAssist.getSettings(),
        window.interviewAssist.getLlmConfig(),
        window.interviewAssist.listSessions()
      ])
      set({ settings, llmConfig, sessions, initialized: true, busy: false })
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
  }
}))
