import { randomUUID } from 'node:crypto'
import { basename, dirname, extname, join } from 'node:path'
import {
  AnswerStyleSchema,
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
  ExtractHotwordsInputSchema,
  FloatingWindowBoundsSchema,
  ImportDocumentOptionsSchema,
  LLM_OVERRIDE_ROLES,
  MAX_SILENCE_TIMEOUT_MS,
  MAX_UI_FONT_SCALE,
  MIN_SILENCE_TIMEOUT_MS,
  MIN_UI_FONT_SCALE,
  TestOfflineCliInputSchema,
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
  UpdateTranscriptSpeakerInputSchema,
  type AnswerMode,
  type AnswerStyle,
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
  type DocumentFileInspection,
  type DocumentSourceType,
  type ExportSessionMarkdownInput,
  type ExportSessionMarkdownResult,
  type ExtractHotwordsInput,
  type ExtractHotwordsResult,
  type FloatingWindowBounds,
  type GlobalShortcuts,
  type ImportDocumentOptions,
  type InterviewSession,
  type InterviewSessionDetail,
  type InterviewSessionStatus,
  type KnowledgeBase,
  type KnowledgeDocument,
  type KnowledgeEnrichmentStatus,
  type LlmConfigSummary,
  type LlmConnectionTarget,
  type LlmConnectionTestResult,
  type LlmOverrideRole,
  type LlmRoleConfigSummary,
  type ManualSpeaker,
  type OfflineCliTestResult,
  type QaRecord,
  type QaStreamEvent,
  type QaTriggerType,
  type ReasoningEffort,
  type Resume,
  type ShortcutAction,
  type Speaker,
  type StreamingQaSnapshot,
  type TestOfflineCliInput,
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
import {
  deleteTranscriptSegmentById,
  openDatabase,
  updateTranscriptSegmentSpeaker,
  updateTranscriptDisplay,
  type SqliteDb
} from './db'
import {
  cleanupSessionAttachments,
  deleteSessionImageFile,
  parseImageDataUrl,
  persistSessionImage,
  readSessionImageDataUrl
} from './image-attachments'
import {
  buildChunkEnrichmentPrompt,
  CHUNK_ENRICHMENT_SYSTEM_PROMPT,
  deleteDocumentChunks,
  deleteKnowledgeBaseChunks,
  ensureKnowledgeIndexVersion,
  parseChunkEnrichmentResponse,
  replaceDocumentChunks,
  retrieveKnowledgeContext,
  updateKnowledgeChunksSearchTags,
  type InsertedKnowledgeChunk
} from './knowledge-retrieval'
import { formatSessionMarkdown, sanitizeMarkdownFileName } from './markdown-exporter'
import { parseDocumentWithPipeline } from './pdf-import-pipeline'
import {
  appendLlmResponseLog,
  writeLlmRequestLog,
  writeOfflineLlmLog,
  type OfflineLlmExecutedPath,
  type OfflineLlmTaskType
} from './llm-debug-logger'
import type {
  AsrResolvedConfig,
  Clock,
  ExternalPorts,
  LlmChatMessage,
  LlmResolvedConfig,
  LlmUsage
} from './ports'
import {
  buildQaMessages,
  LEGACY_SKIP_GATE_TOKEN,
  maskApiKey,
  SKIP_GATE_TOKEN,
  MAX_HISTORY_TURNS,
  splitTwoSectionAnswer
} from './prompt-builder'
import { BUNDLED_SECRET_PLACEHOLDER, type BundledShareConfig } from './share-config'
import { TranscriptPostProcessor } from './transcript-post-processor'
import { TriggerEngine } from './trigger-engine'
import { VoiceprintService } from './voiceprint-service'

export interface CreateApplicationCoreOptions {
  dbPath: string
  attachmentsDir?: string
  llmDebugLogDir?: string
  bundledShareConfig?: BundledShareConfig
  ports: ExternalPorts
}

export interface ApplicationCore {
  getSettings(): AppSettings
  updateSettings(patch: UpdateAppSettingsInput): AppSettings
  getDesktopWindowState(): DesktopWindowState
  setWindowMode(mode: WindowMode, sessionId?: string): DesktopWindowState
  setActiveSession(sessionId: string | null): DesktopWindowState
  setFloatingClickThrough(enabled: boolean): DesktopWindowState
  triggerScreenshotQa(sessionId?: string): Promise<QaRecord | null>
  readQaImageDataUrl(imagePath: string): string | null
  onDesktopEvent(listener: (event: DesktopEvent) => void): () => void
  getLlmConfig(): LlmConfigSummary
  updateLlmConfig(input: UpdateLlmConfigInput): LlmConfigSummary
  testLlmConnection(
    override?: UpdateLlmConfigInput,
    target?: LlmConnectionTarget
  ): Promise<LlmConnectionTestResult>
  testOfflineCli(input: TestOfflineCliInput): Promise<OfflineCliTestResult>
  getAsrConfig(): AsrConfigSummary
  updateAsrConfig(input: UpdateAsrConfigInput): AsrConfigSummary
  testAsrConnection(override?: UpdateAsrConfigInput): Promise<AsrConnectionTestResult>
  startAudioCapture(sessionId: string): Promise<AudioCaptureStatus>
  stopAudioCapture(): Promise<AudioCaptureStatus>
  drainVoiceprint(): Promise<void>
  getAudioCaptureStatus(): AudioCaptureStatus
  pushAudioPcm(channel: AudioChannel, pcmData: Uint8Array | Buffer, sampleSeq?: number): void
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
  updateTranscriptSegmentSpeaker(
    sessionId: string,
    segmentId: string,
    speaker: ManualSpeaker
  ): TranscriptSegment
  getActiveQaStream(): StreamingQaSnapshot | null
  onQaStreamEvent(listener: (event: QaStreamEvent) => void): () => void
  inspectDocumentFile(filePath: string): Promise<DocumentFileInspection>
  listResumes(): Resume[]
  createResume(input: CreateResumeInput): Resume
  importResumeFile(filePath: string, options?: ImportDocumentOptions): Promise<Resume>
  updateResume(id: string, input: UpdateResumeInput): Resume
  deleteResume(id: string): void
  listKnowledgeBases(): KnowledgeBase[]
  createKnowledgeBase(input: CreateKnowledgeBaseInput): KnowledgeBase
  updateKnowledgeBase(id: string, input: UpdateKnowledgeBaseInput): KnowledgeBase
  deleteKnowledgeBase(id: string): void
  listKnowledgeDocuments(kbId: string): KnowledgeDocument[]
  createKnowledgeDocument(input: CreateKnowledgeDocumentInput): KnowledgeDocument
  importKnowledgeDocumentFile(
    kbId: string,
    filePath: string,
    options?: ImportDocumentOptions
  ): Promise<KnowledgeDocument>
  updateKnowledgeDocument(id: string, input: UpdateKnowledgeDocumentInput): KnowledgeDocument
  deleteKnowledgeDocument(id: string): void
  enrichKnowledgeDocument(id: string): Promise<KnowledgeDocument>
  flushKnowledgeEnrichment(): Promise<void>
  extractHotwords(input: ExtractHotwordsInput): Promise<ExtractHotwordsResult>
  getVoiceprintProfile(): VoiceprintProfileSummary
  enrollVoiceprint(
    pcmData: Uint8Array | Buffer,
    options?: VoiceprintEnrollOptions
  ): Promise<VoiceprintProfileSummary>
  selectVoiceprint(profileId: string): VoiceprintProfileSummary
  deleteVoiceprint(profileId?: string): VoiceprintProfileSummary
  updateVoiceprintThreshold(threshold: number, profileId?: string): VoiceprintProfileSummary
  verifyVoiceprint(pcmData: Uint8Array | Buffer): Promise<VoiceprintMatchResult>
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
const LLM_ROLE_KEYS: Record<LlmOverrideRole, { metaKey: string; secretKey: string }> = {
  vision: { metaKey: 'llm.vision.meta', secretKey: 'llm.vision.apiKey' },
  offline: { metaKey: 'llm.offline.meta', secretKey: 'llm.offline.apiKey' },
  refine: { metaKey: 'llm.refine.meta', secretKey: 'llm.refine.apiKey' }
}
const ASR_META_KEY = 'asr_meta'
const ASR_TENCENT_SECRET_KEY = 'asr_tencent_secret_key_enc'
const ASR_DASHSCOPE_SECRET_KEY = 'asr_dashscope_api_key_enc'
const DEFAULT_SCREENSHOT_QUESTION_TEXT = '请结合截图内容解答这道面试题'
const DEFAULT_IMAGE_QUESTION_TEXT = '请结合图片内容解答这道面试题'
const RECENT_TRANSCRIPT_WINDOW_MS = 180_000
const MAX_EXTRACTED_HOTWORDS = 80
const MAX_HOTWORD_SOURCE_CHARS = 12_000
const ENRICHMENT_BATCH_SIZE = 16

const QA_TEXT_REASONING_EFFORT: Record<AnswerMode, ReasoningEffort> = {
  fast: 'none',
  standard: 'none'
}

export function resolveQaReasoningEffort(
  answerMode: AnswerMode,
  hasImage: boolean,
  settings?: Pick<AppSettings, 'fastReasoningEffort' | 'standardReasoningEffort'>
): ReasoningEffort {
  if (hasImage) return 'high'
  if (settings) {
    return answerMode === 'fast'
      ? settings.fastReasoningEffort
      : settings.standardReasoningEffort
  }
  return QA_TEXT_REASONING_EFFORT[answerMode]
}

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
  hotwords_json: string
  status: InterviewSessionStatus
  capture_mode: CaptureMode
  qa_count?: number
  created_at: string
  updated_at: string
}

interface TranscriptRow {
  display_text?: string | null
  display_speaker?: Speaker | null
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
  hotwords_json: string
  created_at: string
  updated_at: string
}

interface KnowledgeBaseRow {
  id: string
  name: string
  description: string
  hotwords_json: string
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
  is_pinned: number
  total_chunks?: number | null
  enriched_chunks?: number | null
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
    hotwords: parseJsonStringArray(row.hotwords_json),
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
    speaker: row.display_speaker ?? row.speaker,
    text: row.display_text ?? row.text,
    ...(row.display_text ? { rawText: row.text } : {}),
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
    hotwords: parseJsonStringArray(row.hotwords_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function mapKnowledgeBaseRow(row: KnowledgeBaseRow): KnowledgeBase {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    hotwords: parseJsonStringArray(row.hotwords_json),
    documentCount: Number(row.document_count ?? 0),
    totalCharCount: Number(row.total_char_count ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function mapKnowledgeDocumentRow(
  row: KnowledgeDocumentRow,
  isEnriching = false
): KnowledgeDocument {
  const totalChunks = Number(row.total_chunks ?? 0)
  const enrichedChunks = Number(row.enriched_chunks ?? 0)
  const enrichmentStatus: KnowledgeEnrichmentStatus = isEnriching
    ? 'enriching'
    : enrichedChunks > 0
      ? 'enriched'
      : 'none'
  return {
    id: row.id,
    kbId: row.kb_id,
    title: row.title,
    sourceType: row.source_type,
    content: row.content,
    charCount: Number(row.char_count ?? 0),
    isPinned: row.is_pinned === 1,
    enrichmentStatus,
    totalChunks,
    enrichedChunks,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

interface SkipGateStreamController {
  readonly skipped: boolean
  pushDelta(delta: string): void
  finalize(streamedResult: string): string | null
}

const MAX_LEGACY_SKIP_PREFIX_CHARS = LEGACY_SKIP_GATE_TOKEN.length

function isSkipTokenMatch(upperText: string): boolean {
  return upperText.startsWith(SKIP_GATE_TOKEN) || upperText.startsWith(LEGACY_SKIP_GATE_TOKEN)
}

function isPotentialSkipTokenPrefix(upperText: string): boolean {
  if (upperText.length === 0) {
    return true
  }
  // Single-char sentinel `~` matches immediately above; only buffer when starting with `[` for legacy `[SKIP]`
  if (upperText.startsWith('[') && upperText.length < MAX_LEGACY_SKIP_PREFIX_CHARS) {
    return LEGACY_SKIP_GATE_TOKEN.startsWith(upperText)
  }
  return false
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
        if (isSkipTokenMatch(upper)) {
          state = 'skipped'
          params.abortController.abort()
          return
        }
        if (isPotentialSkipTokenPrefix(upper)) {
          if (!upper) buffer = ''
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
        if (!candidate || isSkipTokenMatch(candidate.toUpperCase())) {
          state = 'skipped'
          return null
        }
        state = 'passing'
        rawAnswer = buffer || streamedResult
        params.onStart()
        params.onDelta(rawAnswer, rawAnswer)
        return rawAnswer
      }

      const result = rawAnswer || streamedResult
      return result.trim() ? result : null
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

function normalizeHotwordList(list: string[] | undefined, cap?: number): string[] {
  if (!list) return []
  const seen = new Set<string>()
  const result: string[] = []
  for (const raw of list) {
    const trimmed = raw.trim()
    if (!trimmed) continue
    const key = trimmed.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(trimmed)
    if (cap !== undefined && result.length >= cap) break
  }
  return result
}

function cleanHotwordCandidate(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^[-*•\d.)、\s]+/, '')
    .replace(/^["'`「『【（(]+|["'`」』】）)]+$/g, '')
    .trim()
  if (!cleaned || cleaned.length > 40) return ''
  if (/^[\p{P}\p{S}\s]+$/u.test(cleaned)) return ''
  return cleaned
}

function parseExtractedHotwords(rawText: string): string[] {
  const trimmed = rawText.trim()
  if (!trimmed) return []

  const jsonMatch = trimmed.match(/\[[\s\S]*\]/)
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0])
      if (Array.isArray(parsed)) {
        const cleaned = parsed
          .filter((item): item is string => typeof item === 'string')
          .map(cleanHotwordCandidate)
          .filter(Boolean)
        return normalizeHotwordList(cleaned, MAX_EXTRACTED_HOTWORDS)
      }
    } catch {
      // Fall through to resilient line/delimiter parser
    }
  }

  const withoutFences = trimmed.replace(/```[a-zA-Z]*\n?/g, '').replace(/```/g, '')
  const pieces = withoutFences
    .split(/[\r\n,，、;；]+/)
    .map(cleanHotwordCandidate)
    .filter(Boolean)

  return normalizeHotwordList(pieces, MAX_EXTRACTED_HOTWORDS)
}

function normalizeIdList(ids: string[] | undefined): string[] {
  if (!ids) return []
  return Array.from(new Set(ids.map((id) => id.trim()).filter(Boolean)))
}

function normalizeAndValidateShortcuts(shortcuts: GlobalShortcuts): GlobalShortcuts {
  const normalized: GlobalShortcuts = {
    quickAnswer: shortcuts.quickAnswer.trim(),
    toggleFloating: shortcuts.toggleFloating.trim(),
    screenshotQa: shortcuts.screenshotQa.trim(),
    prevQuestion: shortcuts.prevQuestion.trim(),
    nextQuestion: shortcuts.nextQuestion.trim(),
    toggleClickThrough: shortcuts.toggleClickThrough.trim()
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
  const offlineDebugLogDir = llmDebugLogDir ? join(dirname(llmDebugLogDir), 'offline') : null
  const bundledLlm = options.bundledShareConfig?.llm
  const bundledAsr = options.bundledShareConfig?.asr
  const {
    desktopHost,
    llmClient,
    offlineLlmRunner,
    asrProvider,
    documentParser,
    voiceprintMatcher
  } = options.ports
  let closed = false
  const pendingEnrichmentTasks = new Set<Promise<void>>()
  const enrichmentGenerations = new Map<string, number>()
  const enrichingDocIds = new Set<string>()
  const clock = options.ports.clock ?? SYSTEM_CLOCK
  const generateId = options.ports.idGenerator ?? randomUUID
  ensureKnowledgeIndexVersion(db, generateId)
  const voiceprintService = new VoiceprintService({
    db,
    matcher: voiceprintMatcher,
    clock,
    generateId
  })
  interface ActiveQaExecution {
    generation: number
    requestId: string
    sessionId: string
    triggerType: QaTriggerType
    abortController: AbortController
    flushPendingDelta: () => void
    segmentIds: string[]
    questionText: string
    startedAtMs: number
  }

  const qaListeners = new Set<(event: QaStreamEvent) => void>()
  const desktopListeners = new Set<(event: DesktopEvent) => void>()
  let qaGeneration = 0
  let activeQaExecution: ActiveQaExecution | null = null
  let screenshotCaptureInFlight = false
  let activeQaStream: StreamingQaSnapshot | null = null
  let interruptedAnswer: StreamingQaSnapshot | null = null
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
        if (event.briefAnswer || event.detailedAnswer) interruptedAnswer = null
        activeQaStream = {
          ...activeQaStream,
          rawAnswer: event.rawAnswer,
          briefAnswer: event.briefAnswer,
          detailedAnswer: event.detailedAnswer
        }
      }
    } else if (event.type === 'done' || event.type === 'error' || event.type === 'aborted') {
      if (activeQaStream && activeQaStream.requestId === event.requestId) {
        if (event.type === 'done') {
          interruptedAnswer = null
        } else if (activeQaStream.briefAnswer || activeQaStream.detailedAnswer) {
          interruptedAnswer = { ...activeQaStream, interrupted: true }
        }
        activeQaStream = null
      }
    } else if (event.type === 'skipped' && activeQaStream?.requestId === event.requestId) {
      activeQaStream = null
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
        answerMode?: string
        answerStyle?: string
        singleMicSpeakerMode?: string
        shortcuts?: Partial<GlobalShortcuts> & { toggleStealth?: string }
      }
      const parsedShortcuts: Partial<GlobalShortcuts> = parsed.shortcuts ?? {}
      const normalizedAnswerMode: AnswerMode = parsed.answerMode === 'fast' ? 'fast' : 'standard'
      const parsedAnswerStyle = AnswerStyleSchema.safeParse(parsed.answerStyle)
      const normalizedAnswerStyle: AnswerStyle = parsedAnswerStyle.success
        ? parsedAnswerStyle.data
        : DEFAULT_APP_SETTINGS.answerStyle
      const normalizedSingleMicAiSpeakerEnabled =
        typeof parsed.singleMicAiSpeakerEnabled === 'boolean'
          ? parsed.singleMicAiSpeakerEnabled
          : typeof parsed.singleMicSpeakerMode === 'string'
            ? parsed.singleMicSpeakerMode !== 'voiceprint_only'
            : DEFAULT_APP_SETTINGS.singleMicAiSpeakerEnabled
      const normalizedPolishLevel =
        parsed.transcriptPolishLevel === 'standard' || parsed.transcriptPolishLevel === 'advanced'
          ? parsed.transcriptPolishLevel
          : 'off'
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
        answerMode: normalizedAnswerMode,
        answerStyle: normalizedAnswerStyle,
        singleMicAiSpeakerEnabled: normalizedSingleMicAiSpeakerEnabled,
        transcriptPolishLevel: normalizedPolishLevel,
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
              : DEFAULT_GLOBAL_SHORTCUTS.screenshotQa,
          prevQuestion:
            typeof parsedShortcuts.prevQuestion === 'string'
              ? parsedShortcuts.prevQuestion
              : DEFAULT_GLOBAL_SHORTCUTS.prevQuestion,
          nextQuestion:
            typeof parsedShortcuts.nextQuestion === 'string'
              ? parsedShortcuts.nextQuestion
              : DEFAULT_GLOBAL_SHORTCUTS.nextQuestion,
          toggleClickThrough:
            typeof parsedShortcuts.toggleClickThrough === 'string'
              ? parsedShortcuts.toggleClickThrough
              : DEFAULT_GLOBAL_SHORTCUTS.toggleClickThrough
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
      floatingClickThrough: settings.floatingClickThrough,
      shortcutErrors: { ...shortcutErrors }
    }
  }

  function syncDesktopHost(settings: AppSettings, includeFloatingBounds = false): void {
    desktopHost.setContentProtection(settings.contentProtectionEnabled)
    desktopHost.setAlwaysOnTop(settings.alwaysOnTop)
    desktopHost.setFloatingOpacity?.(settings.floatingOpacity)
    desktopHost.setFloatingIgnoreMouseEvents?.(settings.floatingClickThrough)
    if (includeFloatingBounds) {
      desktopHost.setFloatingBounds?.(settings.floatingBounds)
    }
  }

  function readLlmMeta(): StoredLlmMeta {
    const defaultBaseUrl = bundledLlm?.baseUrl?.trim() || DEFAULT_LLM_BASE_URL
    const defaultModel = bundledLlm?.model?.trim() || ''
    const raw = readSettingRaw(LLM_META_KEY)
    if (!raw) {
      return { baseUrl: defaultBaseUrl, model: defaultModel, apiKeyMask: '' }
    }
    try {
      const parsed = JSON.parse(raw) as Partial<StoredLlmMeta>
      return {
        baseUrl:
          typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim()
            ? parsed.baseUrl
            : defaultBaseUrl,
        model: typeof parsed.model === 'string' ? parsed.model : defaultModel,
        apiKeyMask: typeof parsed.apiKeyMask === 'string' ? parsed.apiKeyMask : ''
      }
    } catch {
      return { baseUrl: defaultBaseUrl, model: defaultModel, apiKeyMask: '' }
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

  function readRoleLlmMeta(role: LlmOverrideRole): StoredLlmMeta {
    const raw = readSettingRaw(LLM_ROLE_KEYS[role].metaKey)
    if (!raw) {
      return { baseUrl: '', model: '', apiKeyMask: '' }
    }
    try {
      const parsed = JSON.parse(raw) as Partial<StoredLlmMeta>
      return {
        baseUrl: typeof parsed.baseUrl === 'string' ? parsed.baseUrl : '',
        model: typeof parsed.model === 'string' ? parsed.model : '',
        apiKeyMask: typeof parsed.apiKeyMask === 'string' ? parsed.apiKeyMask : ''
      }
    } catch {
      return { baseUrl: '', model: '', apiKeyMask: '' }
    }
  }

  function readEncryptedApiKey(): string {
    return readEncryptedSecret(LLM_SECRET_KEY)
  }

  function readRoleEncryptedApiKey(role: LlmOverrideRole): string {
    return readEncryptedSecret(LLM_ROLE_KEYS[role].secretKey)
  }

  function normalizeHotwords(list: string[] | undefined): string[] {
    return normalizeHotwordList(list)
  }

  function resolveBundledTextField(
    overrideValue: string | undefined,
    storedValue: string,
    bundledValue: string | undefined
  ): string {
    const fallback = storedValue.trim() || bundledValue?.trim() || ''
    if (overrideValue === undefined) return fallback
    const trimmed = overrideValue.trim()
    return trimmed === BUNDLED_SECRET_PLACEHOLDER ? fallback : trimmed
  }

  function readAsrMeta(): StoredAsrMeta {
    const fallback: StoredAsrMeta = {
      provider: bundledAsr?.provider === 'dashscope' ? 'dashscope' : 'tencent',
      tencent: {
        appId: '',
        secretId: '',
        secretKeyMask: '',
        engineModelType: bundledAsr?.tencent?.engineModelType?.trim() || DEFAULT_TENCENT_ENGINE_MODEL
      },
      dashscope: {
        model: bundledAsr?.dashscope?.model?.trim() || DEFAULT_DASHSCOPE_ASR_MODEL,
        apiKeyMask: '',
        vocabularyId: bundledAsr?.dashscope?.vocabularyId?.trim() || ''
      },
      hotwords: normalizeHotwords(bundledAsr?.hotwords)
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
    const hasStoredTencentSecret = Boolean(readSettingRaw(ASR_TENCENT_SECRET_KEY))
    const hasBundledTencentSecret = Boolean(bundledAsr?.tencent?.secretKey?.trim())
    const hasTencentSecret = hasStoredTencentSecret || hasBundledTencentSecret
    const hasStoredDashscopeKey = Boolean(readSettingRaw(ASR_DASHSCOPE_SECRET_KEY))
    const hasBundledDashscopeKey = Boolean(bundledAsr?.dashscope?.apiKey?.trim())
    const hasDashscopeKey = hasStoredDashscopeKey || hasBundledDashscopeKey
    return {
      provider: meta.provider,
      tencent: {
        appId:
          meta.tencent.appId || (bundledAsr?.tencent?.appId?.trim() ? BUNDLED_SECRET_PLACEHOLDER : ''),
        secretId:
          meta.tencent.secretId ||
          (bundledAsr?.tencent?.secretId?.trim() ? BUNDLED_SECRET_PLACEHOLDER : ''),
        hasSecretKey: hasTencentSecret,
        secretKeyMask: hasStoredTencentSecret
          ? meta.tencent.secretKeyMask
          : hasBundledTencentSecret
            ? BUNDLED_SECRET_PLACEHOLDER
            : '',
        engineModelType: meta.tencent.engineModelType
      },
      dashscope: {
        model: meta.dashscope.model,
        hasApiKey: hasDashscopeKey,
        apiKeyMask: hasStoredDashscopeKey
          ? meta.dashscope.apiKeyMask
          : hasBundledDashscopeKey
            ? BUNDLED_SECRET_PLACEHOLDER
            : '',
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
        : readEncryptedSecret(ASR_TENCENT_SECRET_KEY) || bundledAsr?.tencent?.secretKey?.trim() || ''

    const dashscopeApiKey =
      parsed.dashscope?.apiKey !== undefined && parsed.dashscope.apiKey.trim() !== ''
        ? parsed.dashscope.apiKey.trim()
        : readEncryptedSecret(ASR_DASHSCOPE_SECRET_KEY) ||
          bundledAsr?.dashscope?.apiKey?.trim() ||
          ''

    return {
      provider: parsed.provider ?? meta.provider,
      tencent: {
        appId: resolveBundledTextField(
          parsed.tencent?.appId,
          meta.tencent.appId,
          bundledAsr?.tencent?.appId
        ),
        secretId: resolveBundledTextField(
          parsed.tencent?.secretId,
          meta.tencent.secretId,
          bundledAsr?.tencent?.secretId
        ),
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

  let captureTargetSessionId: string | null = null

  function resolveSessionHotwords(sessionId: string): string[] {
    const merged: string[] = [...readAsrMeta().hotwords]
    const session = findSessionById(sessionId)
    if (!session) {
      return normalizeHotwords(merged)
    }

    merged.push(...session.hotwords)

    if (session.resumeId) {
      const resume = findResumeById(session.resumeId)
      if (resume) {
        merged.push(...resume.hotwords)
      }
    }

    for (const kbId of session.mountedKbIds) {
      const kb = findKnowledgeBaseById(kbId)
      if (kb) {
        merged.push(...kb.hotwords)
      }
    }

    const job = [session.position, session.jd].join(' ').toLowerCase()
    const relevant = (term: string) => Number(job.includes(term.split('|')[0].toLowerCase()))
    return normalizeHotwords(merged).sort((a, b) => relevant(b) - relevant(a))
  }

  function transcriptSegmentExists(sessionId: string, segmentId: string): boolean {
    const row = db
      .prepare('SELECT id FROM transcript_segments WHERE id = ? AND session_id = ?')
      .get(segmentId, sessionId) as { id?: string } | undefined
    return Boolean(row?.id)
  }

  const transcriptPostProcessor = new TranscriptPostProcessor({
    getLlmClient: () => llmClient,
    resolveLlmConfig: () => resolveRoleLlmConfig('refine'),
    getSessionSegments: (sessionId, segmentId, limit) => {
      const rows = db.prepare(
        `SELECT * FROM transcript_segments WHERE session_id = ?
         AND rowid <= (SELECT rowid FROM transcript_segments WHERE id = ?)
         ORDER BY rowid DESC LIMIT ?`
      ).all(sessionId, segmentId, limit + 1) as unknown as TranscriptRow[]
      return rows.reverse().map(mapRawTranscript)
    },
    getSessionHotwords: resolveSessionHotwords,
    segmentExists: transcriptSegmentExists,
    applySegmentUpdate: (sessionId, segmentId, patch) => {
      updateTranscriptDisplay(db, sessionId, segmentId, patch)
      asrSessionManager.emitSegmentUpdated(sessionId, segmentId, patch)
    }
  })

  const asrSessionManager: AsrSessionManager = new AsrSessionManager({
    getAsrProvider: () => asrProvider,
    resolveAsrConfig: (): AsrResolvedConfig => {
      const base = resolveAsrConfig()
      const targetSessionId = asrSessionManager.getActiveSessionId() ?? captureTargetSessionId
      if (!targetSessionId) return base
      return {
        ...base,
        hotwords: resolveSessionHotwords(targetSessionId)
      }
    },
    persistFinalSegment: insertTranscriptSegment,
    retractMicSegment: (sessionId, segmentId) => {
      deleteTranscriptSegmentById(db, sessionId, segmentId)
      triggerEngine.removeSegment(segmentId)
    },
    onSegmentPersisted: ({ sessionId, segment, needsSpeaker, voiceprintScore }) => {
      const settings = readSettings()
      transcriptPostProcessor.enqueue({
        sessionId,
        segment,
        needsSpeaker,
        polishLevel: settings.transcriptPolishLevel,
        voiceprintScore
      })
    },
    warmVoiceprint: () => voiceprintMatcher?.warmup?.(),
    resetVoiceprint: () => voiceprintService.reset(),
    needsKeywordScore: text => triggerEngine.needsKeywordScore(text),
    scoreMicSegment: (pcmSlice) => voiceprintService.scoreSegment(pcmSlice),
    isVoiceprintReady: () => voiceprintService.hasReadyProfile(),
    canUseAiSpeakerAttribution: () =>
      readSettings().singleMicAiSpeakerEnabled &&
      Boolean(llmClient) &&
      isResolvedLlmReady(resolveRoleLlmConfig('refine')),
    onChannelSpeechActivity: (channel, isActive, nowMs) => {
      triggerEngine.notifyChannelSpeechActivity(channel, isActive, nowMs)
    },
    onTrace: options.ports.onPipelineTrace,
    clock
  })

  function getRoleLlmSummary(role: LlmOverrideRole): LlmRoleConfigSummary {
    const meta = readRoleLlmMeta(role)
    const hasStoredApiKey = Boolean(readSettingRaw(LLM_ROLE_KEYS[role].secretKey))
    return {
      baseUrl: meta.baseUrl,
      model: meta.model,
      hasApiKey: hasStoredApiKey,
      apiKeyMask: hasStoredApiKey ? meta.apiKeyMask : ''
    }
  }

  function getLlmSummary(): LlmConfigSummary {
    const meta = readLlmMeta()
    const hasStoredApiKey = Boolean(readSettingRaw(LLM_SECRET_KEY))
    const hasBundledApiKey = Boolean(bundledLlm?.apiKey?.trim())
    const hasApiKey = hasStoredApiKey || hasBundledApiKey

    return {
      baseUrl: meta.baseUrl,
      model: meta.model,
      hasApiKey,
      apiKeyMask: hasStoredApiKey
        ? meta.apiKeyMask
        : hasBundledApiKey
          ? BUNDLED_SECRET_PLACEHOLDER
          : '',
      vision: getRoleLlmSummary('vision'),
      offline: getRoleLlmSummary('offline'),
      refine: getRoleLlmSummary('refine')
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
        : readEncryptedApiKey() || bundledLlm?.apiKey?.trim() || ''

    return { baseUrl, model, apiKey }
  }

  function resolveRoleLlmConfig(
    role: LlmOverrideRole,
    override?: UpdateLlmConfigInput
  ): LlmResolvedConfig {
    const parsedOverride = override ? UpdateLlmConfigInputSchema.parse(override) : {}
    const primary = resolveLlmConfig(parsedOverride)
    const roleMeta = readRoleLlmMeta(role)
    const roleOverride = parsedOverride[role]

    const roleBaseUrl =
      roleOverride?.baseUrl !== undefined ? roleOverride.baseUrl.trim() : roleMeta.baseUrl.trim()
    const roleModel =
      roleOverride?.model !== undefined ? roleOverride.model.trim() : roleMeta.model.trim()
    const roleApiKey =
      roleOverride?.apiKey !== undefined && roleOverride.apiKey.trim() !== ''
        ? roleOverride.apiKey.trim()
        : readRoleEncryptedApiKey(role)

    return {
      baseUrl: roleBaseUrl || primary.baseUrl,
      model: roleModel || primary.model,
      apiKey: roleApiKey || primary.apiKey
    }
  }

  function isResolvedLlmReady(config: LlmResolvedConfig): boolean {
    return Boolean(config.model && (config.apiKey || isLocalLlmBaseUrl(config.baseUrl)))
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
        'SELECT * FROM transcript_segments WHERE session_id = ? ORDER BY rowid'
      )
      .all(sessionId) as unknown as TranscriptRow[]
    return rows.map(mapTranscriptRow)
  }

  function listRecentTranscriptSegments(
    sessionId: string,
    windowMs = RECENT_TRANSCRIPT_WINDOW_MS
  ): TranscriptSegment[] {
    const since = new Date(clock.now().getTime() - windowMs).toISOString()
    const rows = db.prepare(
      'SELECT * FROM transcript_segments WHERE session_id = ? AND created_at >= ? ORDER BY rowid'
    ).all(sessionId, since) as unknown as TranscriptRow[]
    return rows.map(mapRawTranscript)
  }

  function mapRawTranscript(row: TranscriptRow): TranscriptSegment {
    return mapTranscriptRow({ ...row, display_text: null, display_speaker: null })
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
        `SELECT kb.id, kb.name, kb.description, kb.hotwords_json, kb.created_at, kb.updated_at,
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
      .prepare(
        `SELECT
           d.*,
           COALESCE(c.total_chunks, 0) AS total_chunks,
           COALESCE(c.enriched_chunks, 0) AS enriched_chunks
         FROM knowledge_documents d
         LEFT JOIN (
           SELECT
             doc_id,
             COUNT(*) AS total_chunks,
             SUM(CASE WHEN TRIM(search_tags) <> '' THEN 1 ELSE 0 END) AS enriched_chunks
           FROM knowledge_chunks
           WHERE doc_id = ?
           GROUP BY doc_id
         ) c ON c.doc_id = d.id
         WHERE d.id = ?`
      )
      .get(id, id) as KnowledgeDocumentRow | undefined
    return row ? mapKnowledgeDocumentRow(row, enrichingDocIds.has(row.id)) : null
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
    hotwords?: string[]
  }): Resume {
    const id = generateId()
    const nowIso = clock.now().toISOString()
    const title = params.title.trim() || '未命名简历'
    const content = params.content.trim()
    const hotwords = normalizeHotwords(params.hotwords)
    db.prepare(
      `INSERT INTO resumes (id, title, source_type, content, hotwords_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(id, title, params.sourceType, content, JSON.stringify(hotwords), nowIso, nowIso)
    return requireResumeById(id)
  }

  function insertKnowledgeDocumentRecord(params: {
    kbId: string
    title: string
    content: string
    sourceType: DocumentSourceType
    isPinned?: boolean
  }): KnowledgeDocument {
    requireKnowledgeBaseById(params.kbId)
    const id = generateId()
    const nowIso = clock.now().toISOString()
    const title = params.title.trim() || '未命名知识文档'
    const content = params.content.trim()
    const charCount = content.length
    const isPinned = params.isPinned ? 1 : 0

    db.prepare(
      `INSERT INTO knowledge_documents (
         id, kb_id, title, source_type, content, char_count, is_pinned, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, params.kbId, title, params.sourceType, content, charCount, isPinned, nowIso, nowIso)

    const insertedChunks = replaceDocumentChunks({
      db,
      generateId,
      docId: id,
      kbId: params.kbId,
      docTitle: title,
      content
    })
    touchKnowledgeBase(params.kbId, nowIso)
    scheduleKnowledgeDocumentEnrichment(id, title, insertedChunks)
    return requireKnowledgeDocumentById(id)
  }

  async function runOfflineLlmTask(
    prompt: string,
    systemPrompt: string,
    taskOptions?: {
      preferComplete?: boolean
      taskType?: OfflineLlmTaskType
      targetLabel?: string
    }
  ): Promise<string> {
    const settings = readSettings()
    const startedAt = clock.now()
    const startedMs = startedAt.getTime()
    const taskType: OfflineLlmTaskType = taskOptions?.taskType ?? 'hotword-extract'
    const targetLabel = taskOptions?.targetLabel ?? ''
    const cliCommand =
      settings.offlineLlmEngine !== 'api'
        ? settings.offlineCliCommand.trim() || undefined
        : undefined
    let triedCli = false
    let fallbackReason: string | undefined

    const recordOfflineLog = (entry: {
      executedPath: OfflineLlmExecutedPath
      status: 'done' | 'error'
      outputPreview?: string
      errorMessage?: string
    }): void => {
      if (!offlineDebugLogDir) return
      writeOfflineLlmLog({
        logDir: offlineDebugLogDir,
        timestamp: startedAt,
        taskType,
        targetLabel,
        configuredEngine: settings.offlineLlmEngine,
        executedPath: entry.executedPath,
        cliCommand,
        fallbackReason,
        durationMs: Math.max(0, clock.now().getTime() - startedMs),
        status: entry.status,
        outputPreview: entry.outputPreview,
        errorMessage: entry.errorMessage
      })
    }

    if (settings.offlineLlmEngine !== 'api' && offlineLlmRunner) {
      triedCli = true
      try {
        const cliOutput = await offlineLlmRunner.runPrompt({
          engine: settings.offlineLlmEngine,
          customCommand: settings.offlineCliCommand,
          prompt: `${systemPrompt}\n\n${prompt}`
        })
        if (cliOutput.trim()) {
          recordOfflineLog({ executedPath: 'cli', status: 'done', outputPreview: cliOutput })
          return cliOutput
        }
        fallbackReason = '离线 CLI 返回内容为空'
      } catch (err) {
        fallbackReason = err instanceof Error ? err.message : String(err)
      }
    }

    const executedPath: OfflineLlmExecutedPath = triedCli ? 'api-fallback' : 'api'
    try {
      if (!llmClient) {
        throw new Error('未初始化大模型客户端，请检查应用配置')
      }
      const config = resolveRoleLlmConfig('offline')
      if (!isResolvedLlmReady(config)) {
        throw new Error('请先在设置中配置大模型的 Model 名称与 API Key')
      }

      const messages: LlmChatMessage[] = [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: prompt }
      ]

      const output =
        taskOptions?.preferComplete && llmClient.completeChat
          ? await llmClient.completeChat({
              ...config,
              messages,
              reasoningEffort: 'high'
            })
          : await llmClient.streamChat(
              {
                ...config,
                messages,
                reasoningEffort: 'high'
              },
              () => {}
            )

      recordOfflineLog({ executedPath, status: 'done', outputPreview: output })
      return output
    } catch (err) {
      recordOfflineLog({
        executedPath,
        status: 'error',
        errorMessage: err instanceof Error ? err.message : String(err)
      })
      throw err
    }
  }

  function scheduleKnowledgeDocumentEnrichment(
    docId: string,
    docTitle: string,
    chunks: InsertedKnowledgeChunk[],
    options?: { force?: boolean }
  ): void {
    if (closed || chunks.length === 0) return

    const settings = readSettings()
    if (!options?.force && !settings.autoEnrichKnowledgeIndex) return

    const hasCli = settings.offlineLlmEngine !== 'api' && Boolean(offlineLlmRunner)
    const config = resolveRoleLlmConfig('offline')
    const hasApi = Boolean(llmClient && isResolvedLlmReady(config))
    if (!hasCli && !hasApi) return

    const myDocGen = (enrichmentGenerations.get(docId) ?? 0) + 1
    enrichmentGenerations.set(docId, myDocGen)
    enrichingDocIds.add(docId)

    const startedDoc = findKnowledgeDocumentById(docId)
    if (startedDoc) {
      emitDesktopEvent({ type: 'knowledgeDocumentUpdated', document: startedDoc })
    }

    const task = (async () => {
      try {
        for (let offset = 0; offset < chunks.length; offset += ENRICHMENT_BATCH_SIZE) {
          if (closed || enrichmentGenerations.get(docId) !== myDocGen) return

          const batch = chunks.slice(offset, offset + ENRICHMENT_BATCH_SIZE)
          const prompt = buildChunkEnrichmentPrompt(
            docTitle,
            batch.map((chunk) => ({ index: chunk.chunkIndex, content: chunk.content }))
          )
          const rawOutput = await runOfflineLlmTask(prompt, CHUNK_ENRICHMENT_SYSTEM_PROMPT, {
            preferComplete: true,
            taskType: 'knowledge-enrich',
            targetLabel: `${docTitle} (chunks ${batch[0].chunkIndex}-${batch[batch.length - 1].chunkIndex})`
          })

          if (closed || enrichmentGenerations.get(docId) !== myDocGen) return

          const parsedMap = parseChunkEnrichmentResponse(rawOutput)
          if (parsedMap.size === 0) continue

          const updates: Array<{ chunkId: string; tags: string[] }> = []
          for (const chunk of batch) {
            const tags = parsedMap.get(chunk.chunkIndex)
            if (tags && tags.length > 0) {
              updates.push({ chunkId: chunk.id, tags })
            }
          }
          if (updates.length > 0 && !closed && enrichmentGenerations.get(docId) === myDocGen) {
            updateKnowledgeChunksSearchTags(db, docId, updates)
          }
        }
      } catch {
        // Fire-and-forget enrichment never blocks or surfaces errors to document writes
      }
    })().finally(() => {
      pendingEnrichmentTasks.delete(task)
      if (enrichmentGenerations.get(docId) === myDocGen) {
        enrichingDocIds.delete(docId)
        if (!closed) {
          const finishedDoc = findKnowledgeDocumentById(docId)
          if (finishedDoc) {
            emitDesktopEvent({ type: 'knowledgeDocumentUpdated', document: finishedDoc })
          }
        }
      }
    })

    pendingEnrichmentTasks.add(task)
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

  function isLlmReadyForAutoTrigger(): boolean {
    if (!llmClient) return false
    return isResolvedLlmReady(resolveLlmConfig())
  }

  function abortActiveQaExecution(): void {
    if (!activeQaExecution) return
    const prev = activeQaExecution
    prev.flushPendingDelta()
    activeQaExecution = null
    qaGeneration += 1
    prev.abortController.abort()
    emitQaEvent({
      type: 'aborted',
      requestId: prev.requestId,
      sessionId: prev.sessionId
    })
  }

  async function executeQaRequest(params: {
    sessionId: string
    questionText: string
    imageDataUrl?: string
    triggerType: QaTriggerType
    enableSkipGate: boolean
    segmentIds?: string[]
    contextSegments?: string[]
    consumedInterim?: { channel: AudioChannel; startMs: number; normalizedText: string }
    voiceprintHint?: string
  }): Promise<QaRecord | null> {
    const session = requireSessionById(params.sessionId)
    if (!llmClient) {
      throw new Error('未初始化大模型客户端，请检查应用配置')
    }

    const normalizedImageDataUrl = params.imageDataUrl?.trim() || undefined
    if (normalizedImageDataUrl) {
      parseImageDataUrl(normalizedImageDataUrl)
    }

    const config = normalizedImageDataUrl ? resolveRoleLlmConfig('vision') : resolveLlmConfig()
    if (!isResolvedLlmReady(config)) {
      throw new Error('请先在设置中配置大模型的 Model 名称与 API Key')
    }

    if (activeQaExecution !== null) {
      abortActiveQaExecution()
    }

    const myGeneration = ++qaGeneration
    const abortController = new AbortController()
    const settings = readSettings()
    const recentRows = db.prepare(
      'SELECT * FROM qa_records WHERE session_id = ? ORDER BY sequence_no DESC LIMIT ?'
    ).all(session.id, MAX_HISTORY_TURNS) as unknown as QaRecordRow[]
    const existingRecords = recentRows.reverse().map(mapQaRecordRow)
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

    const recentTranscripts = listRecentTranscriptSegments(session.id)
    const recentContextTexts = [
      ...(params.contextSegments ?? []),
      ...existingRecords.slice(-2).flatMap((record) => [
        record.questionText,
        record.briefAnswer || record.detailedAnswer.slice(0, 200)
      ]),
      ...recentTranscripts.slice(-6).map((seg) => seg.text)
    ].filter((text) => text.trim().length > 0)

    const retrievedKnowledge = retrieveKnowledgeContext(
      db,
      session.mountedKbIds,
      params.questionText,
      { recentContextTexts }
    )
    sourceBadges.push(...retrievedKnowledge.sourceBadges)

    const sessionHotwords = resolveSessionHotwords(session.id)
    const messages = buildQaMessages({
      session,
      recentQaRecords: existingRecords,
      settings,
      questionText: params.questionText,
      imageDataUrl: normalizedImageDataUrl,
      resume: linkedResume,
      hotwords: sessionHotwords,
      directKnowledgeBlocks: retrievedKnowledge.directBlocks,
      retrievedKnowledgeBlocks: retrievedKnowledge.retrievedBlocks,
      recentTranscripts,
      enableSkipGate: params.enableSkipGate,
      voiceprintHint: params.voiceprintHint
    })

    const reasoningEffort = resolveQaReasoningEffort(
      settings.answerMode,
      Boolean(normalizedImageDataUrl),
      settings
    )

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
          reasoningEffort,
          sourceBadges,
          messages
        })
      : null

    const emitStart = (): void => {
      if (myGeneration !== qaGeneration) return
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

    const DELTA_FLUSH_INTERVAL_MS = 40
    let lastDeltaEmitRealMs = 0
    let pendingDeltaBuf = ''
    let pendingFullText = ''
    let deltaFlushTimer: ReturnType<typeof setTimeout> | null = null

    const clearDeltaFlushTimer = (): void => {
      if (deltaFlushTimer !== null) {
        clearTimeout(deltaFlushTimer)
        deltaFlushTimer = null
      }
    }

    const flushPendingDelta = (): void => {
      clearDeltaFlushTimer()
      if (!pendingDeltaBuf || myGeneration !== qaGeneration) {
        pendingDeltaBuf = ''
        return
      }
      const deltaToSend = pendingDeltaBuf
      const fullToSend = pendingFullText
      pendingDeltaBuf = ''
      lastDeltaEmitRealMs = Date.now()
      const sections = splitTwoSectionAnswer(fullToSend, settings.answerMode)
      emitQaEvent({
        type: 'delta',
        requestId,
        sessionId: session.id,
        delta: deltaToSend,
        rawAnswer: fullToSend,
        briefAnswer: sections.briefAnswer,
        detailedAnswer: sections.detailedAnswer
      })
    }

    const emitDelta = (delta: string, fullText: string): void => {
      if (myGeneration !== qaGeneration) return
      pendingDeltaBuf += delta
      pendingFullText = fullText
      const nowRealMs = Date.now()
      if (lastDeltaEmitRealMs === 0 || nowRealMs - lastDeltaEmitRealMs >= DELTA_FLUSH_INTERVAL_MS) {
        flushPendingDelta()
      } else if (deltaFlushTimer === null) {
        deltaFlushTimer = setTimeout(
          flushPendingDelta,
          Math.max(1, DELTA_FLUSH_INTERVAL_MS - (nowRealMs - lastDeltaEmitRealMs))
        )
      }
    }

    const waitForBody = params.enableSkipGate || interruptedAnswer?.sessionId === session.id ||
      params.triggerType === 'keyword'
    const streamController = createSkipGateStreamController({
      enableSkipGate: waitForBody,
      abortController,
      onStart: emitStart,
      onDelta: emitDelta
    })

    if (waitForBody) {
      emitQaEvent({
        type: 'checking',
        requestId,
        sessionId: session.id
      })
    }

    const requestStartedAtMs = clock.now().getTime()
    activeQaExecution = {
      generation: myGeneration,
      requestId,
      sessionId: session.id,
      triggerType: params.triggerType,
      abortController,
      flushPendingDelta,
      segmentIds: params.segmentIds ?? [],
      questionText: params.questionText,
      startedAtMs: requestStartedAtMs
    }

    let firstDeltaAtMs: number | null = null
    let firstReasoningAtMs: number | null = null
    let lastReasoningAtMs: number | null = null
    let reasoningChars = 0
    const buildTiming = (): {
      ttftMs: number | null
      totalMs: number
      reasoningMs: number
      reasoningChars: number
    } => {
      const finishedAtMs = clock.now().getTime()
      const reasoningMs =
        reasoningChars > 0 && firstReasoningAtMs !== null
          ? Math.max(0, (firstDeltaAtMs ?? lastReasoningAtMs ?? finishedAtMs) - firstReasoningAtMs)
          : 0
      return {
        ttftMs: firstDeltaAtMs !== null ? Math.max(0, firstDeltaAtMs - requestStartedAtMs) : null,
        totalMs: Math.max(0, finishedAtMs - requestStartedAtMs),
        reasoningMs,
        reasoningChars
      }
    }

    const releaseManual = params.triggerType === 'manual' || params.triggerType === 'text' || params.triggerType === 'screenshot'
      ? triggerEngine.recordManualTrigger(session.id, params.segmentIds, params.consumedInterim)
      : undefined
    let lastUsage: LlmUsage | undefined
    const finalizeSkipped = (): null => {
      releaseManual?.()
      appendLlmResponseLog(debugLogFilePath, { status: 'skipped', timing: buildTiming(), usage: lastUsage })
      emitQaEvent({
        type: 'skipped',
        requestId,
        sessionId: session.id
      })
      return null
    }

    let rawAnswer = ''
    try {
      const streamedResult = await llmClient.streamChat(
        {
          ...config,
          messages,
          signal: abortController.signal,
          reasoningEffort,
          onUsage: (usage) => {
            if (myGeneration !== qaGeneration) return
            lastUsage = usage
          },
          onReasoningDelta: (chunk) => {
            if (myGeneration !== qaGeneration || !chunk) return
            const nowReasoningMs = clock.now().getTime()
            if (firstReasoningAtMs === null) {
              firstReasoningAtMs = nowReasoningMs
            }
            lastReasoningAtMs = nowReasoningMs
            reasoningChars += chunk.length
          }
        },
        (delta) => {
          if (myGeneration !== qaGeneration) return
          if (firstDeltaAtMs === null) {
            firstDeltaAtMs = clock.now().getTime()
          }
          streamController.pushDelta(delta)
        }
      )

      if (myGeneration !== qaGeneration) {
        appendLlmResponseLog(debugLogFilePath, { status: 'aborted', timing: buildTiming(), usage: lastUsage })
        return null
      }

      const finalized = streamController.finalize(streamedResult)
      flushPendingDelta()
      if (finalized === null) {
        return finalizeSkipped()
      }
      rawAnswer = finalized
      const sections = splitTwoSectionAnswer(rawAnswer, settings.answerMode)
      if (!sections.briefAnswer && !sections.detailedAnswer) return finalizeSkipped()
      appendLlmResponseLog(debugLogFilePath, {
        status: 'done',
        rawAnswer,
        timing: buildTiming(),
        usage: lastUsage
      })
    } catch (err) {
      if (myGeneration !== qaGeneration) {
        appendLlmResponseLog(debugLogFilePath, { status: 'aborted', timing: buildTiming(), usage: lastUsage })
        return null
      }
      if (streamController.skipped) {
        return finalizeSkipped()
      }
      releaseManual?.()
      const message = err instanceof Error ? err.message : '大模型请求失败'
      appendLlmResponseLog(debugLogFilePath, {
        status: 'error',
        message,
        timing: buildTiming(),
        usage: lastUsage
      })
      emitQaEvent({
        type: 'error',
        requestId,
        sessionId: session.id,
        message
      })
      throw err
    } finally {
      clearDeltaFlushTimer()
      if (activeQaExecution?.generation === myGeneration) {
        activeQaExecution = null
        queueMicrotask(() => triggerEngine.onQaSettled(session.id))
      }
    }

    if (myGeneration !== qaGeneration) {
      return null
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
    getSessionSegments: (sessionId) => {
      const rows = db.prepare('SELECT * FROM transcript_segments WHERE session_id = ? ORDER BY rowid')
        .all(sessionId) as unknown as TranscriptRow[]
      return rows.map(mapRawTranscript)
    },
    onTrigger: async (request) => {
      if (screenshotCaptureInFlight) return false
      const record = await executeQaRequest({
        sessionId: request.sessionId,
        questionText: request.questionText,
        triggerType: request.triggerType,
        enableSkipGate: request.enableSkipGate,
        segmentIds: request.segmentIds,
        contextSegments: request.contextSegments,
        voiceprintHint: request.voiceprintHint
      })
      return record !== null
    },
    getInFlightQa: () =>
      activeQaExecution
        ? {
            sessionId: activeQaExecution.sessionId,
            triggerType: activeQaExecution.triggerType,
            questionText: activeQaExecution.questionText,
            segmentIds: activeQaExecution.segmentIds,
            hasVisibleBody: activeQaStream?.requestId === activeQaExecution.requestId &&
              Boolean(activeQaStream.briefAnswer.trim() || activeQaStream.detailedAnswer.trim()),
            startedAtMs: activeQaExecution.startedAtMs
          }
        : null,
    onCandidateSegmentCorrectedToMe: (sessionId, segmentId) => {
      // Only abort an unshown silence-gate checking request when its own source segment is proven to be spoken by "me"
      if (
        activeQaExecution &&
        activeQaExecution.sessionId === sessionId &&
        activeQaExecution.triggerType === 'silence' &&
        activeQaStream === null &&
        activeQaExecution.segmentIds.includes(segmentId)
      ) {
        abortActiveQaExecution()
        triggerEngine.onQaSettled(sessionId)
      }
    },
    onTurnPhaseChanged: (sessionId, phase) => {
      emitDesktopEvent({ type: 'turnPhase', sessionId, phase })
    },
    scoreRecentMicSpeech: () => asrSessionManager.scoreRecentMicVoiceprint(),
    onTrace: options.ports.onPipelineTrace,
    clock
  })

  const unsubscribeTriggerEngine = asrSessionManager.onEvent((event, followup) => {
    if (event.type === 'segmentUpdated') return
    triggerEngine.handleTranscriptEvent(event.type === 'final' && followup
      ? { ...event, segment: { ...event.segment, ...followup } }
      : event)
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
    const settings = readSettings()
    desktopHost.setFloatingIgnoreMouseEvents?.(
      windowMode === 'floating' ? settings.floatingClickThrough : false
    )
    const state = buildDesktopWindowState(settings)
    emitDesktopEvent({ type: 'windowState', state })
    return state
  }

  function applyFloatingClickThrough(enabled: boolean): DesktopWindowState {
    const nextEnabled = Boolean(enabled)
    const nextSettings: AppSettings = {
      ...readSettings(),
      floatingClickThrough: nextEnabled
    }
    writeSettingRaw(APP_SETTINGS_KEY, JSON.stringify(nextSettings))
    desktopHost.setFloatingIgnoreMouseEvents?.(nextEnabled)
    const state = buildDesktopWindowState(nextSettings)
    emitDesktopEvent({ type: 'settingsChanged', settings: nextSettings })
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
    return executeQaRequest({
      sessionId: session.id,
      questionText: extracted.questionText,
      segmentIds: extracted.segmentIds,
      consumedInterim: extracted.consumedInterim,
      triggerType: 'manual',
      enableSkipGate: false
    })
  }

  async function performScreenshotQa(
    sessionId?: string,
    options?: { fromShortcut?: boolean }
  ): Promise<QaRecord | null> {
    if (screenshotCaptureInFlight) {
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

    triggerEngine.cancelAutomaticTriggers(targetId)
    abortActiveQaExecution()
    const screenshotGeneration = qaGeneration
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

    if (screenshotGeneration !== qaGeneration) {
      return null
    }
    triggerEngine.cancelAutomaticTriggers(targetId)

    try {
      return await executeQaRequest({
        sessionId: targetId,
        questionText: DEFAULT_SCREENSHOT_QUESTION_TEXT,
        imageDataUrl: capturedDataUrl,
        triggerType: 'screenshot',
        enableSkipGate: false
      })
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
      if (!screenshotCaptureInFlight) {
        void performScreenshotQa(targetId, { fromShortcut: true }).catch((err) => {
          emitDesktopEvent({
            type: 'shortcutAction',
            action: 'screenshotQa',
            sessionId: targetId,
            message: err instanceof Error ? err.message : '截屏提问失败'
          })
        })
      }
      return
    }

    if (action === 'prevQuestion' || action === 'nextQuestion') {
      emitDesktopEvent({
        type: 'shortcutAction',
        action,
        sessionId: activeSessionId
      })
      return
    }

    if (action === 'toggleClickThrough') {
      const currentSettings = readSettings()
      applyFloatingClickThrough(!currentSettings.floatingClickThrough)
      emitDesktopEvent({
        type: 'shortcutAction',
        action: 'toggleClickThrough',
        sessionId: activeSessionId
      })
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
      const mergedShortcuts =
        validatedPatch.shortcuts !== undefined
          ? normalizeAndValidateShortcuts({
              ...currentSettings.shortcuts,
              ...validatedPatch.shortcuts
            })
          : currentSettings.shortcuts
      const nextSettings: AppSettings = {
        ...currentSettings,
        ...validatedPatch,
        shortcuts: mergedShortcuts,
        triggerPhrases:
          validatedPatch.triggerPhrases !== undefined
            ? normalizeTriggerPhrases(validatedPatch.triggerPhrases)
            : currentSettings.triggerPhrases
      }
      writeSettingRaw(APP_SETTINGS_KEY, JSON.stringify(nextSettings))
      if (currentSettings.silenceTriggerEnabled !== nextSettings.silenceTriggerEnabled) {
        triggerEngine.cancelAutomaticTriggers()
      }
      syncDesktopHost(nextSettings, validatedPatch.floatingBounds !== undefined)
      if (validatedPatch.shortcuts !== undefined) {
        registerShortcuts(nextSettings.shortcuts)
      }
      if (
        validatedPatch.transcribeMyVoice !== undefined ||
        validatedPatch.keywordTriggerEnabled !== undefined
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
      const capturing = asrSessionManager.getActiveSessionId()
      if (capturing && capturing !== sessionId) {
        transcriptPostProcessor.cancelSession(capturing)
        void asrSessionManager.stop()
      }
      activeSessionId = sessionId
      const state = buildDesktopWindowState()
      emitDesktopEvent({ type: 'windowState', state })
      return state
    },

    setFloatingClickThrough(enabled: boolean): DesktopWindowState {
      return applyFloatingClickThrough(enabled)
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

      for (const role of LLM_OVERRIDE_ROLES) {
        const rolePatch = parsed[role]
        if (rolePatch === undefined) continue
        const currentRoleMeta = readRoleLlmMeta(role)
        const nextRoleBaseUrl =
          rolePatch.baseUrl !== undefined ? rolePatch.baseUrl.trim() : currentRoleMeta.baseUrl
        const nextRoleModel =
          rolePatch.model !== undefined ? rolePatch.model.trim() : currentRoleMeta.model
        let nextRoleMask = currentRoleMeta.apiKeyMask

        if (rolePatch.apiKey !== undefined) {
          nextRoleMask = writeEncryptedSecret(LLM_ROLE_KEYS[role].secretKey, rolePatch.apiKey)
        }

        writeSettingRaw(
          LLM_ROLE_KEYS[role].metaKey,
          JSON.stringify({
            baseUrl: nextRoleBaseUrl,
            model: nextRoleModel,
            apiKeyMask: nextRoleMask
          } satisfies StoredLlmMeta)
        )
      }

      return getLlmSummary()
    },

    async testLlmConnection(
      override?: UpdateLlmConfigInput,
      target: LlmConnectionTarget = 'primary'
    ): Promise<LlmConnectionTestResult> {
      if (!llmClient) {
        return { ok: false, message: '未初始化大模型客户端适配器' }
      }
      const config =
        target !== 'primary' ? resolveRoleLlmConfig(target, override) : resolveLlmConfig(override)
      if (!config.model) {
        return { ok: false, message: '请先填写 Model 名称' }
      }
      if (!config.apiKey && !isLocalLlmBaseUrl(config.baseUrl)) {
        return { ok: false, message: '请先填写 API Key' }
      }
      return llmClient.testConnection(config)
    },

    async testOfflineCli(input: TestOfflineCliInput): Promise<OfflineCliTestResult> {
      const parsed = TestOfflineCliInputSchema.parse(input)
      if (!offlineLlmRunner) {
        return { ok: false, message: '当前环境未启用本地 CLI 运行器' }
      }
      const startedMs = clock.now().getTime()
      try {
        const output = await offlineLlmRunner.runPrompt({
          engine: parsed.engine,
          customCommand: parsed.customCommand,
          prompt: '请仅回复 OK',
          timeoutMs: 15_000
        })
        const latencyMs = Math.max(0, clock.now().getTime() - startedMs)
        const normalized = output.replace(/\s+/g, ' ').trim()
        const preview = normalized.length > 40 ? `${normalized.slice(0, 40)}…` : normalized
        return {
          ok: true,
          latencyMs,
          message: `CLI 可用（${latencyMs} ms），返回：${preview}`
        }
      } catch (err) {
        const latencyMs = Math.max(0, clock.now().getTime() - startedMs)
        const rawMessage = err instanceof Error ? err.message : String(err)
        const message = /ENOENT/i.test(rawMessage)
          ? `未找到可执行命令，请确认已加入 PATH 或填写完整路径（${rawMessage}）`
          : rawMessage || '离线 CLI 调用失败'
        return {
          ok: false,
          latencyMs,
          message
        }
      }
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
            parsed.tencent?.appId !== undefined &&
            parsed.tencent.appId.trim() !== BUNDLED_SECRET_PLACEHOLDER
              ? parsed.tencent.appId.trim()
              : current.tencent.appId,
          secretId:
            parsed.tencent?.secretId !== undefined &&
            parsed.tencent.secretId.trim() !== BUNDLED_SECRET_PLACEHOLDER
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
      const previous = asrSessionManager.getActiveSessionId()
      if (previous) transcriptPostProcessor.cancelSession(previous)
      captureTargetSessionId = session.id
      try {
        const status = await asrSessionManager.start(
          session.id,
          session.captureMode,
          isMicTranscriptionRequired(settings)
        )
        if (isLlmReadyForAutoTrigger()) {
          void llmClient?.warmupConnection?.(resolveLlmConfig())
        }
        return status
      } finally {
        captureTargetSessionId = null
      }
    },

    async stopAudioCapture(): Promise<AudioCaptureStatus> {
      const activeId = asrSessionManager.getActiveSessionId()
      if (activeId) {
        transcriptPostProcessor.cancelSession(activeId)
      }
      return asrSessionManager.stop()
    },

    drainVoiceprint: () => asrSessionManager.drainVoiceprint(),

    getAudioCaptureStatus(): AudioCaptureStatus {
      return asrSessionManager.getStatus()
    },

    pushAudioPcm(channel: AudioChannel, pcmData: Uint8Array | Buffer, sampleSeq?: number): void {
      asrSessionManager.pushPcm(channel, pcmData, sampleSeq)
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
      const hotwords = normalizeHotwords(parsed.hotwords)
      const captureMode: CaptureMode = parsed.captureMode ?? 'dual'

      db.prepare(
        `INSERT INTO interview_sessions (
           id, title, position, jd,
           resume_id, mounted_kb_ids_json, hotwords_json, status, capture_mode,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`
      ).run(
        id,
        title,
        position,
        jd,
        resumeId,
        JSON.stringify(mountedKbIds),
        JSON.stringify(hotwords),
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
      const hotwords =
        parsed.hotwords !== undefined ? normalizeHotwords(parsed.hotwords) : existing.hotwords
      const captureMode = parsed.captureMode ?? existing.captureMode

      db.prepare(
        `UPDATE interview_sessions
         SET title = ?, position = ?, jd = ?,
             resume_id = ?, mounted_kb_ids_json = ?, hotwords_json = ?, capture_mode = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        title,
        position,
        jd,
        resumeId,
        JSON.stringify(mountedKbIds),
        JSON.stringify(hotwords),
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
      if (activeQaExecution?.sessionId === id) abortActiveQaExecution()
      if (interruptedAnswer?.sessionId === id) interruptedAnswer = null
      transcriptPostProcessor.cancelSession(id)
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
      if (activeQaExecution?.sessionId === id) abortActiveQaExecution()
      if (interruptedAnswer?.sessionId === id) interruptedAnswer = null
      transcriptPostProcessor.cancelSession(id)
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
      const segmentIds = parsed.segmentId ? [parsed.segmentId] : []
      const record = await executeQaRequest({
        sessionId: parsed.sessionId,
        segmentIds,
        questionText,
        imageDataUrl: parsed.imageDataUrl,
        triggerType,
        enableSkipGate: false
      })
      if (!record) {
        throw new Error('未能生成问答记录')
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
      deleteTranscriptSegmentById(db, sessionId, segmentId)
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

    updateTranscriptSegmentSpeaker(
      sessionId: string,
      segmentId: string,
      speaker: ManualSpeaker
    ): TranscriptSegment {
      const parsed = UpdateTranscriptSpeakerInputSchema.parse({
        sessionId,
        segmentId,
        speaker
      })
      requireSessionById(parsed.sessionId)
      const changes = updateTranscriptSegmentSpeaker(
        db,
        parsed.sessionId,
        parsed.segmentId,
        parsed.speaker
      )
      if (changes === 0) {
        throw new Error(`Transcript segment not found: ${parsed.segmentId}`)
      }
      transcriptPostProcessor.markManualSpeakerOverride(parsed.segmentId)
      triggerEngine.handleTranscriptEvent({ type: 'segmentUpdated', ...parsed })
      asrSessionManager.emitSegmentUpdated(parsed.sessionId, parsed.segmentId, {
        speaker: parsed.speaker
      })
      const row = db
        .prepare('SELECT * FROM transcript_segments WHERE id = ? AND session_id = ?')
        .get(parsed.segmentId, parsed.sessionId) as TranscriptRow | undefined
      if (!row) {
        throw new Error(`Transcript segment not found: ${parsed.segmentId}`)
      }
      return mapTranscriptRow(row)
    },

    getActiveQaStream(): StreamingQaSnapshot | null {
      const snapshot = activeQaStream?.briefAnswer || activeQaStream?.detailedAnswer
        ? activeQaStream
        : interruptedAnswer ?? activeQaStream
      return snapshot ? { ...snapshot, sourceBadges: [...snapshot.sourceBadges] } : null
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
        sourceType: parsed.sourceType ?? 'manual',
        hotwords: parsed.hotwords
      })
    },

    async inspectDocumentFile(filePath: string): Promise<DocumentFileInspection> {
      if (!documentParser) {
        throw new Error('未初始化文档解析适配器，无法检查文件')
      }
      if (documentParser.inspectFile) {
        return documentParser.inspectFile(filePath)
      }
      const ext = extname(filePath).toLowerCase()
      const fileName = basename(filePath)
      if (ext === '.md') {
        return { filePath, fileName, sourceType: 'markdown' }
      }
      if (ext === '.pdf') {
        return { filePath, fileName, sourceType: 'pdf' }
      }
      const displayExt = ext || '无扩展名'
      throw new Error(`仅支持导入 PDF（.pdf）与 Markdown（.md）文件，不支持当前文件格式（${displayExt}）`)
    },

    async importResumeFile(filePath: string, options?: ImportDocumentOptions): Promise<Resume> {
      if (!documentParser) {
        throw new Error('未初始化文档解析适配器，无法导入文件')
      }
      const parsedOptions = options ? ImportDocumentOptionsSchema.parse(options) : undefined
      const parsed = await parseDocumentWithPipeline(filePath, parsedOptions, {
        documentParser,
        llmClient,
        resolveTextCleanupLlmConfig: () => resolveRoleLlmConfig('offline'),
        resolveVisionLlmConfig: () => resolveRoleLlmConfig('vision')
      })
      const resume = insertResumeRecord({
        title: parsed.title,
        sourceType: parsed.sourceType,
        content: parsed.content
      })
      return parsed.importNotice ? { ...resume, importNotice: parsed.importNotice } : resume
    },

    updateResume(id: string, input: UpdateResumeInput): Resume {
      const existing = requireResumeById(id)
      const parsed = UpdateResumeInputSchema.parse(input)
      const nowIso = clock.now().toISOString()
      const title =
        parsed.title !== undefined ? parsed.title.trim() || '未命名简历' : existing.title
      const content = parsed.content !== undefined ? parsed.content.trim() : existing.content
      const hotwords =
        parsed.hotwords !== undefined ? normalizeHotwords(parsed.hotwords) : existing.hotwords

      db.prepare(
        'UPDATE resumes SET title = ?, content = ?, hotwords_json = ?, updated_at = ? WHERE id = ?'
      ).run(title, content, JSON.stringify(hotwords), nowIso, id)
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
          `SELECT kb.id, kb.name, kb.description, kb.hotwords_json, kb.created_at, kb.updated_at,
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
      const hotwords = normalizeHotwords(parsed.hotwords)

      db.prepare(
        `INSERT INTO knowledge_bases (id, name, description, hotwords_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(id, parsed.name, description, JSON.stringify(hotwords), nowIso, nowIso)

      return requireKnowledgeBaseById(id)
    },

    updateKnowledgeBase(id: string, input: UpdateKnowledgeBaseInput): KnowledgeBase {
      const existing = requireKnowledgeBaseById(id)
      const parsed = UpdateKnowledgeBaseInputSchema.parse(input)
      const nowIso = clock.now().toISOString()
      const name = parsed.name !== undefined ? parsed.name : existing.name
      const description =
        parsed.description !== undefined ? parsed.description.trim() : existing.description
      const hotwords =
        parsed.hotwords !== undefined ? normalizeHotwords(parsed.hotwords) : existing.hotwords

      db.prepare(
        'UPDATE knowledge_bases SET name = ?, description = ?, hotwords_json = ?, updated_at = ? WHERE id = ?'
      ).run(name, description, JSON.stringify(hotwords), nowIso, id)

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

      const kbDocIds = db
        .prepare('SELECT id FROM knowledge_documents WHERE kb_id = ?')
        .all(id) as Array<{ id: string }>
      for (const row of kbDocIds) {
        enrichmentGenerations.set(row.id, (enrichmentGenerations.get(row.id) ?? 0) + 1)
        enrichingDocIds.delete(row.id)
      }
      deleteKnowledgeBaseChunks(db, id)
      db.prepare('DELETE FROM knowledge_bases WHERE id = ?').run(id)
    },

    listKnowledgeDocuments(kbId: string): KnowledgeDocument[] {
      requireKnowledgeBaseById(kbId)
      const rows = db
        .prepare(
          `SELECT
             d.*,
             COALESCE(c.total_chunks, 0) AS total_chunks,
             COALESCE(c.enriched_chunks, 0) AS enriched_chunks
           FROM knowledge_documents d
           LEFT JOIN (
             SELECT
               doc_id,
               COUNT(*) AS total_chunks,
               SUM(CASE WHEN TRIM(search_tags) <> '' THEN 1 ELSE 0 END) AS enriched_chunks
             FROM knowledge_chunks
             WHERE kb_id = ?
             GROUP BY doc_id
           ) c ON c.doc_id = d.id
           WHERE d.kb_id = ?
           ORDER BY d.updated_at DESC, d.created_at DESC`
        )
        .all(kbId, kbId) as unknown as KnowledgeDocumentRow[]
      return rows.map((row) => mapKnowledgeDocumentRow(row, enrichingDocIds.has(row.id)))
    },

    createKnowledgeDocument(input: CreateKnowledgeDocumentInput): KnowledgeDocument {
      const parsed = CreateKnowledgeDocumentInputSchema.parse(input)
      return insertKnowledgeDocumentRecord({
        kbId: parsed.kbId,
        title: parsed.title ?? '',
        content: parsed.content,
        sourceType: parsed.sourceType ?? 'manual',
        isPinned: parsed.isPinned
      })
    },

    async importKnowledgeDocumentFile(
      kbId: string,
      filePath: string,
      options?: ImportDocumentOptions
    ): Promise<KnowledgeDocument> {
      requireKnowledgeBaseById(kbId)
      if (!documentParser) {
        throw new Error('未初始化文档解析适配器，无法导入文件')
      }
      const parsedOptions = options ? ImportDocumentOptionsSchema.parse(options) : undefined
      const parsed = await parseDocumentWithPipeline(filePath, parsedOptions, {
        documentParser,
        llmClient,
        resolveTextCleanupLlmConfig: () => resolveRoleLlmConfig('offline'),
        resolveVisionLlmConfig: () => resolveRoleLlmConfig('vision')
      })
      const doc = insertKnowledgeDocumentRecord({
        kbId,
        title: parsed.title,
        sourceType: parsed.sourceType,
        content: parsed.content
      })
      return parsed.importNotice ? { ...doc, importNotice: parsed.importNotice } : doc
    },

    updateKnowledgeDocument(id: string, input: UpdateKnowledgeDocumentInput): KnowledgeDocument {
      const existing = requireKnowledgeDocumentById(id)
      const parsed = UpdateKnowledgeDocumentInputSchema.parse(input)
      const nowIso = clock.now().toISOString()
      const title =
        parsed.title !== undefined ? parsed.title.trim() || '未命名知识文档' : existing.title
      const content = parsed.content !== undefined ? parsed.content.trim() : existing.content
      const charCount = content.length
      const isPinned = parsed.isPinned !== undefined ? (parsed.isPinned ? 1 : 0) : existing.isPinned ? 1 : 0

      db.prepare(
        `UPDATE knowledge_documents
         SET title = ?, content = ?, char_count = ?, is_pinned = ?, updated_at = ?
         WHERE id = ?`
      ).run(title, content, charCount, isPinned, nowIso, id)

      const insertedChunks = replaceDocumentChunks({
        db,
        generateId,
        docId: id,
        kbId: existing.kbId,
        docTitle: title,
        content
      })
      touchKnowledgeBase(existing.kbId, nowIso)
      if (parsed.content !== undefined || parsed.title !== undefined) {
        scheduleKnowledgeDocumentEnrichment(id, title, insertedChunks)
      }
      return requireKnowledgeDocumentById(id)
    },

    deleteKnowledgeDocument(id: string): void {
      const existing = requireKnowledgeDocumentById(id)
      const nowIso = clock.now().toISOString()
      enrichmentGenerations.set(id, (enrichmentGenerations.get(id) ?? 0) + 1)
      enrichingDocIds.delete(id)
      deleteDocumentChunks(db, id)
      db.prepare('DELETE FROM knowledge_documents WHERE id = ?').run(id)
      touchKnowledgeBase(existing.kbId, nowIso)
    },

    async enrichKnowledgeDocument(id: string): Promise<KnowledgeDocument> {
      const existing = requireKnowledgeDocumentById(id)
      const settings = readSettings()
      const hasCli = settings.offlineLlmEngine !== 'api' && Boolean(offlineLlmRunner)
      const config = resolveRoleLlmConfig('offline')
      const hasApi = Boolean(llmClient && isResolvedLlmReady(config))
      if (!hasCli && !hasApi) {
        throw new Error('请先在设置中配置大模型 API Key 或本地离线 CLI 引擎')
      }

      const chunkRows = db
        .prepare(
          'SELECT id, chunk_index, content FROM knowledge_chunks WHERE doc_id = ? ORDER BY chunk_index ASC'
        )
        .all(existing.id) as Array<{ id: string; chunk_index: number; content: string }>

      let chunks: InsertedKnowledgeChunk[] = chunkRows.map((row) => ({
        id: row.id,
        chunkIndex: Number(row.chunk_index),
        content: row.content
      }))
      if (chunks.length === 0) {
        chunks = replaceDocumentChunks({
          db,
          generateId,
          docId: existing.id,
          kbId: existing.kbId,
          docTitle: existing.title,
          content: existing.content
        })
      }

      scheduleKnowledgeDocumentEnrichment(existing.id, existing.title, chunks, { force: true })
      return requireKnowledgeDocumentById(existing.id)
    },

    async flushKnowledgeEnrichment(): Promise<void> {
      await Promise.all(Array.from(pendingEnrichmentTasks))
    },

    async extractHotwords(input: ExtractHotwordsInput): Promise<ExtractHotwordsResult> {
      const parsed = ExtractHotwordsInputSchema.parse(input)

      let sourceLabel = ''
      let sourceContent = ''

      if (parsed.targetType === 'resume') {
        const resume = requireResumeById(parsed.targetId)
        if (!resume.content.trim()) {
          throw new Error('当前简历内容为空，请先填写或导入简历后再提取热词')
        }
        sourceLabel = `简历：${resume.title}`
        sourceContent = `${resume.title}\n\n${resume.content}`.slice(0, MAX_HOTWORD_SOURCE_CHARS)
      } else if (parsed.targetType === 'knowledgeBase') {
        const kb = requireKnowledgeBaseById(parsed.targetId)
        const docRows = db
          .prepare(
            'SELECT title, content FROM knowledge_documents WHERE kb_id = ? ORDER BY is_pinned DESC, updated_at DESC'
          )
          .all(kb.id) as unknown as Array<{ title: string; content: string }>
        const docParts = docRows
          .map((doc) => `## ${doc.title}\n${doc.content.trim()}`)
          .filter((part) => part.trim().length > 0)
        const combined = [
          kb.name,
          kb.description.trim(),
          ...docParts
        ]
          .filter(Boolean)
          .join('\n\n')
          .trim()
        if (docParts.length === 0 && !kb.description.trim()) {
          throw new Error('当前知识库暂无文档内容，请先添加文档后再提取热词')
        }
        sourceLabel = `知识库：${kb.name}`
        sourceContent = combined.slice(0, MAX_HOTWORD_SOURCE_CHARS)
      } else {
        const session = requireSessionById(parsed.targetId)
        if (!session.position.trim() && !session.jd.trim()) {
          throw new Error('请先填写岗位上下文或目标职位后再提取热词')
        }
        sourceLabel = `面试会话：${session.title}`
        sourceContent = [
          session.title && `会话标题：${session.title}`,
          session.position && `目标职位：${session.position}`,
          session.jd && `职位描述（JD）：\n${session.jd}`
        ]
          .filter(Boolean)
          .join('\n\n')
          .slice(0, MAX_HOTWORD_SOURCE_CHARS)
      }

      const rawOutput = await runOfflineLlmTask(
        `请从以下${sourceLabel}内容中提取专业热词：\n\n${sourceContent}`,
        '你是面试语音识别热词提取助手。请从给定资料中提取容易被语音转写识别错误的高价值专业热词，包括技术名词、框架、协议、中间件、英文缩写及中文项目/业务专有名词。严格只输出一个 JSON 字符串数组（例如 ["Kubernetes", "Redis", "布隆过滤器"]），最多 80 个词，不要输出任何解释或多余文字。',
        {
          taskType: 'hotword-extract',
          targetLabel: sourceLabel
        }
      )

      const hotwords = parseExtractedHotwords(rawOutput)
      const nowIso = clock.now().toISOString()
      const hotwordsJson = JSON.stringify(hotwords)

      if (parsed.targetType === 'resume') {
        db.prepare('UPDATE resumes SET hotwords_json = ?, updated_at = ? WHERE id = ?').run(
          hotwordsJson,
          nowIso,
          parsed.targetId
        )
      } else if (parsed.targetType === 'knowledgeBase') {
        db.prepare('UPDATE knowledge_bases SET hotwords_json = ?, updated_at = ? WHERE id = ?').run(
          hotwordsJson,
          nowIso,
          parsed.targetId
        )
      } else {
        db.prepare(
          'UPDATE interview_sessions SET hotwords_json = ?, updated_at = ? WHERE id = ?'
        ).run(hotwordsJson, nowIso, parsed.targetId)
        emitDesktopEvent({ type: 'sessionChanged', sessionId: parsed.targetId })
      }

      return {
        targetType: parsed.targetType,
        targetId: parsed.targetId,
        hotwords
      }
    },

    getVoiceprintProfile(): VoiceprintProfileSummary {
      return voiceprintService.getProfileSummary()
    },

    enrollVoiceprint(
      pcmData: Uint8Array | Buffer,
      options?: VoiceprintEnrollOptions
    ): Promise<VoiceprintProfileSummary> {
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

    verifyVoiceprint(pcmData: Uint8Array | Buffer): Promise<VoiceprintMatchResult> {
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
      closed = true
      abortActiveQaExecution()
      transcriptPostProcessor.cancelAll()
      unsubscribeFloatingBounds?.()
      desktopHost.unregisterAllShortcuts?.()
      unsubscribeTriggerEngine()
      triggerEngine.reset()
      void asrSessionManager.stop()
      voiceprintMatcher?.close?.()
      db.close()
    }
  }
}
