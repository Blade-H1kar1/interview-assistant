import { z } from 'zod'

export const ThemeModeSchema = z.enum(['light', 'dark'])
export type ThemeMode = z.infer<typeof ThemeModeSchema>

export const NavSectionSchema = z.enum(['interviews', 'resumes', 'knowledgeBases', 'settings'])
export type NavSection = z.infer<typeof NavSectionSchema>

export const CaptureModeSchema = z.enum(['dual', 'mic'])
export type CaptureMode = z.infer<typeof CaptureModeSchema>

export const SpeakerSchema = z.enum(['interviewer', 'me', 'unknown'])
export type Speaker = z.infer<typeof SpeakerSchema>

export const InterviewSessionStatusSchema = z.enum(['active', 'ended'])
export type InterviewSessionStatus = z.infer<typeof InterviewSessionStatusSchema>

export const QaTriggerTypeSchema = z.enum(['manual', 'keyword', 'silence', 'screenshot', 'text'])
export type QaTriggerType = z.infer<typeof QaTriggerTypeSchema>

export interface JobContext {
  title: string
  company: string
  position: string
  jd: string
  techStack: string
}

export interface InterviewSession extends JobContext {
  id: string
  resumeId: string | null
  mountedKbIds: string[]
  status: InterviewSessionStatus
  captureMode: CaptureMode
  createdAt: string
  updatedAt: string
}

const SessionFieldsInputSchema = z.object({
  title: z.string().optional(),
  company: z.string().optional(),
  position: z.string().optional(),
  jd: z.string().optional(),
  techStack: z.string().optional(),
  captureMode: CaptureModeSchema.optional()
})

export const CreateInterviewSessionInputSchema = SessionFieldsInputSchema.optional()
export type CreateInterviewSessionInput = z.infer<typeof CreateInterviewSessionInputSchema>

export const UpdateInterviewSessionInputSchema = SessionFieldsInputSchema
export type UpdateInterviewSessionInput = z.infer<typeof UpdateInterviewSessionInputSchema>

export interface TranscriptSegment {
  id: string
  sessionId: string
  speaker: Speaker
  text: string
  startMs: number
  endMs: number
  isFinal: boolean
  createdAt: string
}

export interface QaRecord {
  id: string
  sessionId: string
  sequenceNo: number
  questionText: string
  triggerType: QaTriggerType
  imagePath: string | null
  briefAnswer: string
  detailedAnswer: string
  rawAnswer: string
  sourceBadges: string[]
  createdAt: string
}

export interface InterviewSessionDetail {
  session: InterviewSession
  transcriptSegments: TranscriptSegment[]
  qaRecords: QaRecord[]
}

export const AppSettingsSchema = z.object({
  theme: ThemeModeSchema,
  contentProtectionEnabled: z.boolean(),
  alwaysOnTop: z.boolean(),
  enableBriefAnswer: z.boolean(),
  briefLengthHint: z.number().int().min(40).max(300),
  detailedLengthHint: z.number().int().min(120).max(1200),
  customStylePrompt: z.string(),
  answerFontSize: z.number().int().min(12).max(24)
})

export type AppSettings = z.infer<typeof AppSettingsSchema>

export const UpdateAppSettingsInputSchema = AppSettingsSchema.partial()
export type UpdateAppSettingsInput = z.infer<typeof UpdateAppSettingsInputSchema>

export const DEFAULT_APP_SETTINGS: AppSettings = {
  theme: 'light',
  contentProtectionEnabled: true,
  alwaysOnTop: false,
  enableBriefAnswer: true,
  briefLengthHint: 100,
  detailedLengthHint: 400,
  customStylePrompt: '',
  answerFontSize: 15
}

export interface LlmConfigSummary {
  baseUrl: string
  model: string
  hasApiKey: boolean
  apiKeyMask: string
}

export const DEFAULT_LLM_BASE_URL = 'https://api.openai.com/v1'

export const DEFAULT_LLM_CONFIG: LlmConfigSummary = {
  baseUrl: DEFAULT_LLM_BASE_URL,
  model: '',
  hasApiKey: false,
  apiKeyMask: ''
}

export function isLocalLlmBaseUrl(baseUrl: string): boolean {
  try {
    const { hostname } = new URL(baseUrl)
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1'
  } catch {
    return false
  }
}

export function isLlmConfigReady(config: LlmConfigSummary): boolean {
  return Boolean(config.model.trim()) && (config.hasApiKey || isLocalLlmBaseUrl(config.baseUrl))
}

export const UpdateLlmConfigInputSchema = z.object({
  baseUrl: z.string().optional(),
  model: z.string().optional(),
  apiKey: z.string().optional()
})

export type UpdateLlmConfigInput = z.infer<typeof UpdateLlmConfigInputSchema>

export interface LlmConnectionTestResult {
  ok: boolean
  message: string
  latencyMs?: number
}

export const AskQuestionInputSchema = z.object({
  sessionId: z.string().min(1),
  questionText: z.string().trim().min(1),
  triggerType: QaTriggerTypeSchema.optional()
})

export type AskQuestionInput = z.infer<typeof AskQuestionInputSchema>

export type QaStreamEvent =
  | {
      type: 'start'
      requestId: string
      sessionId: string
      sequenceNo: number
      questionText: string
      triggerType: QaTriggerType
      sourceBadges: string[]
    }
  | {
      type: 'delta'
      requestId: string
      sessionId: string
      delta: string
      rawAnswer: string
      briefAnswer: string
      detailedAnswer: string
    }
  | {
      type: 'done'
      requestId: string
      sessionId: string
      record: QaRecord
    }
  | {
      type: 'error'
      requestId: string
      sessionId: string
      message: string
    }
