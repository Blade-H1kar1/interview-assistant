import { z } from 'zod'

export const ThemeModeSchema = z.enum(['light', 'dark'])
export type ThemeMode = z.infer<typeof ThemeModeSchema>

export const NavSectionSchema = z.enum(['interviews', 'resumes', 'knowledgeBases', 'settings'])
export type NavSection = z.infer<typeof NavSectionSchema>

export const CaptureModeSchema = z.enum(['dual', 'mic'])
export type CaptureMode = z.infer<typeof CaptureModeSchema>

export const TranscriptPolishLevelSchema = z.enum(['off', 'standard', 'advanced'])
export type TranscriptPolishLevel = z.infer<typeof TranscriptPolishLevelSchema>

export const ManualSpeakerSchema = z.enum(['interviewer', 'me'])
export type ManualSpeaker = z.infer<typeof ManualSpeakerSchema>

export const UpdateTranscriptSpeakerInputSchema = z.object({
  sessionId: z.string().min(1),
  segmentId: z.string().min(1),
  speaker: ManualSpeakerSchema
})
export type UpdateTranscriptSpeakerInput = z.infer<typeof UpdateTranscriptSpeakerInputSchema>

export const SpeakerSchema = z.enum(['interviewer', 'me', 'unknown'])
export type Speaker = z.infer<typeof SpeakerSchema>

export const SPEAKER_LABEL: Record<Speaker, string> = {
  interviewer: '面试官',
  me: '我',
  unknown: '未区分'
}

export function formatTimestampMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(totalSec / 60)
  const seconds = totalSec % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

export const InterviewSessionStatusSchema = z.enum(['active', 'ended'])
export type InterviewSessionStatus = z.infer<typeof InterviewSessionStatusSchema>

export const QaTriggerTypeSchema = z.enum(['manual', 'keyword', 'silence', 'screenshot', 'text'])
export type QaTriggerType = z.infer<typeof QaTriggerTypeSchema>

export const KNOWLEDGE_DIRECT_INJECTION_CHAR_LIMIT = 6000
export const KNOWLEDGE_PINNED_WARN_CHAR_LIMIT = 4000
export const KNOWLEDGE_PINNED_HARD_CAP = 8000

export const DocumentSourceTypeSchema = z.enum(['pdf', 'markdown', 'manual'])
export type DocumentSourceType = z.infer<typeof DocumentSourceTypeSchema>

export const PdfParseModeSchema = z.enum(['smart', 'local'])
export type PdfParseMode = z.infer<typeof PdfParseModeSchema>

export type PdfParseEffectiveMethod = 'vision' | 'local-llm' | 'local'

export interface DocumentFileInspection {
  filePath: string
  fileName: string
  sourceType: Exclude<DocumentSourceType, 'manual'>
  pageCount?: number
}

export const ImportDocumentOptionsSchema = z.object({
  pdfParseMode: PdfParseModeSchema.optional()
})
export type ImportDocumentOptions = z.infer<typeof ImportDocumentOptionsSchema>

export interface Resume {
  id: string
  title: string
  sourceType: DocumentSourceType
  content: string
  hotwords: string[]
  createdAt: string
  updatedAt: string
  importNotice?: string
}

export const CreateResumeInputSchema = z.object({
  title: z.string().optional(),
  content: z.string(),
  sourceType: DocumentSourceTypeSchema.optional(),
  hotwords: z.array(z.string()).optional()
})
export type CreateResumeInput = z.infer<typeof CreateResumeInputSchema>

export const UpdateResumeInputSchema = z.object({
  title: z.string().optional(),
  content: z.string().optional(),
  hotwords: z.array(z.string()).optional()
})
export type UpdateResumeInput = z.infer<typeof UpdateResumeInputSchema>

export interface KnowledgeBase {
  id: string
  name: string
  description: string
  hotwords: string[]
  documentCount: number
  totalCharCount: number
  createdAt: string
  updatedAt: string
}

export const CreateKnowledgeBaseInputSchema = z.object({
  name: z.string().trim().min(1, '请填写知识库名称'),
  description: z.string().optional(),
  hotwords: z.array(z.string()).optional()
})
export type CreateKnowledgeBaseInput = z.infer<typeof CreateKnowledgeBaseInputSchema>

export const UpdateKnowledgeBaseInputSchema = z.object({
  name: z.string().trim().min(1, '知识库名称不能为空').optional(),
  description: z.string().optional(),
  hotwords: z.array(z.string()).optional()
})
export type UpdateKnowledgeBaseInput = z.infer<typeof UpdateKnowledgeBaseInputSchema>

export type KnowledgeEnrichmentStatus = 'none' | 'enriching' | 'enriched'

export interface KnowledgeDocument {
  id: string
  kbId: string
  title: string
  sourceType: DocumentSourceType
  content: string
  charCount: number
  isPinned: boolean
  enrichmentStatus?: KnowledgeEnrichmentStatus
  totalChunks?: number
  enrichedChunks?: number
  createdAt: string
  updatedAt: string
  importNotice?: string
}

export const CreateKnowledgeDocumentInputSchema = z.object({
  kbId: z.string().min(1),
  title: z.string().optional(),
  content: z.string(),
  sourceType: DocumentSourceTypeSchema.optional(),
  isPinned: z.boolean().optional()
})
export type CreateKnowledgeDocumentInput = z.infer<typeof CreateKnowledgeDocumentInputSchema>

export const UpdateKnowledgeDocumentInputSchema = z.object({
  title: z.string().optional(),
  content: z.string().optional(),
  isPinned: z.boolean().optional()
})
export type UpdateKnowledgeDocumentInput = z.infer<typeof UpdateKnowledgeDocumentInputSchema>

export interface JobContext {
  title: string
  position: string
  jd: string
}

export interface InterviewSession extends JobContext {
  id: string
  resumeId: string | null
  mountedKbIds: string[]
  hotwords: string[]
  status: InterviewSessionStatus
  captureMode: CaptureMode
  qaCount: number
  createdAt: string
  updatedAt: string
}

const SessionFieldsInputSchema = z.object({
  title: z.string().optional(),
  position: z.string().optional(),
  jd: z.string().optional(),
  resumeId: z.string().nullable().optional(),
  mountedKbIds: z.array(z.string()).optional(),
  hotwords: z.array(z.string()).optional(),
  captureMode: CaptureModeSchema.optional()
})

export const HotwordExtractTargetTypeSchema = z.enum(['resume', 'knowledgeBase', 'session'])
export type HotwordExtractTargetType = z.infer<typeof HotwordExtractTargetTypeSchema>

export const ExtractHotwordsInputSchema = z.object({
  targetType: HotwordExtractTargetTypeSchema,
  targetId: z.string().min(1)
})
export type ExtractHotwordsInput = z.infer<typeof ExtractHotwordsInputSchema>

export interface ExtractHotwordsResult {
  targetType: HotwordExtractTargetType
  targetId: string
  hotwords: string[]
}

export const CreateInterviewSessionInputSchema = SessionFieldsInputSchema.optional()
export type CreateInterviewSessionInput = z.infer<typeof CreateInterviewSessionInputSchema>

export const UpdateInterviewSessionInputSchema = SessionFieldsInputSchema
export type UpdateInterviewSessionInput = z.infer<typeof UpdateInterviewSessionInputSchema>

export interface TranscriptSegment {
  rawText?: string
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

export const AnswerModeSchema = z.enum(['fast', 'standard'])
export type AnswerMode = z.infer<typeof AnswerModeSchema>

export const MIN_FAST_ANSWER_CHARS = 60
export const MAX_FAST_ANSWER_CHARS = 160
export const DEFAULT_FAST_ANSWER_CHARS = 90
export const MIN_STANDARD_ANSWER_CHARS = 140
export const MAX_STANDARD_ANSWER_CHARS = 360
export const DEFAULT_STANDARD_ANSWER_CHARS = 200

export const AnswerStyleSchema = z.enum(['default', 'formal', 'custom'])
export type AnswerStyle = z.infer<typeof AnswerStyleSchema>

export const ReasoningEffortSchema = z.enum(['none', 'low', 'high'])
export type ReasoningEffort = z.infer<typeof ReasoningEffortSchema>

export const OfflineLlmEngineSchema = z.enum(['api', 'codex', 'agy', 'custom'])
export type OfflineLlmEngine = z.infer<typeof OfflineLlmEngineSchema>

export const TestOfflineCliInputSchema = z.object({
  engine: z.enum(['codex', 'agy', 'custom']),
  customCommand: z.string().optional()
})
export type TestOfflineCliInput = z.infer<typeof TestOfflineCliInputSchema>

export interface OfflineCliTestResult {
  ok: boolean
  message: string
  latencyMs?: number
}

export const MIN_SILENCE_TIMEOUT_MS = 0
export const MAX_SILENCE_TIMEOUT_MS = 1000
export const DEFAULT_SILENCE_TIMEOUT_MS = 500
export const MIN_TRIGGER_CHAR_COUNT = 2
export const MAX_TRIGGER_CHAR_COUNT = 20
export const DEFAULT_MIN_TRIGGER_CHAR_COUNT = 6

export const WindowModeSchema = z.enum(['main', 'floating'])
export type WindowMode = z.infer<typeof WindowModeSchema>

export const MIN_FLOATING_OPACITY = 0.35
export const MAX_FLOATING_OPACITY = 1
export const DEFAULT_FLOATING_OPACITY = 0.96
export const MIN_UI_FONT_SCALE = 0.85
export const MAX_UI_FONT_SCALE = 1.25
export const DEFAULT_UI_FONT_SCALE = 1
export const DEFAULT_FLOATING_WIDTH = 580
export const DEFAULT_FLOATING_HEIGHT = 420

export const FloatingWindowBoundsSchema = z.object({
  x: z.number().int().optional(),
  y: z.number().int().optional(),
  width: z.number().int().min(320).max(7680),
  height: z.number().int().min(180).max(4320)
})
export type FloatingWindowBounds = z.infer<typeof FloatingWindowBoundsSchema>

export const DEFAULT_FLOATING_BOUNDS: FloatingWindowBounds = {
  width: DEFAULT_FLOATING_WIDTH,
  height: DEFAULT_FLOATING_HEIGHT
}

export const ShortcutActionSchema = z.enum([
  'quickAnswer',
  'toggleFloating',
  'screenshotQa',
  'prevQuestion',
  'nextQuestion',
  'toggleClickThrough'
])
export type ShortcutAction = z.infer<typeof ShortcutActionSchema>

export const GlobalShortcutsSchema = z.object({
  quickAnswer: z.string(),
  toggleFloating: z.string(),
  screenshotQa: z.string(),
  prevQuestion: z.string(),
  nextQuestion: z.string(),
  toggleClickThrough: z.string()
})
export type GlobalShortcuts = z.infer<typeof GlobalShortcutsSchema>

export const DEFAULT_GLOBAL_SHORTCUTS: GlobalShortcuts = {
  quickAnswer: 'Alt+Q',
  toggleFloating: 'Alt+F',
  screenshotQa: 'Alt+S',
  prevQuestion: 'Alt+Left',
  nextQuestion: 'Alt+Right',
  toggleClickThrough: 'Alt+T'
}

export interface DesktopWindowState {
  mode: WindowMode
  activeSessionId: string | null
  contentProtectionEnabled: boolean
  alwaysOnTop: boolean
  floatingOpacity: number
  floatingClickThrough: boolean
  shortcutErrors: Partial<Record<ShortcutAction, string>>
}

export const DEFAULT_DESKTOP_WINDOW_STATE: DesktopWindowState = {
  mode: 'main',
  activeSessionId: null,
  contentProtectionEnabled: true,
  alwaysOnTop: false,
  floatingOpacity: DEFAULT_FLOATING_OPACITY,
  floatingClickThrough: false,
  shortcutErrors: {}
}

export interface StreamingQaSnapshot {
  interrupted?: boolean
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

export const DEFAULT_TRIGGER_PHRASES: string[] = [
  '我想想',
  '我思考一下',
  '让我想一下',
  'Let me think',
  'Good question'
]

export const AppSettingsSchema = z.object({
  theme: ThemeModeSchema,
  uiFontScale: z.number().min(MIN_UI_FONT_SCALE).max(MAX_UI_FONT_SCALE),
  contentProtectionEnabled: z.boolean(),
  alwaysOnTop: z.boolean(),
  floatingOpacity: z.number().min(MIN_FLOATING_OPACITY).max(MAX_FLOATING_OPACITY),
  floatingClickThrough: z.boolean(),
  floatingShowLiveTranscript: z.boolean(),
  floatingBounds: FloatingWindowBoundsSchema,
  shortcuts: GlobalShortcutsSchema,
  answerMode: AnswerModeSchema,
  answerStyle: AnswerStyleSchema,
  customStylePrompt: z.string(),
  answerFontSize: z.number().int().min(12).max(24),
  fastAnswerMaxChars: z.number().int().min(MIN_FAST_ANSWER_CHARS).max(MAX_FAST_ANSWER_CHARS),
  standardAnswerMaxChars: z
    .number()
    .int()
    .min(MIN_STANDARD_ANSWER_CHARS)
    .max(MAX_STANDARD_ANSWER_CHARS),
  fastReasoningEffort: ReasoningEffortSchema,
  standardReasoningEffort: ReasoningEffortSchema,
  transcribeMyVoice: z.boolean(),
  singleMicAiSpeakerEnabled: z.boolean(),
  transcriptPolishLevel: TranscriptPolishLevelSchema,
  micDeviceId: z.string(),
  keywordTriggerEnabled: z.boolean(),
  silenceTriggerEnabled: z.boolean(),
  triggerPhrases: z.array(z.string()),
  silenceTimeoutMs: z.number().int().min(MIN_SILENCE_TIMEOUT_MS).max(MAX_SILENCE_TIMEOUT_MS),
  minTriggerCharCount: z.number().int().min(MIN_TRIGGER_CHAR_COUNT).max(MAX_TRIGGER_CHAR_COUNT),
  offlineLlmEngine: OfflineLlmEngineSchema,
  offlineCliCommand: z.string(),
  autoEnrichKnowledgeIndex: z.boolean()
})

export type AppSettings = z.infer<typeof AppSettingsSchema>

export const UpdateAppSettingsInputSchema = AppSettingsSchema.partial().extend({
  shortcuts: GlobalShortcutsSchema.partial().optional()
})
export type UpdateAppSettingsInput = z.infer<typeof UpdateAppSettingsInputSchema>

export const DEFAULT_APP_SETTINGS: AppSettings = {
  theme: 'light',
  uiFontScale: DEFAULT_UI_FONT_SCALE,
  contentProtectionEnabled: true,
  alwaysOnTop: false,
  floatingOpacity: DEFAULT_FLOATING_OPACITY,
  floatingClickThrough: false,
  floatingShowLiveTranscript: true,
  floatingBounds: { ...DEFAULT_FLOATING_BOUNDS },
  shortcuts: { ...DEFAULT_GLOBAL_SHORTCUTS },
  answerMode: 'standard',
  answerStyle: 'default',
  customStylePrompt: '',
  answerFontSize: 15,
  fastAnswerMaxChars: DEFAULT_FAST_ANSWER_CHARS,
  standardAnswerMaxChars: DEFAULT_STANDARD_ANSWER_CHARS,
  fastReasoningEffort: 'none',
  standardReasoningEffort: 'none',
  transcribeMyVoice: false,
  singleMicAiSpeakerEnabled: true,
  transcriptPolishLevel: 'off',
  micDeviceId: '',
  keywordTriggerEnabled: false,
  silenceTriggerEnabled: false,
  triggerPhrases: [...DEFAULT_TRIGGER_PHRASES],
  silenceTimeoutMs: DEFAULT_SILENCE_TIMEOUT_MS,
  minTriggerCharCount: DEFAULT_MIN_TRIGGER_CHAR_COUNT,
  offlineLlmEngine: 'api',
  offlineCliCommand: '',
  autoEnrichKnowledgeIndex: true
}

export type TurnPhase = 'listening' | 'answering' | 'user_speaking'

export type DesktopEvent =
  | {
      type: 'windowState'
      state: DesktopWindowState
    }
  | {
      type: 'settingsChanged'
      settings: AppSettings
    }
  | {
      type: 'sessionChanged'
      sessionId: string
    }
  | {
      type: 'shortcutAction'
      action: ShortcutAction
      sessionId: string | null
      message?: string
    }
  | {
      type: 'turnPhase'
      sessionId: string | null
      phase: TurnPhase
    }
  | {
      type: 'knowledgeDocumentUpdated'
      document: KnowledgeDocument
    }

export function isMicTranscriptionRequired(
  settings: Pick<AppSettings, 'transcribeMyVoice' | 'keywordTriggerEnabled'>
): boolean {
  return settings.transcribeMyVoice || settings.keywordTriggerEnabled
}

export const LLM_OVERRIDE_ROLES = ['vision', 'offline', 'refine'] as const
export type LlmOverrideRole = (typeof LLM_OVERRIDE_ROLES)[number]
export type LlmConnectionTarget = 'primary' | LlmOverrideRole

export interface LlmRoleConfigSummary {
  baseUrl: string
  model: string
  hasApiKey: boolean
  apiKeyMask: string
}

export type LlmVisionConfigSummary = LlmRoleConfigSummary

export const DEFAULT_LLM_ROLE_CONFIG: LlmRoleConfigSummary = {
  baseUrl: '',
  model: '',
  hasApiKey: false,
  apiKeyMask: ''
}

export const DEFAULT_LLM_VISION_CONFIG: LlmRoleConfigSummary = DEFAULT_LLM_ROLE_CONFIG

export interface LlmConfigSummary {
  baseUrl: string
  model: string
  hasApiKey: boolean
  apiKeyMask: string
  vision: LlmRoleConfigSummary
  offline: LlmRoleConfigSummary
  refine: LlmRoleConfigSummary
}

export const DEFAULT_LLM_BASE_URL = 'https://api.openai.com/v1'

export const DEFAULT_LLM_CONFIG: LlmConfigSummary = {
  baseUrl: DEFAULT_LLM_BASE_URL,
  model: '',
  hasApiKey: false,
  apiKeyMask: '',
  vision: { ...DEFAULT_LLM_ROLE_CONFIG },
  offline: { ...DEFAULT_LLM_ROLE_CONFIG },
  refine: { ...DEFAULT_LLM_ROLE_CONFIG }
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

export const UpdateLlmRoleConfigInputSchema = z.object({
  baseUrl: z.string().optional(),
  model: z.string().optional(),
  apiKey: z.string().optional()
})
export type UpdateLlmRoleConfigInput = z.infer<typeof UpdateLlmRoleConfigInputSchema>

export const UpdateLlmVisionConfigInputSchema = UpdateLlmRoleConfigInputSchema
export type UpdateLlmVisionConfigInput = UpdateLlmRoleConfigInput

export const UpdateLlmConfigInputSchema = z.object({
  baseUrl: z.string().optional(),
  model: z.string().optional(),
  apiKey: z.string().optional(),
  vision: UpdateLlmRoleConfigInputSchema.optional(),
  offline: UpdateLlmRoleConfigInputSchema.optional(),
  refine: UpdateLlmRoleConfigInputSchema.optional()
})

export type UpdateLlmConfigInput = z.infer<typeof UpdateLlmConfigInputSchema>

export interface LlmConnectionTestResult {
  ok: boolean
  message: string
  latencyMs?: number
}

export const AskQuestionInputSchema = z
  .object({
    sessionId: z.string().min(1),
    questionText: z.string().optional(),
    imageDataUrl: z.string().optional(),
    triggerType: QaTriggerTypeSchema.optional(),
    segmentId: z.string().min(1).optional()
  })
  .refine((data) => Boolean((data.questionText ?? '').trim() || (data.imageDataUrl ?? '').trim()), {
    message: '请输入提问内容或附加图片'
  })

export type AskQuestionInput = z.input<typeof AskQuestionInputSchema>

export const ExportSessionMarkdownInputSchema = z.object({
  sessionId: z.string().min(1),
  includeTranscripts: z.boolean().optional().default(false)
})

export type ExportSessionMarkdownInput = z.input<typeof ExportSessionMarkdownInputSchema>

export interface ExportSessionMarkdownResult {
  canceled: boolean
  filePath?: string
}

export type QaStreamEvent =
  | {
      type: 'checking'
      requestId: string
      sessionId: string
    }
  | {
      type: 'skipped'
      requestId: string
      sessionId: string
    }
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
      type: 'aborted'
      requestId: string
      sessionId: string
    }
  | {
      type: 'error'
      requestId: string
      sessionId: string
      message: string
    }

export const AsrProviderTypeSchema = z.enum(['tencent', 'dashscope'])
export type AsrProviderType = z.infer<typeof AsrProviderTypeSchema>

export const DashscopeAsrModelSchema = z
  .string()
  .trim()
  .min(1, '请填写阿里云百炼实时识别模型名称')
export type DashscopeAsrModel = z.infer<typeof DashscopeAsrModelSchema>

export const AudioChannelSchema = z.enum(['system', 'mic'])
export type AudioChannel = z.infer<typeof AudioChannelSchema>

export const DEFAULT_TENCENT_ENGINE_MODEL = '16k_zh'
export const DEFAULT_DASHSCOPE_ASR_MODEL: DashscopeAsrModel = 'qwen-audio-3.1-asr-flash-streaming'

export interface TencentAsrConfigSummary {
  appId: string
  secretId: string
  hasSecretKey: boolean
  secretKeyMask: string
  engineModelType: string
}

export interface DashscopeAsrConfigSummary {
  model: DashscopeAsrModel
  hasApiKey: boolean
  apiKeyMask: string
  vocabularyId: string
}

export interface AsrConfigSummary {
  provider: AsrProviderType
  tencent: TencentAsrConfigSummary
  dashscope: DashscopeAsrConfigSummary
  hotwords: string[]
}

export const DEFAULT_ASR_CONFIG: AsrConfigSummary = {
  provider: 'tencent',
  tencent: {
    appId: '',
    secretId: '',
    hasSecretKey: false,
    secretKeyMask: '',
    engineModelType: DEFAULT_TENCENT_ENGINE_MODEL
  },
  dashscope: {
    model: DEFAULT_DASHSCOPE_ASR_MODEL,
    hasApiKey: false,
    apiKeyMask: '',
    vocabularyId: ''
  },
  hotwords: []
}

export function isAsrConfigReady(config: AsrConfigSummary): boolean {
  if (config.provider === 'tencent') {
    return Boolean(
      config.tencent.appId.trim() &&
        config.tencent.secretId.trim() &&
        config.tencent.hasSecretKey
    )
  }
  return Boolean(config.dashscope.model.trim() && config.dashscope.hasApiKey)
}

export const UpdateAsrConfigInputSchema = z.object({
  provider: AsrProviderTypeSchema.optional(),
  tencent: z
    .object({
      appId: z.string().optional(),
      secretId: z.string().optional(),
      secretKey: z.string().optional(),
      engineModelType: z.string().optional()
    })
    .optional(),
  dashscope: z
    .object({
      model: DashscopeAsrModelSchema.optional(),
      apiKey: z.string().optional(),
      vocabularyId: z.string().optional()
    })
    .optional(),
  hotwords: z.array(z.string()).optional()
})
export type UpdateAsrConfigInput = z.infer<typeof UpdateAsrConfigInputSchema>

export interface AsrConnectionTestResult {
  ok: boolean
  message: string
  latencyMs?: number
}

export interface AudioCaptureStatus {
  sessionId: string | null
  active: boolean
  captureMode: CaptureMode
  transcribeMyVoice: boolean
  connectedChannels: AudioChannel[]
  reconnectingChannels?: AudioChannel[]
}

export const DEFAULT_AUDIO_CAPTURE_STATUS: AudioCaptureStatus = {
  sessionId: null,
  active: false,
  captureMode: 'dual',
  transcribeMyVoice: false,
  connectedChannels: []
}

export function resolveDesiredAudioChannels(
  captureMode: CaptureMode,
  transcribeMyVoice: boolean
): AudioChannel[] {
  if (captureMode === 'mic') {
    return ['mic']
  }
  return transcribeMyVoice ? ['system', 'mic'] : ['system']
}

export type TranscriptStreamEvent =
  | {
      type: 'interim'
      sessionId: string
      channel: AudioChannel
      speaker: Speaker
      text: string
      startMs: number
      endMs: number
    }
  | {
      type: 'interimCleared'
      sessionId: string
      channel: AudioChannel
    }
  | {
      type: 'final'
      sessionId: string
      channel: AudioChannel
      segment: TranscriptSegment
    }
  | {
      type: 'status'
      status: AudioCaptureStatus
    }
  | {
      type: 'segmentUpdated'
      rawText?: string
      sessionId: string
      segmentId: string
      speaker?: Speaker
      text?: string
    }
  | {
      type: 'segmentRemoved'
      sessionId: string
      segmentId: string
    }
  | {
      type: 'reconnecting'
      sessionId: string
      channel: AudioChannel
      attempt: number
      maxAttempts: number
      reason?: string
    }
  | {
      type: 'reconnected'
      sessionId: string
      channel: AudioChannel
    }
  | {
      type: 'error'
      sessionId: string | null
      channel?: AudioChannel
      message: string
    }

export const VOICEPRINT_MODEL_FILE_NAME = '3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx'
export const VOICEPRINT_SAMPLE_RATE = 16_000
export const VOICEPRINT_BYTES_PER_SAMPLE = 2
export const VOICEPRINT_PCM_BYTES_PER_MS = (VOICEPRINT_SAMPLE_RATE * VOICEPRINT_BYTES_PER_SAMPLE) / 1000
export const VOICEPRINT_MIN_SEGMENT_MS = 1200
export const VOICEPRINT_ENROLL_MIN_MS = 3000
export const VOICEPRINT_ENROLL_RECOMMENDED_MS = 10000
export const VOICEPRINT_ENROLL_MAX_MS = 60000
export const MIN_VOICEPRINT_THRESHOLD = 0.3
export const MAX_VOICEPRINT_THRESHOLD = 0.85
export const DEFAULT_VOICEPRINT_THRESHOLD = 0.55

export const VoiceprintModelStatusSchema = z.enum(['ready', 'missing', 'unavailable'])
export type VoiceprintModelStatus = z.infer<typeof VoiceprintModelStatusSchema>

export interface VoiceprintProfileItem {
  id: string
  name: string
  threshold: number
  embeddingDim: number
  updatedAt: string
}

export interface VoiceprintEnrollOptions {
  name?: string
  profileId?: string
}

export interface VoiceprintDownloadProgress {
  status: 'downloading' | 'validating' | 'done' | 'error'
  receivedBytes: number
  totalBytes: number | null
  percent: number | null
  message?: string
}

export interface VoiceprintProfileSummary {
  enrolled: boolean
  activeProfileId: string | null
  profiles: VoiceprintProfileItem[]
  name: string
  threshold: number
  embeddingDim: number
  updatedAt: string | null
  modelStatus: VoiceprintModelStatus
  modelPath: string
  modelSizeBytes: number | null
  modelError?: string
}

export const DEFAULT_VOICEPRINT_PROFILE_SUMMARY: VoiceprintProfileSummary = {
  enrolled: false,
  activeProfileId: null,
  profiles: [],
  name: '我的声纹模板',
  threshold: DEFAULT_VOICEPRINT_THRESHOLD,
  embeddingDim: 0,
  updatedAt: null,
  modelStatus: 'missing',
  modelPath: '',
  modelSizeBytes: null
}

export interface VoiceprintMatchResult {
  similarity: number
  matched: boolean
  threshold: number
  durationMs: number
}

export const UpdateVoiceprintThresholdInputSchema = z.object({
  threshold: z.number().min(MIN_VOICEPRINT_THRESHOLD).max(MAX_VOICEPRINT_THRESHOLD)
})
export type UpdateVoiceprintThresholdInput = z.infer<typeof UpdateVoiceprintThresholdInputSchema>

export const PHONE_MIC_DEVICE_ID = '__phone_mic__'

export function isPhoneMicDeviceId(deviceId: string | null | undefined): boolean {
  return deviceId === PHONE_MIC_DEVICE_ID
}

export const PHONE_MIC_CANDIDATE_PORTS = [18443, 18444, 18445, 19443, 28443, 28444] as const

export type PhoneMicConnectionState =
  | 'starting'
  | 'listening'
  | 'connected'
  | 'streaming'
  | 'muted'
  | 'error'
  | 'stopped'

export interface PhoneMicNetworkOption {
  address: string
  interfaceName: string
}

export interface PhoneMicStatus {
  state: PhoneMicConnectionState
  port: number | null
  primaryPort: number
  portFallbackUsed: boolean
  selectedAddress: string | null
  availableAddresses: PhoneMicNetworkOption[]
  connectUrl: string | null
  qrCodeDataUrl: string | null
  clientConnected: boolean
  clientStreaming: boolean
  clientMuted: boolean
  clientLabel: string | null
  level: number
  errorMessage: string | null
}

export const DEFAULT_PHONE_MIC_STATUS: PhoneMicStatus = {
  state: 'starting',
  port: null,
  primaryPort: PHONE_MIC_CANDIDATE_PORTS[0],
  portFallbackUsed: false,
  selectedAddress: null,
  availableAddresses: [],
  connectUrl: null,
  qrCodeDataUrl: null,
  clientConnected: false,
  clientStreaming: false,
  clientMuted: false,
  clientLabel: null,
  level: 0,
  errorMessage: null
}

export type PhoneMicNoticeKind = 'autoSwitched' | 'disconnectedFallback'

export type PhoneMicEvent =
  | {
      type: 'status'
      status: PhoneMicStatus
    }
  | {
      type: 'level'
      level: number
    }
  | {
      type: 'notice'
      kind: PhoneMicNoticeKind
      message: string
    }
