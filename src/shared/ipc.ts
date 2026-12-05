import type {
  AppSettings,
  AskQuestionInput,
  CreateInterviewSessionInput,
  InterviewSession,
  InterviewSessionDetail,
  LlmConfigSummary,
  LlmConnectionTestResult,
  QaRecord,
  QaStreamEvent,
  UpdateAppSettingsInput,
  UpdateInterviewSessionInput,
  UpdateLlmConfigInput
} from './domain'

export const IPC_CHANNELS = {
  SETTINGS_GET: 'settings:get',
  SETTINGS_UPDATE: 'settings:update',
  LLM_CONFIG_GET: 'llm:getConfig',
  LLM_CONFIG_UPDATE: 'llm:updateConfig',
  LLM_TEST_CONNECTION: 'llm:testConnection',
  SESSIONS_LIST: 'sessions:list',
  SESSIONS_GET: 'sessions:get',
  SESSIONS_CREATE: 'sessions:create',
  SESSIONS_UPDATE: 'sessions:update',
  SESSIONS_END: 'sessions:end',
  SESSIONS_RESUME: 'sessions:resume',
  SESSIONS_DELETE: 'sessions:delete',
  QA_ASK: 'qa:ask',
  QA_STREAM_EVENT: 'qa:streamEvent'
} as const

export interface InterviewAssistApi {
  getSettings(): Promise<AppSettings>
  updateSettings(patch: UpdateAppSettingsInput): Promise<AppSettings>
  getLlmConfig(): Promise<LlmConfigSummary>
  updateLlmConfig(input: UpdateLlmConfigInput): Promise<LlmConfigSummary>
  testLlmConnection(override?: UpdateLlmConfigInput): Promise<LlmConnectionTestResult>
  listSessions(): Promise<InterviewSession[]>
  getSessionDetail(id: string): Promise<InterviewSessionDetail | null>
  createSession(input?: CreateInterviewSessionInput): Promise<InterviewSession>
  updateSession(id: string, input: UpdateInterviewSessionInput): Promise<InterviewSession>
  endSession(id: string): Promise<InterviewSession>
  resumeSession(id: string): Promise<InterviewSession>
  deleteSession(id: string): Promise<void>
  askQuestion(input: AskQuestionInput): Promise<QaRecord>
  onQaStreamEvent(listener: (event: QaStreamEvent) => void): () => void
}
