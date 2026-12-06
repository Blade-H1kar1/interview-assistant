import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import {
  AppSettingsSchema,
  AskQuestionInputSchema,
  CreateInterviewSessionInputSchema,
  CreateKnowledgeBaseInputSchema,
  CreateKnowledgeDocumentInputSchema,
  CreateResumeInputSchema,
  DEFAULT_APP_SETTINGS,
  DEFAULT_DASHSCOPE_ASR_MODEL,
  DEFAULT_FLOATING_BOUNDS,
  DEFAULT_GLOBAL_SHORTCUTS,
  DEFAULT_LLM_BASE_URL,
  DEFAULT_TENCENT_ENGINE_MODEL,
  DEFAULT_UI_FONT_SCALE,
  ExportSessionMarkdownInputSchema,
  FloatingWindowBoundsSchema,
  MAX_SILENCE_TIMEOUT_MS,
  MAX_UI_FONT_SCALE,
  MIN_SILENCE_TIMEOUT_MS,
  MIN_UI_FONT_SCALE,
  WindowModeSchema,
  isLocalLlmBaseUrl,
  isMicTranscriptionRequired,
  UpdateAppSettingsInputSchema,
  UpdateAsrConfigInputSchema,
  UpdateInterviewSessionInputSchema,
  UpdateKnowledgeBaseInputSchema,
  UpdateKnowledgeDocumentInputSchema,
  UpdateLlmConfigInputSchema,
  UpdateResumeInputSchema,
  type AppSettings,
  type AskQuestionInput,
  type AsrConfigSummary,
  type AsrConnectionTestResult,
  type AsrProviderType,
  type AudioCaptureStatus,
  type AudioChannel,
  type CaptureMode,
  type CreateInterviewSessionInput,
  type CreateKnowledgeBaseInput,
  type CreateKnowledgeDocumentInput,
  type CreateResumeInput,
  type DashscopeAsrModel,
  type DesktopEvent,
  type DesktopWindowState,
  type DocumentSourceType,
  type ExportSessionMarkdownInput,
  type ExportSessionMarkdownResult,
  type FloatingWindowBounds,
  type GlobalShortcuts,
  type InterviewSession,
  type InterviewSessionDetail,
  type InterviewSessionStatus,
  type KnowledgeBase,
  type KnowledgeDocument,
  type LlmConfigSummary,
  type LlmConnectionTestResult,
  type QaRecord,
  type QaStreamEvent,
  type QaTriggerType,
  type Resume,
  type ShortcutAction,
  type Speaker,
  type StreamingQaSnapshot,
  type TranscriptSegment,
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
  type VoiceprintMatchResult,
  type VoiceprintProfileSummary,
  type WindowMode
} from '@shared/domain'
import { AsrSessionManager } from './asr-session-manager'
import { openDatabase, type SqliteDb } from './db'
import {
  cleanupSessionAttachments,
  deleteSessionImageFile,
  parseImageDataUrl,
  persistSessionImage,
  readSessionImageDataUrl
} from './image-attachments'
import {
  deleteDocumentChunks,
  deleteKnowledgeBaseChunks,
  replaceDocumentChunks,
  retrieveKnowledgeContext
} from './knowledge-retrieval'
import { formatSessionMarkdown, sanitizeMarkdownFileName } from './markdown-exporter'
import { appendLlmResponseLog, writeLlmRequestLog } from './llm-debug-logger'
import type { AsrResolvedConfig, Clock, ExternalPorts, LlmResolvedConfig } from './ports'
import {
  buildQaMessages,
  maskApiKey,
  SKIP_GATE_TOKEN,
  splitTwoSectionAnswer
} from './prompt-builder'
import { TriggerEngine } from './trigger-engine'
import { VoiceprintService } from './voiceprint-service'

export interface CreateApplicationCoreOptions {
  dbPath: string
  attachmentsDir?: string
  llmDebugLogDir?: string
  ports: ExternalPorts
}

export interface ApplicationCore {
  getSettings(): AppSettings
  updateSettings(patch: UpdateAppSettingsInput): AppSettings
  getDesktopWindowState(): DesktopWindowState
  setWindowMode(mode: WindowMode, sessionId?: string): DesktopWindowState
  setActiveSession(sessionId: string | null): DesktopWindowState
  triggerScreenshotQa(sessionId?: string): Promise<QaRecord | null>
  readQaImageDataUrl(imagePath: string): string | null
  onDesktopEvent(listener: (event: DesktopEvent) => void): () => void
  getLlmConfig(): LlmConfigSummary
  updateLlmConfig(input: UpdateLlmConfigInput): LlmConfigSummary
  testLlmConnection(override?: UpdateLlmConfigInput): Promise<LlmConnectionTestResult>
  getAsrConfig(): AsrConfigSummary
  updateAsrConfig(input: UpdateAsrConfigInput): AsrConfigSummary
  testAsrConnection(override?: UpdateAsrConfigInput): Promise<AsrConnectionTestResult>
  startAudioCapture(sessionId: string): Promise<AudioCaptureStatus>
  stopAudioCapture(): Promise<AudioCaptureStatus>
  getAudioCaptureStatus(): AudioCaptureStatus
  pushAudioPcm(channel: AudioChannel, pcmData: Uint8Array | Buffer): void
  sliceMicPcmBuffer(startMs: number, endMs: number): Buffer
  onTranscriptStreamEvent(listener: (event: TranscriptStreamEvent) => void): () => void
  listSessions(): InterviewSession[]
  getSessionDetail(id: string): InterviewSessionDetail | null
  createSession(input?: CreateInterviewSessionInput): InterviewSession
  updateSession(id: string, input: UpdateInterviewSessionInput): InterviewSession
  endSession(id: string): InterviewSession
  resumeSession(id: string): InterviewSession
  deleteSession(id: string): void
  exportSessionMarkdown(input: ExportSessionMarkdownInput): Promise<ExportSessionMarkdownResult>
  askQuestion(input: AskQuestionInput): Promise<QaRecord>
  quickAnswer(sessionId: string): Promise<QaRecord | null>
  deleteQaRecord(sessionId: string, qaRecordId: string): InterviewSessionDetail
  deleteTranscriptSegment(sessionId: string, segmentId: string): InterviewSessionDetail
  getActiveQaStream(): StreamingQaSnapshot | null
  onQaStreamEvent(listener: (event: QaStreamEvent) => void): () => void
  listResumes(): Resume[]
  createResume(input: CreateResumeInput): Resume
  importResumeFile(filePath: string): Promise<Resume>
  updateResume(id: string, input: UpdateResumeInput): Resume
  deleteResume(id: string): void
  listKnowledgeBases(): KnowledgeBase[]
  createKnowledgeBase(input: CreateKnowledgeBaseInput): KnowledgeBase
  updateKnowledgeBase(id: string, input: UpdateKnowledgeBaseInput): KnowledgeBase
  deleteKnowledgeBase(id: string): void
  listKnowledgeDocuments(kbId: string): KnowledgeDocument[]
  createKnowledgeDocument(input: CreateKnowledgeDocumentInput): KnowledgeDocument
  importKnowledgeDocumentFile(kbId: string, filePath: string): Promise<KnowledgeDocument>
  updateKnowledgeDocument(id: string, input: UpdateKnowledgeDocumentInput): KnowledgeDocument
  deleteKnowledgeDocument(id: string): void
  getVoiceprintProfile(): VoiceprintProfileSummary
  enrollVoiceprint(
    pcmData: Uint8Array | Buffer,
    options?: VoiceprintEnrollOptions
  ): VoiceprintProfileSummary
  selectVoiceprint(profileId: string): VoiceprintProfileSummary
  deleteVoiceprint(profileId?: string): VoiceprintProfileSummary
  updateVoiceprintThreshold(threshold: number, profileId?: string): VoiceprintProfileSummary
  verifyVoiceprint(pcmData: Uint8Array | Buffer): VoiceprintMatchResult
  importVoiceprintModel(filePath: string): Promise<VoiceprintProfileSummary>
  downloadVoiceprintModel(
    onProgress?: (progress: VoiceprintDownloadProgress) => void
  ): Promise<VoiceprintProfileSummary>
  deleteVoiceprintModel(): VoiceprintProfileSummary
  close(): void
}

const APP_SETTINGS_KEY = 'app'
const LLM_META_KEY = 'llm_meta'
const LLM_SECRET_KEY = 'llm_api_key_enc'
const ASR_META_KEY = 'asr_meta'
const ASR_TENCENT_SECRET_KEY = 'asr_tencent_secret_key_enc'
const ASR_DASHSCOPE_SECRET_KEY = 'asr_dashscope_api_key_enc'
const DEFAULT_SCREENSHOT_QUESTION_TEXT = '请结合截图内容解答这道面试题'
const DEFAULT_IMAGE_QUESTION_TEXT = '请结合图片内容解答这道面试题'

const SYSTEM_CLOCK: Clock = {
  now: () => new Date()
}

interface StoredLlmMeta {
  baseUrl: string
  model: string
  apiKeyMask: string
}

interface StoredAsrMeta {
  provider: AsrProviderType
  tencent: {
    appId: string
    secretId: string
    secretKeyMask: string
    engineModelType: string
  }
  dashscope: {
    model: DashscopeAsrModel
    apiKeyMask: string
    vocabularyId: string
  }
  hotwords: string[]
}

interface SessionRow {
  id: string
  title: string
  position: string
  jd: string
  resume_id: string | null
  mounted_kb_ids_json: string
  status: InterviewSessionStatus
  capture_mode: CaptureMode
  qa_count?: number
  created_at: string
  updated_at: string
}

interface TranscriptRow {
  id: string
  session_id: string
  speaker: Speaker
  text: string
  start_ms: number
  end_ms: number
  is_final: number
  created_at: string
}

interface QaRecordRow {
  id: string
  session_id: string
  sequence_no: number
  question_text: string
  trigger_type: QaTriggerType
  image_path: string | null
  brief_answer: string
  detailed_answer: string
  raw_answer: string
  source_badges_json: string
  created_at: string
}

interface ResumeRow {
  id: string
  title: string
  source_type: DocumentSourceType
  content: string
  created_at: string
  updated_at: string
}

interface KnowledgeBaseRow {
  id: string
  name: string
  description: string
  document_count: number
  total_char_count: number
  created_at: string
  updated_at: string
}

interface KnowledgeDocumentRow {
  id: string
  kb_id: string
  title: string
  source_type: DocumentSourceType
  content: string
  char_count: number
  created_at: string
  updated_at: string
}

function parseJsonStringArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

function formatSessionAutoTitle(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  const hours = String(date.getHours()).padStart(2, '0')
  const minutes = String(date.getMinutes()).padStart(2, '0')
  return `面试 ${year}-${month}-${day} ${hours}:${minutes}`
}

function deriveSessionTitle(title: string, position: string, now: Date): string {
  const trimmedTitle = title.trim()
  if (trimmedTitle) return trimmedTitle

  const trimmedPosition = position.trim()
  if (trimmedPosition) return trimmedPosition

  return formatSessionAutoTitle(now)
}

function mapSessionRow(row: SessionRow): InterviewSession {
  return {
    id: row.id,
    title: row.title,
    position: row.position,
    jd: row.jd,
    resumeId: row.resume_id,
    mountedKbIds: parseJsonStringArray(row.mounted_kb_ids_json),
    status: row.status,
    captureMode: row.capture_mode,
    qaCount: Number(row.qa_count ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function mapTranscriptRow(row: TranscriptRow): TranscriptSegment {
  return {
    id: row.id,
    sessionId: row.session_id,
    speaker: row.speaker,
    text: row.text,
    startMs: row.start_ms,
    endMs: row.end_ms,
    isFinal: row.is_final === 1,
    createdAt: row.created_at
  }
}

function mapQaRecordRow(row: QaRecordRow): QaRecord {
  return {
    id: row.id,
    sessionId: row.session_id,
    sequenceNo: row.sequence_no,
    questionText: row.question_text,
    triggerType: row.trigger_type,
    imagePath: row.image_path,
    briefAnswer: row.brief_answer,
    detailedAnswer: row.detailed_answer,
    rawAnswer: row.raw_answer,
    sourceBadges: parseJsonStringArray(row.source_badges_json),
    createdAt: row.created_at
  }
}

function mapResumeRow(row: ResumeRow): Resume {
  return {
    id: row.id,
    title: row.title,
    sourceType: row.source_type,
    content: row.content,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function mapKnowledgeBaseRow(row: KnowledgeBaseRow): KnowledgeBase {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    documentCount: Number(row.document_count ?? 0),
    totalCharCount: Number(row.total_char_count ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function mapKnowledgeDocumentRow(row: KnowledgeDocumentRow): KnowledgeDocument {
  return {
    id: row.id,
    kbId: row.kb_id,
    title: row.title,
    sourceType: row.source_type,
    content: row.content,
    charCount: Number(row.char_count ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

interface SkipGateStreamController {
  readonly skipped: boolean
  pushDelta(delta: string): void
  finalize(streamedResult: string): string | null
}

function createSkipGateStreamController(params: {
  enableSkipGate: boolean
  abortController: AbortController
  onStart: () => void
  onDelta: (delta: string, rawAnswer: string) => void
}): SkipGateStreamController {
  let state: 'buffering' | 'passing' | 'skipped' = params.enableSkipGate ? 'buffering' : 'passing'
  let buffer = ''
  let rawAnswer = ''

  if (state === 'passing') {
    params.onStart()
  }

  return {
    get skipped(): boolean {
      return state === 'skipped'
    },

    pushDelta(delta: string): void {
      if (state === 'skipped') return

      if (state === 'buffering') {
        buffer += delta
        const upper = buffer.trimStart().toUpperCase()
        if (upper.startsWith(SKIP_GATE_TOKEN)) {
          state = 'skipped'
          params.abortController.abort()
          return
        }
        if (upper.length < SKIP_GATE_TOKEN.length && SKIP_GATE_TOKEN.startsWith(upper)) {
          return
        }
        state = 'passing'
        rawAnswer = buffer
        params.onStart()
        params.onDelta(buffer, rawAnswer)
        return
      }

      rawAnswer += delta
      params.onDelta(delta, rawAnswer)
    },

    finalize(streamedResult: string): string | null {
      if (state === 'skipped') return null

      if (state === 'buffering') {
        const candidate = (buffer || streamedResult).trim()
        if (!candidate || candidate.toUpperCase().startsWith(SKIP_GATE_TOKEN)) {
          state = 'skipped'
          return null
        }
        rawAnswer = buffer || streamedResult
        params.onStart()
        params.onDelta(rawAnswer, rawAnswer)
        return rawAnswer
      }

      return rawAnswer || streamedResult
    }
  }
}

function normalizeTriggerPhrases(phrases: string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const raw of phrases) {
    const trimmed = raw.trim()
    if (!trimmed) continue
    const key = trimmed.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(trimmed)
  }
  return result
}

function normalizeIdList(ids: string[] | undefined): string[] {
  if (!ids) return []
  return Array.from(new Set(ids.map((id) => id.trim()).filter(Boolean)))
}

function normalizeAndValidateShortcuts(shortcuts: GlobalShortcuts): GlobalShortcuts {
  const normalized: GlobalShortcuts = {
    quickAnswer: shortcuts.quickAnswer.trim(),
    toggleFloating: shortcuts.toggleFloating.trim(),
    screenshotQa: shortcuts.screenshotQa.trim()
  }
  const seen = new Set<string>()
  for (const value of Object.values(normalized)) {
    if (!value) continue
    const key = value.toLowerCase()
    if (seen.has(key)) {
      throw new Error(`全局快捷键「${value}」重复，请为不同操作设置不同组合键`)
    }
    seen.add(key)
  }
  return normalized
}

export function createApplicationCore(options: CreateApplicationCoreOptions): ApplicationCore {
  const db: SqliteDb = openDatabase(options.dbPath)
  const attachmentsRootDir =
    options.attachmentsDir ??
    (options.dbPath !== ':memory:' ? join(dirname(options.dbPath), 'attachments') : null)
  const llmDebugLogDir = options.llmDebugLogDir ?? null
  const { desktopHost, llmClient, asrProvider, documentParser, voiceprintMatcher } = options.ports
  const clock = options.ports.clock ?? SYSTEM_CLOCK
  const generateId = options.ports.idGenerator ?? randomUUID
  const voiceprintService = new VoiceprintService({
    db,
    matcher: voiceprintMatcher,
    clock,
    generateId
  })
  const qaListeners = new Set<(event: QaStreamEvent) => void>()
  const desktopListeners = new Set<(event: DesktopEvent) => void>()
  let qaInFlightCount = 0
  let screenshotCaptureInFlight = false
  let activeQaStream: StreamingQaSnapshot | null = null
  let windowMode: WindowMode = 'main'
  let activeSessionId: string | null = null
  let shortcutErrors: Partial<Record<ShortcutAction, string>> = {}

  function emitDesktopEvent(event: DesktopEvent): void {
    for (const listener of desktopListeners) {
      listener(event)
    }
  }

  function emitQaEvent(event: QaStreamEvent): void {
    if (event.type === 'start') {
      activeQaStream = {
        requestId: event.requestId,
        sessionId: event.sessionId,
        sequenceNo: event.sequenceNo,
        questionText: event.questionText,
        triggerType: event.triggerType,
        sourceBadges: [...event.sourceBadges],
        rawAnswer: '',
        briefAnswer: '',
        detailedAnswer: ''
      }
    } else if (event.type === 'delta') {
      if (activeQaStream && activeQaStream.requestId === event.requestId) {
        activeQaStream = {
          ...activeQaStream,
          rawAnswer: event.rawAnswer,
          briefAnswer: event.briefAnswer,
          detailedAnswer: event.detailedAnswer
        }
      }
    } else if (event.type === 'done' || event.type === 'error') {
      if (activeQaStream && activeQaStream.requestId === event.requestId) {
        activeQaStream = null
      }
    }

    for (const listener of qaListeners) {
      listener(event)
    }
  }

  function readSettingRaw(key: string): string | null {
    const row = db
      .prepare('SELECT value_json FROM app_settings WHERE key = ?')
      .get(key) as { value_json?: string } | undefined
    return row?.value_json ?? null
  }

  function writeSettingRaw(key: string, valueJson: string): void {
    db.prepare(
      `INSERT INTO app_settings (key, value_json)
       VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`
    ).run(key, valueJson)
  }

  function deleteSettingKey(key: string): void {
    db.prepare('DELETE FROM app_settings WHERE key = ?').run(key)
  }

  function createDefaultAppSettings(): AppSettings {
    return {
      ...DEFAULT_APP_SETTINGS,
      floatingBounds: { ...DEFAULT_FLOATING_BOUNDS },
      shortcuts: { ...DEFAULT_GLOBAL_SHORTCUTS }
    }
  }

  function readSettings(): AppSettings {
    const raw = readSettingRaw(APP_SETTINGS_KEY)
    if (!raw) {
      return createDefaultAppSettings()
    }

    try {
      const parsed = JSON.parse(raw) as Partial<AppSettings> & {
        answerStyle?: string
        shortcuts?: Partial<GlobalShortcuts> & { toggleStealth?: string }
      }
      const parsedShortcuts: Partial<GlobalShortcuts> = parsed.shortcuts ?? {}
      const normalizedAnswerStyle = parsed.answerStyle === 'custom' ? 'custom' : 'default'
      const normalizedSilenceTimeoutMs =
        typeof parsed.silenceTimeoutMs === 'number' && Number.isFinite(parsed.silenceTimeoutMs)
          ? Math.max(
              MIN_SILENCE_TIMEOUT_MS,
              Math.min(MAX_SILENCE_TIMEOUT_MS, Math.round(parsed.silenceTimeoutMs))
            )
          : DEFAULT_APP_SETTINGS.silenceTimeoutMs
      const normalizedUiFontScale =
        typeof parsed.uiFontScale === 'number' && Number.isFinite(parsed.uiFontScale)
          ? Number(
              Math.max(
                MIN_UI_FONT_SCALE,
                Math.min(MAX_UI_FONT_SCALE, parsed.uiFontScale)
              ).toFixed(2)
            )
          : DEFAULT_UI_FONT_SCALE
      const merged = {
        ...DEFAULT_APP_SETTINGS,
        ...parsed,
        answerStyle: normalizedAnswerStyle,
        silenceTimeoutMs: normalizedSilenceTimeoutMs,
        uiFontScale: normalizedUiFontScale,
        floatingBounds: {
          ...DEFAULT_FLOATING_BOUNDS,
          ...(parsed.floatingBounds ?? {})
        },
        shortcuts: {
          quickAnswer:
            typeof parsedShortcuts.quickAnswer === 'string'
              ? parsedShortcuts.quickAnswer
              : DEFAULT_GLOBAL_SHORTCUTS.quickAnswer,
          toggleFloating:
            typeof parsedShortcuts.toggleFloating === 'string'
              ? parsedShortcuts.toggleFloating
              : DEFAULT_GLOBAL_SHORTCUTS.toggleFloating,
          screenshotQa:
            typeof parsedShortcuts.screenshotQa === 'string'
              ? parsedShortcuts.screenshotQa
              : DEFAULT_GLOBAL_SHORTCUTS.screenshotQa
        }
      }
      const result = AppSettingsSchema.safeParse(merged)
      return result.success ? result.data : createDefaultAppSettings()
    } catch {
      return createDefaultAppSettings()
    }
  }

  function buildDesktopWindowState(settings = readSettings()): DesktopWindowState {
    return {
      mode: windowMode,
      activeSessionId,
      contentProtectionEnabled: settings.contentProtectionEnabled,
      alwaysOnTop: settings.alwaysOnTop,
      floatingOpacity: settings.floatingOpacity,
      shortcutErrors: { ...shortcutErrors }
    }
  }

  function syncDesktopHost(settings: AppSettings, includeFloatingBounds = false): void {
    desktopHost.setContentProtection(settings.contentProtectionEnabled)
    desktopHost.setAlwaysOnTop(settings.alwaysOnTop)
    desktopHost.setFloatingOpacity?.(settings.floatingOpacity)
    if (includeFloatingBounds) {
      desktopHost.setFloatingBounds?.(settings.floatingBounds)
    }
  }

  function readLlmMeta(): StoredLlmMeta {
    const raw = readSettingRaw(LLM_META_KEY)
    if (!raw) {
      return { baseUrl: DEFAULT_LLM_BASE_URL, model: '', apiKeyMask: '' }
    }
    try {
      const parsed = JSON.parse(raw) as Partial<StoredLlmMeta>
      return {
        baseUrl: typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim() ? parsed.baseUrl : DEFAULT_LLM_BASE_URL,
        model: typeof parsed.model === 'string' ? parsed.model : '',
        apiKeyMask: typeof parsed.apiKeyMask === 'string' ? parsed.apiKeyMask : ''
      }
    } catch {
      return { baseUrl: DEFAULT_LLM_BASE_URL, model: '', apiKeyMask: '' }
    }
  }

  function readEncryptedSecret(key: string): string {
    const encoded = readSettingRaw(key)
    if (!encoded) return ''
    try {
      const base64 = JSON.parse(encoded) as string
      if (!base64) return ''
      return desktopHost.decryptSecret(Buffer.from(base64, 'base64'))
    } catch {
      return ''
    }
  }

  function writeEncryptedSecret(key: string, plainText: string): string {
    const trimmed = plainText.trim()
    if (!trimmed) {
      deleteSettingKey(key)
      return ''
    }
    const encrypted = desktopHost.encryptSecret(trimmed)
    writeSettingRaw(key, JSON.stringify(encrypted.toString('base64')))
    return maskApiKey(trimmed)
  }

  function readEncryptedApiKey(): string {
    return readEncryptedSecret(LLM_SECRET_KEY)
  }

  function normalizeHotwords(list: string[] | undefined): string[] {
    if (!list) return []
    return Array.from(new Set(list.map((w) => w.trim()).filter(Boolean)))
  }

  function readAsrMeta(): StoredAsrMeta {
    const fallback: StoredAsrMeta = {
      provider: 'tencent',
      tencent: {
        appId: '',
        secretId: '',
        secretKeyMask: '',
        engineModelType: DEFAULT_TENCENT_ENGINE_MODEL
      },
      dashscope: {
        model: DEFAULT_DASHSCOPE_ASR_MODEL,
        apiKeyMask: '',
        vocabularyId: ''
      },
      hotwords: []
    }
    const raw = readSettingRaw(ASR_META_KEY)
    if (!raw) return fallback
    try {
      const parsed = JSON.parse(raw) as Partial<StoredAsrMeta>
      return {
        provider: parsed.provider === 'dashscope' ? 'dashscope' : 'tencent',
        tencent: {
          appId: typeof parsed.tencent?.appId === 'string' ? parsed.tencent.appId : '',
          secretId: typeof parsed.tencent?.secretId === 'string' ? parsed.tencent.secretId : '',
          secretKeyMask:
            typeof parsed.tencent?.secretKeyMask === 'string' ? parsed.tencent.secretKeyMask : '',
          engineModelType:
            typeof parsed.tencent?.engineModelType === 'string' &&
            parsed.tencent.engineModelType.trim()
              ? parsed.tencent.engineModelType
              : DEFAULT_TENCENT_ENGINE_MODEL
        },
        dashscope: {
          model:
            typeof parsed.dashscope?.model === 'string' && parsed.dashscope.model.trim()
              ? parsed.dashscope.model.trim()
              : DEFAULT_DASHSCOPE_ASR_MODEL,
          apiKeyMask:
            typeof parsed.dashscope?.apiKeyMask === 'string' ? parsed.dashscope.apiKeyMask : '',
          vocabularyId:
            typeof parsed.dashscope?.vocabularyId === 'string' ? parsed.dashscope.vocabularyId : ''
        },
        hotwords: normalizeHotwords(Array.isArray(parsed.hotwords) ? parsed.hotwords : [])
      }
    } catch {
      return fallback
    }
  }

  function getAsrSummary(): AsrConfigSummary {
    const meta = readAsrMeta()
    const hasTencentSecret = Boolean(readSettingRaw(ASR_TENCENT_SECRET_KEY))
    const hasDashscopeKey = Boolean(readSettingRaw(ASR_DASHSCOPE_SECRET_KEY))
    return {
      provider: meta.provider,
      tencent: {
        appId: meta.tencent.appId,
        secretId: meta.tencent.secretId,
        hasSecretKey: hasTencentSecret,
        secretKeyMask: hasTencentSecret ? meta.tencent.secretKeyMask : '',
        engineModelType: meta.tencent.engineModelType
      },
      dashscope: {
        model: meta.dashscope.model,
        hasApiKey: hasDashscopeKey,
        apiKeyMask: hasDashscopeKey ? meta.dashscope.apiKeyMask : '',
        vocabularyId: meta.dashscope.vocabularyId
      },
      hotwords: meta.hotwords
    }
  }

  function resolveAsrConfig(override?: UpdateAsrConfigInput): AsrResolvedConfig {
    const parsed = override ? UpdateAsrConfigInputSchema.parse(override) : {}
    const meta = readAsrMeta()

    const tencentSecretKey =
      parsed.tencent?.secretKey !== undefined && parsed.tencent.secretKey.trim() !== ''
        ? parsed.tencent.secretKey.trim()
        : readEncryptedSecret(ASR_TENCENT_SECRET_KEY)

    const dashscopeApiKey =
      parsed.dashscope?.apiKey !== undefined && parsed.dashscope.apiKey.trim() !== ''
        ? parsed.dashscope.apiKey.trim()
        : readEncryptedSecret(ASR_DASHSCOPE_SECRET_KEY)

    return {
      provider: parsed.provider ?? meta.provider,
      tencent: {
        appId: (parsed.tencent?.appId ?? meta.tencent.appId).trim(),
        secretId: (parsed.tencent?.secretId ?? meta.tencent.secretId).trim(),
        secretKey: tencentSecretKey,
        engineModelType:
          (parsed.tencent?.engineModelType ?? meta.tencent.engineModelType).trim() ||
          DEFAULT_TENCENT_ENGINE_MODEL
      },
      dashscope: {
        model: (parsed.dashscope?.model ?? meta.dashscope.model).trim() || DEFAULT_DASHSCOPE_ASR_MODEL,
        apiKey: dashscopeApiKey,
        vocabularyId: (parsed.dashscope?.vocabularyId ?? meta.dashscope.vocabularyId).trim()
      },
      hotwords:
        parsed.hotwords !== undefined ? normalizeHotwords(parsed.hotwords) : meta.hotwords
    }
  }

  function insertTranscriptSegment(input: {
    sessionId: string
    speaker: Speaker
    text: string
    startMs: number
    endMs: number
  }): TranscriptSegment {
    const id = generateId()
    const createdAt = clock.now().toISOString()
    db.prepare(
      `INSERT INTO transcript_segments (
         id, session_id, speaker, text, start_ms, end_ms, is_final, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
    ).run(id, input.sessionId, input.speaker, input.text, input.startMs, input.endMs, createdAt)

    return {
      id,
      sessionId: input.sessionId,
      speaker: input.speaker,
      text: input.text,
      startMs: input.startMs,
      endMs: input.endMs,
      isFinal: true,
      createdAt
    }
  }

  const asrSessionManager = new AsrSessionManager({
    getAsrProvider: () => asrProvider,
    resolveAsrConfig: () => resolveAsrConfig(),
    persistFinalSegment: insertTranscriptSegment,
    attributeMicSegment: (pcmSlice, startMs, endMs) =>
      voiceprintService.attributeSpeaker(pcmSlice, startMs, endMs),
    classifyMicWindow: (pcmSlice, minDurationMs) =>
      voiceprintService.classifyPcmWindow(pcmSlice, minDurationMs),
    onSessionReset: () => voiceprintService.resetSessionAdaptation(),
    clock
  })

  function getLlmSummary(): LlmConfigSummary {
    const meta = readLlmMeta()
    const hasApiKey = Boolean(readSettingRaw(LLM_SECRET_KEY))
    return {
      baseUrl: meta.baseUrl,
      model: meta.model,
      hasApiKey,
      apiKeyMask: hasApiKey ? meta.apiKeyMask : ''
    }
  }

  function resolveLlmConfig(override?: UpdateLlmConfigInput): LlmResolvedConfig {
    const parsedOverride = override ? UpdateLlmConfigInputSchema.parse(override) : {}
    const meta = readLlmMeta()
    const baseUrl = (parsedOverride.baseUrl ?? meta.baseUrl).trim() || DEFAULT_LLM_BASE_URL
    const model = (parsedOverride.model ?? meta.model).trim()
    const apiKey =
      parsedOverride.apiKey !== undefined && parsedOverride.apiKey.trim() !== ''
        ? parsedOverride.apiKey.trim()
        : readEncryptedApiKey()

    return { baseUrl, model, apiKey }
  }

  function findSessionById(id: string): InterviewSession | null {
    const row = db
      .prepare(
        `SELECT s.*,
                (SELECT COUNT(*) FROM qa_records q WHERE q.session_id = s.id) AS qa_count
         FROM interview_sessions s
         WHERE s.id = ?`
      )
      .get(id) as SessionRow | undefined
    return row ? mapSessionRow(row) : null
  }

  function requireSessionById(id: string): InterviewSession {
    const session = findSessionById(id)
    if (!session) {
      throw new Error(`Interview session not found: ${id}`)
    }
    return session
  }

  function listTranscriptSegments(sessionId: string): TranscriptSegment[] {
    const rows = db
      .prepare(
        'SELECT * FROM transcript_segments WHERE session_id = ? ORDER BY created_at ASC, start_ms ASC'
      )
      .all(sessionId) as unknown as TranscriptRow[]
    return rows.map(mapTranscriptRow)
  }

  function resequenceQaRecords(sessionId: string): void {
    const rows = db
      .prepare('SELECT id, sequence_no FROM qa_records WHERE session_id = ? ORDER BY sequence_no ASC, created_at ASC')
      .all(sessionId) as Array<{ id: string; sequence_no: number }>
    const hasGap = rows.some((row, index) => row.sequence_no !== index + 1)
    if (!hasGap) return
    const updateStmt = db.prepare(
      'UPDATE qa_records SET sequence_no = ? WHERE id = ? AND session_id = ?'
    )
    rows.forEach((row, index) => {
      const targetSeq = index + 1
      if (row.sequence_no !== targetSeq) {
        updateStmt.run(targetSeq, row.id, sessionId)
      }
    })
  }

  function listQaRecords(sessionId: string): QaRecord[] {
    resequenceQaRecords(sessionId)
    const rows = db
      .prepare('SELECT * FROM qa_records WHERE session_id = ? ORDER BY sequence_no ASC, created_at ASC')
      .all(sessionId) as unknown as QaRecordRow[]
    return rows.map(mapQaRecordRow)
  }

  function findResumeById(id: string): Resume | null {
    const row = db.prepare('SELECT * FROM resumes WHERE id = ?').get(id) as ResumeRow | undefined
    return row ? mapResumeRow(row) : null
  }

  function requireResumeById(id: string): Resume {
    const resume = findResumeById(id)
    if (!resume) {
      throw new Error(`Resume not found: ${id}`)
    }
    return resume
  }

  function findKnowledgeBaseById(id: string): KnowledgeBase | null {
    const row = db
      .prepare(
        `SELECT kb.id, kb.name, kb.description, kb.created_at, kb.updated_at,
                COUNT(d.id) AS document_count,
                COALESCE(SUM(d.char_count), 0) AS total_char_count
         FROM knowledge_bases kb
         LEFT JOIN knowledge_documents d ON d.kb_id = kb.id
         WHERE kb.id = ?
         GROUP BY kb.id`
      )
      .get(id) as KnowledgeBaseRow | undefined
    return row ? mapKnowledgeBaseRow(row) : null
  }

  function requireKnowledgeBaseById(id: string): KnowledgeBase {
    const kb = findKnowledgeBaseById(id)
    if (!kb) {
      throw new Error(`Knowledge base not found: ${id}`)
    }
    return kb
  }

  function findKnowledgeDocumentById(id: string): KnowledgeDocument | null {
    const row = db
      .prepare('SELECT * FROM knowledge_documents WHERE id = ?')
      .get(id) as KnowledgeDocumentRow | undefined
    return row ? mapKnowledgeDocumentRow(row) : null
  }

  function requireKnowledgeDocumentById(id: string): KnowledgeDocument {
    const doc = findKnowledgeDocumentById(id)
    if (!doc) {
      throw new Error(`Knowledge document not found: ${id}`)
    }
    return doc
  }

  function touchKnowledgeBase(kbId: string, nowIso: string): void {
    db.prepare('UPDATE knowledge_bases SET updated_at = ? WHERE id = ?').run(nowIso, kbId)
  }

  function insertResumeRecord(params: {
    title: string
    content: string
    sourceType: DocumentSourceType
  }): Resume {
    const id = generateId()
    const nowIso = clock.now().toISOString()
    const title = params.title.trim() || '未命名简历'
    const content = params.content.trim()
    db.prepare(
      `INSERT INTO resumes (id, title, source_type, content, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(id, title, params.sourceType, content, nowIso, nowIso)
    return requireResumeById(id)
  }

  function insertKnowledgeDocumentRecord(params: {
    kbId: string
    title: string
    content: string
    sourceType: DocumentSourceType
  }): KnowledgeDocument {
    requireKnowledgeBaseById(params.kbId)
    const id = generateId()
    const nowIso = clock.now().toISOString()
    const title = params.title.trim() || '未命名知识文档'
    const content = params.content.trim()
    const charCount = content.length

    db.prepare(
      `INSERT INTO knowledge_documents (
         id, kb_id, title, source_type, content, char_count, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, params.kbId, title, params.sourceType, content, charCount, nowIso, nowIso)

    replaceDocumentChunks({
      db,
      generateId,
      docId: id,
      kbId: params.kbId,
      docTitle: title,
      content
    })
    touchKnowledgeBase(params.kbId, nowIso)
    return requireKnowledgeDocumentById(id)
  }

  function setSessionStatus(id: string, status: InterviewSessionStatus): InterviewSession {
    requireSessionById(id)
    const nowIso = clock.now().toISOString()
    db.prepare('UPDATE interview_sessions SET status = ?, updated_at = ? WHERE id = ?').run(
      status,
      nowIso,
      id
    )
    return requireSessionById(id)
  }

  function reconcileActiveCaptureIfNeeded(transcribeMyVoice: boolean): void {
    const activeSessionId = asrSessionManager.getActiveSessionId()
    if (!activeSessionId) return
    const activeSession = findSessionById(activeSessionId)
    if (!activeSession) return
    void asrSessionManager.reconcile(activeSession.captureMode, transcribeMyVoice)
  }

  async function executeQaRequest(params: {
    sessionId: string
    questionText: string
    imageDataUrl?: string
    triggerType: QaTriggerType
    enableSkipGate: boolean
  }): Promise<QaRecord | null> {
    const session = requireSessionById(params.sessionId)
    if (!llmClient) {
      throw new Error('未初始化大模型客户端，请检查应用配置')
    }

    const config = resolveLlmConfig()
    if (!config.model || (!config.apiKey && !isLocalLlmBaseUrl(config.baseUrl))) {
      throw new Error('请先在设置中配置大模型的 Model 名称与 API Key')
    }

    const normalizedImageDataUrl = params.imageDataUrl?.trim() || undefined
    if (normalizedImageDataUrl) {
      parseImageDataUrl(normalizedImageDataUrl)
    }

    const settings = readSettings()
    const existingRecords = listQaRecords(session.id)
    const sequenceNo =
      existingRecords.length > 0
        ? existingRecords[existingRecords.length - 1].sequenceNo + 1
        : 1
    const requestId = generateId()
    const sourceBadges: string[] = []

    const linkedResume = session.resumeId ? findResumeById(session.resumeId) : null
    if (linkedResume && linkedResume.content.trim()) {
      sourceBadges.push(`简历：${linkedResume.title}`)
    }

    const retrievedKnowledge = retrieveKnowledgeContext(
      db,
      session.mountedKbIds,
      params.questionText
    )
    sourceBadges.push(...retrievedKnowledge.sourceBadges)

    const messages = buildQaMessages({
      session,
      recentQaRecords: existingRecords,
      settings,
      questionText: params.questionText,
      imageDataUrl: normalizedImageDataUrl,
      resume: linkedResume,
      knowledgeBlocks: retrievedKnowledge.contextBlocks,
      enableSkipGate: params.enableSkipGate
    })

    const debugLogFilePath = llmDebugLogDir
      ? writeLlmRequestLog({
          logDir: llmDebugLogDir,
          timestamp: clock.now(),
          requestId,
          sessionId: session.id,
          sessionTitle: session.title,
          sequenceNo,
          triggerType: params.triggerType,
          baseUrl: config.baseUrl,
          model: config.model,
          answerMode: settings.answerMode,
          answerStyle: settings.answerStyle,
          enableSkipGate: params.enableSkipGate,
          sourceBadges,
          messages
        })
      : null

    const emitStart = (): void => {
      emitQaEvent({
        type: 'start',
        requestId,
        sessionId: session.id,
        sequenceNo,
        questionText: params.questionText,
        triggerType: params.triggerType,
        sourceBadges
      })
    }

    const emitDelta = (delta: string, fullText: string): void => {
      const sections = splitTwoSectionAnswer(fullText, settings.answerMode)
      emitQaEvent({
        type: 'delta',
        requestId,
        sessionId: session.id,
        delta,
        rawAnswer: fullText,
        briefAnswer: sections.briefAnswer,
        detailedAnswer: sections.detailedAnswer
      })
    }

    const abortController = new AbortController()
    const streamController = createSkipGateStreamController({
      enableSkipGate: params.enableSkipGate,
      abortController,
      onStart: emitStart,
      onDelta: emitDelta
    })

    if (params.enableSkipGate) {
      emitQaEvent({
        type: 'checking',
        requestId,
        sessionId: session.id
      })
    }

    const requestStartedAtMs = clock.now().getTime()
    let firstDeltaAtMs: number | null = null
    const buildTiming = (): { ttftMs: number | null; totalMs: number } => ({
      ttftMs: firstDeltaAtMs !== null ? Math.max(0, firstDeltaAtMs - requestStartedAtMs) : null,
      totalMs: Math.max(0, clock.now().getTime() - requestStartedAtMs)
    })

    let rawAnswer = ''
    qaInFlightCount += 1
    try {
      const streamedResult = await llmClient.streamChat(
        {
          ...config,
          messages,
          signal: abortController.signal
        },
        (delta) => {
          if (firstDeltaAtMs === null) {
            firstDeltaAtMs = clock.now().getTime()
          }
          streamController.pushDelta(delta)
        }
      )

      const finalized = streamController.finalize(streamedResult)
      if (finalized === null) {
        appendLlmResponseLog(debugLogFilePath, { status: 'skipped', timing: buildTiming() })
        emitQaEvent({
          type: 'skipped',
          requestId,
          sessionId: session.id
        })
        return null
      }
      rawAnswer = finalized
      appendLlmResponseLog(debugLogFilePath, {
        status: 'done',
        rawAnswer,
        timing: buildTiming()
      })
    } catch (err) {
      if (streamController.skipped) {
        appendLlmResponseLog(debugLogFilePath, { status: 'skipped', timing: buildTiming() })
        emitQaEvent({
          type: 'skipped',
          requestId,
          sessionId: session.id
        })
        return null
      }
      const message = err instanceof Error ? err.message : '大模型请求失败'
      appendLlmResponseLog(debugLogFilePath, {
        status: 'error',
        message,
        timing: buildTiming()
      })
      emitQaEvent({
        type: 'error',
        requestId,
        sessionId: session.id,
        message
      })
      throw err
    } finally {
      qaInFlightCount -= 1
    }

    const finalSections = splitTwoSectionAnswer(rawAnswer, settings.answerMode)
    const recordId = generateId()
    const nowIso = clock.now().toISOString()
    const persistedImagePath = normalizedImageDataUrl
      ? persistSessionImage({
          attachmentsRootDir,
          sessionId: session.id,
          recordId,
          dataUrl: normalizedImageDataUrl
        })
      : null

    db.prepare(
      `INSERT INTO qa_records (
         id, session_id, sequence_no, question_text, trigger_type,
         image_path, brief_answer, detailed_answer, raw_answer,
         source_badges_json, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      recordId,
      session.id,
      sequenceNo,
      params.questionText,
      params.triggerType,
      persistedImagePath,
      finalSections.briefAnswer,
      finalSections.detailedAnswer,
      rawAnswer,
      JSON.stringify(sourceBadges),
      nowIso
    )

    db.prepare('UPDATE interview_sessions SET updated_at = ? WHERE id = ?').run(nowIso, session.id)

    const record: QaRecord = {
      id: recordId,
      sessionId: session.id,
      sequenceNo,
      questionText: params.questionText,
      triggerType: params.triggerType,
      imagePath: persistedImagePath,
      briefAnswer: finalSections.briefAnswer,
      detailedAnswer: finalSections.detailedAnswer,
      rawAnswer,
      sourceBadges,
      createdAt: nowIso
    }

    emitQaEvent({
      type: 'done',
      requestId,
      sessionId: session.id,
      record
    })

    return record
  }

  const triggerEngine = new TriggerEngine({
    getPolicy: () => {
      const s = readSettings()
      return {
        keywordTriggerEnabled: s.keywordTriggerEnabled,
        silenceTriggerEnabled: s.silenceTriggerEnabled,
        triggerPhrases: s.triggerPhrases,
        silenceTimeoutMs: s.silenceTimeoutMs,
        minTriggerCharCount: s.minTriggerCharCount
      }
    },
    getCaptureMode: () => asrSessionManager.getStatus().captureMode,
    getSessionSegments: listTranscriptSegments,
    onTrigger: async (request) => {
      const record = await executeQaRequest({
        sessionId: request.sessionId,
        questionText: request.questionText,
        triggerType: request.triggerType,
        enableSkipGate: request.enableSkipGate
      })
      return record !== null
    },
    isQaInFlight: () => qaInFlightCount > 0,
    clock
  })

  const unsubscribeTriggerEngine = asrSessionManager.onEvent((event) => {
    triggerEngine.handleTranscriptEvent(event)
  })

  function resolveTargetSessionId(explicitSessionId?: string): string | null {
    const candidate = explicitSessionId ?? activeSessionId ?? asrSessionManager.getActiveSessionId()
    if (!candidate) return null
    return findSessionById(candidate) ? candidate : null
  }

  function applyWindowMode(mode: WindowMode, sessionId?: string): DesktopWindowState {
    const validatedMode = WindowModeSchema.parse(mode)
    if (validatedMode === 'floating') {
      const targetId = resolveTargetSessionId(sessionId)
      if (!targetId) {
        throw new Error('请先打开一场进行中的面试会话再切换到悬浮模式')
      }
      requireSessionById(targetId)
      activeSessionId = targetId
    } else if (sessionId !== undefined) {
      activeSessionId = sessionId
    }

    windowMode = validatedMode
    desktopHost.setWindowMode?.(windowMode)
    desktopHost.setWindowHidden?.(false)
    const state = buildDesktopWindowState()
    emitDesktopEvent({ type: 'windowState', state })
    return state
  }

  async function performQuickAnswer(sessionId: string): Promise<QaRecord | null> {
    const session = requireSessionById(sessionId)
    const extracted = triggerEngine.extractManualQuickAnswerQuestion(
      session.id,
      session.captureMode
    )
    if (!extracted) {
      return null
    }
    const record = await executeQaRequest({
      sessionId: session.id,
      questionText: extracted.questionText,
      triggerType: 'manual',
      enableSkipGate: false
    })
    if (record) {
      triggerEngine.recordManualTrigger(
        session.id,
        extracted.segmentIds[extracted.segmentIds.length - 1],
        extracted.consumedInterim
      )
    }
    return record
  }

  async function performScreenshotQa(
    sessionId?: string,
    options?: { fromShortcut?: boolean }
  ): Promise<QaRecord | null> {
    if (screenshotCaptureInFlight || qaInFlightCount > 0) {
      return null
    }
    const targetId = resolveTargetSessionId(sessionId)
    if (!targetId) {
      throw new Error('请先打开一场进行中的面试会话再发起截屏提问')
    }
    requireSessionById(targetId)
    if (!desktopHost.captureScreen) {
      throw new Error('当前运行环境不支持截屏提问')
    }

    screenshotCaptureInFlight = true
    let capturedDataUrl: string
    desktopHost.setWindowHidden?.(true)
    try {
      const captured = await desktopHost.captureScreen()
      capturedDataUrl = captured.dataUrl
    } finally {
      desktopHost.setWindowHidden?.(false)
      screenshotCaptureInFlight = false
    }

    try {
      const record = await executeQaRequest({
        sessionId: targetId,
        questionText: DEFAULT_SCREENSHOT_QUESTION_TEXT,
        imageDataUrl: capturedDataUrl,
        triggerType: 'screenshot',
        enableSkipGate: false
      })
      if (record) {
        triggerEngine.recordManualTrigger(targetId)
      }
      return record
    } catch (err) {
      // For global shortcuts, executeQaRequest already broadcast qa:streamEvent error;
      // swallow here so the shortcut handler does not emit a duplicate notice banner.
      if (options?.fromShortcut) {
        return null
      }
      throw err
    }
  }

  function handleGlobalShortcut(action: ShortcutAction): void {
    if (action === 'toggleFloating') {
      if (windowMode === 'floating') {
        applyWindowMode('main')
        emitDesktopEvent({
          type: 'shortcutAction',
          action: 'toggleFloating',
          sessionId: resolveTargetSessionId()
        })
        return
      }
      const targetId = resolveTargetSessionId()
      if (!targetId) {
        emitDesktopEvent({
          type: 'shortcutAction',
          action: 'toggleFloating',
          sessionId: null,
          message: '请先打开一场进行中的面试会话再切换到悬浮模式'
        })
        return
      }
      try {
        applyWindowMode('floating', targetId)
        emitDesktopEvent({
          type: 'shortcutAction',
          action: 'toggleFloating',
          sessionId: targetId
        })
      } catch (err) {
        emitDesktopEvent({
          type: 'shortcutAction',
          action: 'toggleFloating',
          sessionId: targetId,
          message: err instanceof Error ? err.message : '切换悬浮模式失败'
        })
      }
      return
    }

    if (action === 'quickAnswer') {
      const targetId = resolveTargetSessionId()
      if (!targetId) {
        emitDesktopEvent({
          type: 'shortcutAction',
          action: 'quickAnswer',
          sessionId: null,
          message: '当前没有活跃的面试会话，无法执行快捷快答'
        })
        return
      }
      emitDesktopEvent({
        type: 'shortcutAction',
        action: 'quickAnswer',
        sessionId: targetId
      })
      if (qaInFlightCount === 0) {
        void performQuickAnswer(targetId)
          .then((record) => {
            if (!record) {
              emitDesktopEvent({
                type: 'shortcutAction',
                action: 'quickAnswer',
                sessionId: targetId,
                message: '当前没有未答的新转写片段'
              })
            }
          })
          .catch((err) => {
            emitDesktopEvent({
              type: 'shortcutAction',
              action: 'quickAnswer',
              sessionId: targetId,
              message: err instanceof Error ? err.message : '快捷快答失败'
            })
          })
      }
      return
    }

    if (action === 'screenshotQa') {
      const targetId = resolveTargetSessionId()
      if (!targetId) {
        emitDesktopEvent({
          type: 'shortcutAction',
          action: 'screenshotQa',
          sessionId: null,
          message: '当前没有活跃的面试会话，无法执行截屏提问'
        })
        return
      }
      emitDesktopEvent({
        type: 'shortcutAction',
        action: 'screenshotQa',
        sessionId: targetId
      })
      if (qaInFlightCount === 0 && !screenshotCaptureInFlight) {
        void performScreenshotQa(targetId, { fromShortcut: true }).catch((err) => {
          emitDesktopEvent({
            type: 'shortcutAction',
            action: 'screenshotQa',
            sessionId: targetId,
            message: err instanceof Error ? err.message : '截屏提问失败'
          })
        })
      }
    }
  }

  function registerShortcuts(shortcuts: GlobalShortcuts): void {
    if (!desktopHost.registerGlobalShortcuts) {
      shortcutErrors = {}
      return
    }
    const result = desktopHost.registerGlobalShortcuts(shortcuts, handleGlobalShortcut)
    shortcutErrors = { ...result.errors }
  }

  const unsubscribeFloatingBounds = desktopHost.onFloatingBoundsChanged?.((bounds: FloatingWindowBounds) => {
    const parsed = FloatingWindowBoundsSchema.safeParse(bounds)
    if (!parsed.success) return
    const nextSettings: AppSettings = {
      ...readSettings(),
      floatingBounds: parsed.data
    }
    writeSettingRaw(APP_SETTINGS_KEY, JSON.stringify(nextSettings))
  })

  const initialSettings = readSettings()
  syncDesktopHost(initialSettings, true)
  registerShortcuts(initialSettings.shortcuts)

  return {
    getSettings(): AppSettings {
      return readSettings()
    },

    updateSettings(patch: UpdateAppSettingsInput): AppSettings {
      const validatedPatch = UpdateAppSettingsInputSchema.parse(patch)
      const currentSettings = readSettings()
      const normalizedPatch: UpdateAppSettingsInput = {
        ...validatedPatch,
        ...(validatedPatch.triggerPhrases !== undefined
          ? { triggerPhrases: normalizeTriggerPhrases(validatedPatch.triggerPhrases) }
          : {}),
        ...(validatedPatch.shortcuts !== undefined
          ? { shortcuts: normalizeAndValidateShortcuts(validatedPatch.shortcuts) }
          : {})
      }
      const nextSettings: AppSettings = {
        ...currentSettings,
        ...normalizedPatch
      }
      writeSettingRaw(APP_SETTINGS_KEY, JSON.stringify(nextSettings))
      syncDesktopHost(nextSettings, normalizedPatch.floatingBounds !== undefined)
      if (normalizedPatch.shortcuts !== undefined) {
        registerShortcuts(nextSettings.shortcuts)
      }
      if (
        normalizedPatch.transcribeMyVoice !== undefined ||
        normalizedPatch.keywordTriggerEnabled !== undefined
      ) {
        reconcileActiveCaptureIfNeeded(isMicTranscriptionRequired(nextSettings))
      }
      emitDesktopEvent({ type: 'settingsChanged', settings: nextSettings })
      emitDesktopEvent({ type: 'windowState', state: buildDesktopWindowState(nextSettings) })
      return nextSettings
    },

    getDesktopWindowState(): DesktopWindowState {
      return buildDesktopWindowState()
    },

    setWindowMode(mode: WindowMode, sessionId?: string): DesktopWindowState {
      return applyWindowMode(mode, sessionId)
    },

    setActiveSession(sessionId: string | null): DesktopWindowState {
      if (sessionId !== null) {
        requireSessionById(sessionId)
      }
      activeSessionId = sessionId
      const state = buildDesktopWindowState()
      emitDesktopEvent({ type: 'windowState', state })
      return state
    },

    async triggerScreenshotQa(sessionId?: string): Promise<QaRecord | null> {
      return performScreenshotQa(sessionId)
    },

    readQaImageDataUrl(imagePath: string): string | null {
      return readSessionImageDataUrl(attachmentsRootDir, imagePath)
    },

    onDesktopEvent(listener: (event: DesktopEvent) => void): () => void {
      desktopListeners.add(listener)
      return () => {
        desktopListeners.delete(listener)
      }
    },

    getLlmConfig(): LlmConfigSummary {
      return getLlmSummary()
    },

    updateLlmConfig(input: UpdateLlmConfigInput): LlmConfigSummary {
      const parsed = UpdateLlmConfigInputSchema.parse(input)
      const currentMeta = readLlmMeta()
      const nextBaseUrl =
        parsed.baseUrl !== undefined
          ? parsed.baseUrl.trim() || DEFAULT_LLM_BASE_URL
          : currentMeta.baseUrl
      const nextModel = parsed.model !== undefined ? parsed.model.trim() : currentMeta.model
      let nextMask = currentMeta.apiKeyMask

      if (parsed.apiKey !== undefined) {
        const trimmedKey = parsed.apiKey.trim()
        if (trimmedKey === '') {
          deleteSettingKey(LLM_SECRET_KEY)
          nextMask = ''
        } else {
          const encrypted = desktopHost.encryptSecret(trimmedKey)
          writeSettingRaw(LLM_SECRET_KEY, JSON.stringify(encrypted.toString('base64')))
          nextMask = maskApiKey(trimmedKey)
        }
      }

      writeSettingRaw(
        LLM_META_KEY,
        JSON.stringify({
          baseUrl: nextBaseUrl,
          model: nextModel,
          apiKeyMask: nextMask
        } satisfies StoredLlmMeta)
      )

      return getLlmSummary()
    },

    async testLlmConnection(override?: UpdateLlmConfigInput): Promise<LlmConnectionTestResult> {
      if (!llmClient) {
        return { ok: false, message: '未初始化大模型客户端适配器' }
      }
      const config = resolveLlmConfig(override)
      if (!config.model) {
        return { ok: false, message: '请先填写 Model 名称' }
      }
      if (!config.apiKey && !isLocalLlmBaseUrl(config.baseUrl)) {
        return { ok: false, message: '请先填写 API Key' }
      }
      return llmClient.testConnection(config)
    },

    getAsrConfig(): AsrConfigSummary {
      return getAsrSummary()
    },

    updateAsrConfig(input: UpdateAsrConfigInput): AsrConfigSummary {
      const parsed = UpdateAsrConfigInputSchema.parse(input)
      const current = readAsrMeta()

      let nextTencentMask = current.tencent.secretKeyMask
      if (parsed.tencent?.secretKey !== undefined) {
        nextTencentMask = writeEncryptedSecret(ASR_TENCENT_SECRET_KEY, parsed.tencent.secretKey)
      }

      let nextDashscopeMask = current.dashscope.apiKeyMask
      if (parsed.dashscope?.apiKey !== undefined) {
        nextDashscopeMask = writeEncryptedSecret(ASR_DASHSCOPE_SECRET_KEY, parsed.dashscope.apiKey)
      }

      const nextMeta: StoredAsrMeta = {
        provider: parsed.provider ?? current.provider,
        tencent: {
          appId:
            parsed.tencent?.appId !== undefined
              ? parsed.tencent.appId.trim()
              : current.tencent.appId,
          secretId:
            parsed.tencent?.secretId !== undefined
              ? parsed.tencent.secretId.trim()
              : current.tencent.secretId,
          secretKeyMask: nextTencentMask,
          engineModelType:
            parsed.tencent?.engineModelType !== undefined
              ? parsed.tencent.engineModelType.trim() || DEFAULT_TENCENT_ENGINE_MODEL
              : current.tencent.engineModelType
        },
        dashscope: {
          model:
            parsed.dashscope?.model !== undefined
              ? parsed.dashscope.model.trim() || DEFAULT_DASHSCOPE_ASR_MODEL
              : current.dashscope.model,
          apiKeyMask: nextDashscopeMask,
          vocabularyId:
            parsed.dashscope?.vocabularyId !== undefined
              ? parsed.dashscope.vocabularyId.trim()
              : current.dashscope.vocabularyId
        },
        hotwords:
          parsed.hotwords !== undefined ? normalizeHotwords(parsed.hotwords) : current.hotwords
      }

      writeSettingRaw(ASR_META_KEY, JSON.stringify(nextMeta))
      return getAsrSummary()
    },

    async testAsrConnection(override?: UpdateAsrConfigInput): Promise<AsrConnectionTestResult> {
      if (!asrProvider) {
        return { ok: false, message: '未初始化实时语音识别客户端' }
      }
      const config = resolveAsrConfig(override)
      return asrProvider.testConnection(config)
    },

    async startAudioCapture(sessionId: string): Promise<AudioCaptureStatus> {
      const session = requireSessionById(sessionId)
      const settings = readSettings()
      return asrSessionManager.start(
        session.id,
        session.captureMode,
        isMicTranscriptionRequired(settings)
      )
    },

    async stopAudioCapture(): Promise<AudioCaptureStatus> {
      return asrSessionManager.stop()
    },

    getAudioCaptureStatus(): AudioCaptureStatus {
      return asrSessionManager.getStatus()
    },

    pushAudioPcm(channel: AudioChannel, pcmData: Uint8Array | Buffer): void {
      asrSessionManager.pushPcm(channel, pcmData)
    },

    sliceMicPcmBuffer(startMs: number, endMs: number): Buffer {
      return asrSessionManager.sliceMicPcmBuffer(startMs, endMs)
    },

    onTranscriptStreamEvent(listener: (event: TranscriptStreamEvent) => void): () => void {
      return asrSessionManager.onEvent(listener)
    },

    listSessions(): InterviewSession[] {
      const rows = db
        .prepare(
          `SELECT s.*,
                  (SELECT COUNT(*) FROM qa_records q WHERE q.session_id = s.id) AS qa_count
           FROM interview_sessions s
           ORDER BY s.updated_at DESC, s.created_at DESC`
        )
        .all() as unknown as SessionRow[]
      return rows.map(mapSessionRow)
    },

    getSessionDetail(id: string): InterviewSessionDetail | null {
      const session = findSessionById(id)
      if (!session) return null

      return {
        session,
        transcriptSegments: listTranscriptSegments(id),
        qaRecords: listQaRecords(id)
      }
    },

    createSession(input?: CreateInterviewSessionInput): InterviewSession {
      const parsed = CreateInterviewSessionInputSchema.parse(input) ?? {}
      const now = clock.now()
      const nowIso = now.toISOString()
      const id = generateId()
      const position = (parsed.position ?? '').trim()
      const title = deriveSessionTitle(parsed.title ?? '', position, now)
      const jd = (parsed.jd ?? '').trim()
      const resumeId = parsed.resumeId && parsed.resumeId.trim() ? parsed.resumeId.trim() : null
      const mountedKbIds = normalizeIdList(parsed.mountedKbIds)
      const captureMode: CaptureMode = parsed.captureMode ?? 'dual'

      db.prepare(
        `INSERT INTO interview_sessions (
           id, title, position, jd,
           resume_id, mounted_kb_ids_json, status, capture_mode,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`
      ).run(
        id,
        title,
        position,
        jd,
        resumeId,
        JSON.stringify(mountedKbIds),
        captureMode,
        nowIso,
        nowIso
      )

      return requireSessionById(id)
    },

    updateSession(id: string, input: UpdateInterviewSessionInput): InterviewSession {
      const existing = requireSessionById(id)
      const parsed = UpdateInterviewSessionInputSchema.parse(input)
      const now = clock.now()
      const nowIso = now.toISOString()

      const position = parsed.position !== undefined ? parsed.position.trim() : existing.position
      const title =
        parsed.title !== undefined
          ? deriveSessionTitle(parsed.title, position, now)
          : existing.title
      const jd = parsed.jd !== undefined ? parsed.jd.trim() : existing.jd
      const resumeId =
        parsed.resumeId !== undefined
          ? parsed.resumeId && parsed.resumeId.trim()
            ? parsed.resumeId.trim()
            : null
          : existing.resumeId
      const mountedKbIds =
        parsed.mountedKbIds !== undefined
          ? normalizeIdList(parsed.mountedKbIds)
          : existing.mountedKbIds
      const captureMode = parsed.captureMode ?? existing.captureMode

      db.prepare(
        `UPDATE interview_sessions
         SET title = ?, position = ?, jd = ?,
             resume_id = ?, mounted_kb_ids_json = ?, capture_mode = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        title,
        position,
        jd,
        resumeId,
        JSON.stringify(mountedKbIds),
        captureMode,
        nowIso,
        id
      )

      const updated = requireSessionById(id)
      if (
        parsed.captureMode !== undefined &&
        asrSessionManager.getActiveSessionId() === id
      ) {
        void asrSessionManager.reconcile(
          updated.captureMode,
          isMicTranscriptionRequired(readSettings())
        )
      }
      emitDesktopEvent({ type: 'sessionChanged', sessionId: id })
      return updated
    },

    endSession(id: string): InterviewSession {
      if (asrSessionManager.getActiveSessionId() === id) {
        void asrSessionManager.stop()
      }
      const ended = setSessionStatus(id, 'ended')
      emitDesktopEvent({ type: 'sessionChanged', sessionId: id })
      if (windowMode === 'floating' && activeSessionId === id) {
        applyWindowMode('main')
      }
      return ended
    },

    resumeSession(id: string): InterviewSession {
      const resumed = setSessionStatus(id, 'active')
      emitDesktopEvent({ type: 'sessionChanged', sessionId: id })
      return resumed
    },

    deleteSession(id: string): void {
      requireSessionById(id)
      if (asrSessionManager.getActiveSessionId() === id) {
        void asrSessionManager.stop()
      }
      const imagePaths = listQaRecords(id)
        .map((r) => r.imagePath)
        .filter((p): p is string => Boolean(p))
      db.prepare('DELETE FROM interview_sessions WHERE id = ?').run(id)
      cleanupSessionAttachments({
        attachmentsRootDir,
        sessionId: id,
        imagePaths
      })
      if (activeSessionId === id) {
        activeSessionId = null
        if (windowMode === 'floating') {
          applyWindowMode('main')
        }
      }
      emitDesktopEvent({ type: 'sessionChanged', sessionId: id })
    },

    async exportSessionMarkdown(
      input: ExportSessionMarkdownInput
    ): Promise<ExportSessionMarkdownResult> {
      const parsed = ExportSessionMarkdownInputSchema.parse(input)
      const session = requireSessionById(parsed.sessionId)
      if (!desktopHost.saveMarkdownFile) {
        throw new Error('当前运行环境不支持导出 Markdown 文件')
      }
      const detail: InterviewSessionDetail = {
        session,
        transcriptSegments: listTranscriptSegments(session.id),
        qaRecords: listQaRecords(session.id)
      }
      const content = formatSessionMarkdown(detail, {
        includeTranscripts: parsed.includeTranscripts
      })
      const defaultFileName = sanitizeMarkdownFileName(`${session.title}-复盘`)
      return desktopHost.saveMarkdownFile({ defaultFileName, content })
    },

    async askQuestion(input: AskQuestionInput): Promise<QaRecord> {
      const parsed = AskQuestionInputSchema.parse(input)
      const hasImage = Boolean(parsed.imageDataUrl?.trim())
      const questionText =
        (parsed.questionText ?? '').trim() ||
        (hasImage ? DEFAULT_IMAGE_QUESTION_TEXT : '')
      const triggerType: QaTriggerType = parsed.triggerType ?? (hasImage ? 'screenshot' : 'text')
      const record = await executeQaRequest({
        sessionId: parsed.sessionId,
        questionText,
        imageDataUrl: parsed.imageDataUrl,
        triggerType,
        enableSkipGate: false
      })
      if (!record) {
        throw new Error('未能生成问答记录')
      }
      if (triggerType === 'manual' || triggerType === 'text' || triggerType === 'screenshot') {
        triggerEngine.recordManualTrigger(parsed.sessionId, parsed.segmentId)
      }
      return record
    },

    async quickAnswer(sessionId: string): Promise<QaRecord | null> {
      return performQuickAnswer(sessionId)
    },

    deleteQaRecord(sessionId: string, qaRecordId: string): InterviewSessionDetail {
      requireSessionById(sessionId)
      const row = db
        .prepare('SELECT * FROM qa_records WHERE id = ? AND session_id = ?')
        .get(qaRecordId, sessionId) as QaRecordRow | undefined
      if (!row) {
        throw new Error(`Q&A record not found: ${qaRecordId}`)
      }
      db.prepare('DELETE FROM qa_records WHERE id = ? AND session_id = ?').run(qaRecordId, sessionId)
      resequenceQaRecords(sessionId)
      deleteSessionImageFile(attachmentsRootDir, row.image_path)
      const nowIso = clock.now().toISOString()
      db.prepare('UPDATE interview_sessions SET updated_at = ? WHERE id = ?').run(nowIso, sessionId)
      emitDesktopEvent({ type: 'sessionChanged', sessionId })
      return {
        session: requireSessionById(sessionId),
        transcriptSegments: listTranscriptSegments(sessionId),
        qaRecords: listQaRecords(sessionId)
      }
    },

    deleteTranscriptSegment(sessionId: string, segmentId: string): InterviewSessionDetail {
      requireSessionById(sessionId)
      const row = db
        .prepare('SELECT id FROM transcript_segments WHERE id = ? AND session_id = ?')
        .get(segmentId, sessionId) as { id?: string } | undefined
      if (!row) {
        throw new Error(`Transcript segment not found: ${segmentId}`)
      }
      db.prepare('DELETE FROM transcript_segments WHERE id = ? AND session_id = ?').run(
        segmentId,
        sessionId
      )
      triggerEngine.removeSegment(segmentId)
      const nowIso = clock.now().toISOString()
      db.prepare('UPDATE interview_sessions SET updated_at = ? WHERE id = ?').run(nowIso, sessionId)
      emitDesktopEvent({ type: 'sessionChanged', sessionId })
      return {
        session: requireSessionById(sessionId),
        transcriptSegments: listTranscriptSegments(sessionId),
        qaRecords: listQaRecords(sessionId)
      }
    },

    getActiveQaStream(): StreamingQaSnapshot | null {
      return activeQaStream ? { ...activeQaStream, sourceBadges: [...activeQaStream.sourceBadges] } : null
    },

    onQaStreamEvent(listener: (event: QaStreamEvent) => void): () => void {
      qaListeners.add(listener)
      return () => {
        qaListeners.delete(listener)
      }
    },

    listResumes(): Resume[] {
      const rows = db
        .prepare('SELECT * FROM resumes ORDER BY updated_at DESC, created_at DESC')
        .all() as unknown as ResumeRow[]
      return rows.map(mapResumeRow)
    },

    createResume(input: CreateResumeInput): Resume {
      const parsed = CreateResumeInputSchema.parse(input)
      return insertResumeRecord({
        title: parsed.title ?? '',
        content: parsed.content,
        sourceType: parsed.sourceType ?? 'manual'
      })
    },

    async importResumeFile(filePath: string): Promise<Resume> {
      if (!documentParser) {
        throw new Error('未初始化文档解析适配器，无法导入文件')
      }
      const parsed = await documentParser.parseFile(filePath)
      return insertResumeRecord(parsed)
    },

    updateResume(id: string, input: UpdateResumeInput): Resume {
      const existing = requireResumeById(id)
      const parsed = UpdateResumeInputSchema.parse(input)
      const nowIso = clock.now().toISOString()
      const title =
        parsed.title !== undefined ? parsed.title.trim() || '未命名简历' : existing.title
      const content = parsed.content !== undefined ? parsed.content.trim() : existing.content

      db.prepare('UPDATE resumes SET title = ?, content = ?, updated_at = ? WHERE id = ?').run(
        title,
        content,
        nowIso,
        id
      )
      return requireResumeById(id)
    },

    deleteResume(id: string): void {
      requireResumeById(id)
      db.prepare('UPDATE interview_sessions SET resume_id = NULL WHERE resume_id = ?').run(id)
      db.prepare('DELETE FROM resumes WHERE id = ?').run(id)
    },

    listKnowledgeBases(): KnowledgeBase[] {
      const rows = db
        .prepare(
          `SELECT kb.id, kb.name, kb.description, kb.created_at, kb.updated_at,
                  COUNT(d.id) AS document_count,
                  COALESCE(SUM(d.char_count), 0) AS total_char_count
           FROM knowledge_bases kb
           LEFT JOIN knowledge_documents d ON d.kb_id = kb.id
           GROUP BY kb.id
           ORDER BY kb.updated_at DESC, kb.created_at DESC`
        )
        .all() as unknown as KnowledgeBaseRow[]
      return rows.map(mapKnowledgeBaseRow)
    },

    createKnowledgeBase(input: CreateKnowledgeBaseInput): KnowledgeBase {
      const parsed = CreateKnowledgeBaseInputSchema.parse(input)
      const id = generateId()
      const nowIso = clock.now().toISOString()
      const description = (parsed.description ?? '').trim()

      db.prepare(
        `INSERT INTO knowledge_bases (id, name, description, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      ).run(id, parsed.name, description, nowIso, nowIso)

      return requireKnowledgeBaseById(id)
    },

    updateKnowledgeBase(id: string, input: UpdateKnowledgeBaseInput): KnowledgeBase {
      const existing = requireKnowledgeBaseById(id)
      const parsed = UpdateKnowledgeBaseInputSchema.parse(input)
      const nowIso = clock.now().toISOString()
      const name = parsed.name !== undefined ? parsed.name : existing.name
      const description =
        parsed.description !== undefined ? parsed.description.trim() : existing.description

      db.prepare(
        'UPDATE knowledge_bases SET name = ?, description = ?, updated_at = ? WHERE id = ?'
      ).run(name, description, nowIso, id)

      return requireKnowledgeBaseById(id)
    },

    deleteKnowledgeBase(id: string): void {
      requireKnowledgeBaseById(id)
      const sessions = db
        .prepare('SELECT id, mounted_kb_ids_json FROM interview_sessions')
        .all() as unknown as { id: string; mounted_kb_ids_json: string }[]
      const updateMounted = db.prepare(
        'UPDATE interview_sessions SET mounted_kb_ids_json = ? WHERE id = ?'
      )
      for (const session of sessions) {
        const mounted = parseJsonStringArray(session.mounted_kb_ids_json)
        if (mounted.includes(id)) {
          const nextMounted = mounted.filter((kbId) => kbId !== id)
          updateMounted.run(JSON.stringify(nextMounted), session.id)
        }
      }

      deleteKnowledgeBaseChunks(db, id)
      db.prepare('DELETE FROM knowledge_bases WHERE id = ?').run(id)
    },

    listKnowledgeDocuments(kbId: string): KnowledgeDocument[] {
      requireKnowledgeBaseById(kbId)
      const rows = db
        .prepare(
          'SELECT * FROM knowledge_documents WHERE kb_id = ? ORDER BY updated_at DESC, created_at DESC'
        )
        .all(kbId) as unknown as KnowledgeDocumentRow[]
      return rows.map(mapKnowledgeDocumentRow)
    },

    createKnowledgeDocument(input: CreateKnowledgeDocumentInput): KnowledgeDocument {
      const parsed = CreateKnowledgeDocumentInputSchema.parse(input)
      return insertKnowledgeDocumentRecord({
        kbId: parsed.kbId,
        title: parsed.title ?? '',
        content: parsed.content,
        sourceType: parsed.sourceType ?? 'manual'
      })
    },

    async importKnowledgeDocumentFile(kbId: string, filePath: string): Promise<KnowledgeDocument> {
      requireKnowledgeBaseById(kbId)
      if (!documentParser) {
        throw new Error('未初始化文档解析适配器，无法导入文件')
      }
      const parsed = await documentParser.parseFile(filePath)
      return insertKnowledgeDocumentRecord({
        kbId,
        ...parsed
      })
    },

    updateKnowledgeDocument(id: string, input: UpdateKnowledgeDocumentInput): KnowledgeDocument {
      const existing = requireKnowledgeDocumentById(id)
      const parsed = UpdateKnowledgeDocumentInputSchema.parse(input)
      const nowIso = clock.now().toISOString()
      const title =
        parsed.title !== undefined ? parsed.title.trim() || '未命名知识文档' : existing.title
      const content = parsed.content !== undefined ? parsed.content.trim() : existing.content
      const charCount = content.length

      db.prepare(
        `UPDATE knowledge_documents
         SET title = ?, content = ?, char_count = ?, updated_at = ?
         WHERE id = ?`
      ).run(title, content, charCount, nowIso, id)

      replaceDocumentChunks({
        db,
        generateId,
        docId: id,
        kbId: existing.kbId,
        docTitle: title,
        content
      })
      touchKnowledgeBase(existing.kbId, nowIso)
      return requireKnowledgeDocumentById(id)
    },

    deleteKnowledgeDocument(id: string): void {
      const existing = requireKnowledgeDocumentById(id)
      const nowIso = clock.now().toISOString()
      deleteDocumentChunks(db, id)
      db.prepare('DELETE FROM knowledge_documents WHERE id = ?').run(id)
      touchKnowledgeBase(existing.kbId, nowIso)
    },

    getVoiceprintProfile(): VoiceprintProfileSummary {
      return voiceprintService.getProfileSummary()
    },

    enrollVoiceprint(
      pcmData: Uint8Array | Buffer,
      options?: VoiceprintEnrollOptions
    ): VoiceprintProfileSummary {
      return voiceprintService.enroll(pcmData, options)
    },

    selectVoiceprint(profileId: string): VoiceprintProfileSummary {
      return voiceprintService.selectProfile(profileId)
    },

    deleteVoiceprint(profileId?: string): VoiceprintProfileSummary {
      return voiceprintService.deleteProfile(profileId)
    },

    updateVoiceprintThreshold(threshold: number, profileId?: string): VoiceprintProfileSummary {
      return voiceprintService.updateThreshold(threshold, profileId)
    },

    verifyVoiceprint(pcmData: Uint8Array | Buffer): VoiceprintMatchResult {
      return voiceprintService.verify(pcmData)
    },

    importVoiceprintModel(filePath: string): Promise<VoiceprintProfileSummary> {
      return voiceprintService.importModelFile(filePath)
    },

    downloadVoiceprintModel(
      onProgress?: (progress: VoiceprintDownloadProgress) => void
    ): Promise<VoiceprintProfileSummary> {
      return voiceprintService.downloadModel(onProgress)
    },

    deleteVoiceprintModel(): VoiceprintProfileSummary {
      return voiceprintService.deleteModel()
    },

    close(): void {
      unsubscribeFloatingBounds?.()
      desktopHost.unregisterAllShortcuts?.()
      unsubscribeTriggerEngine()
      triggerEngine.reset()
      void asrSessionManager.stop()
      db.close()
    }
  }
}
