import type {
  AppSettings,
  CreateInterviewSessionInput,
  InterviewSession,
  InterviewSessionDetail,
  UpdateAppSettingsInput,
  UpdateInterviewSessionInput
} from './domain'

export const IPC_CHANNELS = {
  SETTINGS_GET: 'settings:get',
  SETTINGS_UPDATE: 'settings:update',
  SESSIONS_LIST: 'sessions:list',
  SESSIONS_GET: 'sessions:get',
  SESSIONS_CREATE: 'sessions:create',
  SESSIONS_UPDATE: 'sessions:update',
  SESSIONS_END: 'sessions:end',
  SESSIONS_RESUME: 'sessions:resume',
  SESSIONS_DELETE: 'sessions:delete'
} as const

export interface InterviewAssistApi {
  getSettings(): Promise<AppSettings>
  updateSettings(patch: UpdateAppSettingsInput): Promise<AppSettings>
  listSessions(): Promise<InterviewSession[]>
  getSessionDetail(id: string): Promise<InterviewSessionDetail | null>
  createSession(input?: CreateInterviewSessionInput): Promise<InterviewSession>
  updateSession(id: string, input: UpdateInterviewSessionInput): Promise<InterviewSession>
  endSession(id: string): Promise<InterviewSession>
  resumeSession(id: string): Promise<InterviewSession>
  deleteSession(id: string): Promise<void>
}
