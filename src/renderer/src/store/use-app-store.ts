import { create } from 'zustand'
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type CreateInterviewSessionInput,
  type InterviewSession,
  type InterviewSessionDetail,
  type NavSection,
  type UpdateAppSettingsInput,
  type UpdateInterviewSessionInput
} from '@shared/domain'

interface AppState {
  initialized: boolean
  busy: boolean
  error: string | null
  activeNav: NavSection
  settings: AppSettings
  sessions: InterviewSession[]
  activeSessionDetail: InterviewSessionDetail | null
  bootstrap: () => Promise<void>
  setActiveNav: (nav: NavSection) => void
  clearError: () => void
  updateSettings: (patch: UpdateAppSettingsInput) => Promise<void>
  openSession: (id: string) => Promise<void>
  closeSession: () => void
  createSession: (input?: CreateInterviewSessionInput) => Promise<InterviewSession>
  updateSession: (id: string, input: UpdateInterviewSessionInput) => Promise<void>
  endSession: (id: string) => Promise<void>
  resumeSession: (id: string) => Promise<void>
  deleteSession: (id: string) => Promise<void>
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
  sessions: [],
  activeSessionDetail: null,

  bootstrap: async () => {
    try {
      set({ busy: true, error: null })
      const [settings, sessions] = await Promise.all([
        window.interviewAssist.getSettings(),
        window.interviewAssist.listSessions()
      ])
      set({ settings, sessions, initialized: true, busy: false })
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
  }
}))
