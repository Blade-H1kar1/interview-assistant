import type { VoiceprintReference, VoiceprintScoreResult } from './voiceprint-inference'
import type { VoiceprintMatchResult } from '@shared/domain'
import type {
  AsrConnectionTestResult,
  AsrProviderType,
  AudioChannel,
  DashscopeAsrModel,
  DocumentFileInspection,
  DocumentSourceType,
  FloatingWindowBounds,
  GlobalShortcuts,
  LlmConnectionTestResult,
  OfflineLlmEngine,
  ReasoningEffort,
  ShortcutAction,
  Speaker,
  VoiceprintDownloadProgress,
  VoiceprintModelStatus,
  WindowMode
} from '@shared/domain'

export interface TimerHandle {
  cancel(): void
}

export interface Clock {
  now(): Date
  setTimeout?(callback: () => void, delayMs: number): TimerHandle
}

export interface ShortcutRegistrationResult {
  registered: Partial<Record<ShortcutAction, boolean>>
  errors: Partial<Record<ShortcutAction, string>>
}

export interface CapturedScreenImage {
  dataUrl: string
  mimeType: string
}

export interface DesktopHostPort {
  setContentProtection(enabled: boolean): void
  setAlwaysOnTop(enabled: boolean): void
  setWindowMode?(mode: WindowMode): void
  setWindowHidden?(hidden: boolean): void
  setFloatingOpacity?(opacity: number): void
  setFloatingIgnoreMouseEvents?(enabled: boolean): void
  setFloatingBounds?(bounds: FloatingWindowBounds): void
  onFloatingBoundsChanged?(listener: (bounds: FloatingWindowBounds) => void): () => void
  registerGlobalShortcuts?(
    shortcuts: GlobalShortcuts,
    onTrigger: (action: ShortcutAction) => void
  ): ShortcutRegistrationResult
  unregisterAllShortcuts?(): void
  captureScreen?(): Promise<CapturedScreenImage>
  saveMarkdownFile?(options: {
    defaultFileName: string
    content: string
  }): Promise<{ canceled: boolean; filePath?: string }>
  encryptSecret(plainText: string): Buffer
  decryptSecret(cipherBuffer: Buffer): string
  pickDocumentFiles?(options?: { title?: string; multi?: boolean }): Promise<string[]>
  pickVoiceprintModelFile?(): Promise<string | null>
}

export interface ParsedDocument {
  title: string
  sourceType: Exclude<DocumentSourceType, 'manual'>
  content: string
}

export interface RenderedPdfPage {
  pageNumber: number
  dataUrl: string
}

export interface DocumentParserPort {
  parseFile(filePath: string): Promise<ParsedDocument>
  inspectFile?(filePath: string): Promise<DocumentFileInspection>
  renderPdfPages?(filePath: string): Promise<RenderedPdfPage[]>
}

export type LlmMessageContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }

export interface LlmChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string | LlmMessageContentPart[]
}

export interface LlmResolvedConfig {
  baseUrl: string
  apiKey: string
  model: string
}

export interface LlmUsage {
  promptTokens: number
  completionTokens: number
  totalTokens: number
  cachedPromptTokens: number
}

export interface LlmStreamRequest extends LlmResolvedConfig {
  openAiFastMode?: boolean
  messages: LlmChatMessage[]
  signal?: AbortSignal
  reasoningEffort?: ReasoningEffort
  onReasoningDelta?: (chunk: string) => void
  onUsage?: (usage: LlmUsage) => void
}

export interface LlmCompleteRequest extends LlmResolvedConfig {
  messages: LlmChatMessage[]
  signal?: AbortSignal
  temperature?: number
  maxTokens?: number
  reasoningEffort?: ReasoningEffort
  onUsage?: (usage: LlmUsage) => void
}

export interface LlmClientPort {
  streamChat(request: LlmStreamRequest, onDelta: (chunk: string) => void): Promise<string>
  completeChat?(request: LlmCompleteRequest): Promise<string>
  warmupConnection?(config: LlmResolvedConfig): Promise<void>
  testConnection(config: LlmResolvedConfig): Promise<LlmConnectionTestResult>
}

export interface OfflineLlmRequest {
  engine: Exclude<OfflineLlmEngine, 'api'>
  customCommand?: string
  prompt: string
  signal?: AbortSignal
  timeoutMs?: number
}

export interface OfflineLlmPort {
  runPrompt(request: OfflineLlmRequest): Promise<string>
}

export interface AsrResolvedConfig {
  provider: AsrProviderType
  tencent: {
    appId: string
    secretId: string
    secretKey: string
    engineModelType: string
  }
  dashscope: {
    model: DashscopeAsrModel
    apiKey: string
    vocabularyId: string
  }
  hotwords: string[]
}

export interface AsrWordTiming {
  text: string
  startMs: number
  endMs: number
}

export interface AsrTranscriptCallbackEvent {
  text: string
  startMs: number
  endMs: number
  isFinal: boolean
  words?: AsrWordTiming[]
}

export interface AsrStreamSession {
  sendPcm(chunk: Buffer): void
  stop(): Promise<void>
}

export interface AsrStreamCallbacks {
  onTranscript: (event: AsrTranscriptCallbackEvent) => void
  onError: (message: string) => void
  onClose?: (reason?: string) => void
  onKeepaliveSent?: (durationMs: number) => void
}

export interface AsrProviderPort {
  openStream(
    config: AsrResolvedConfig,
    channel: AudioChannel,
    callbacks: AsrStreamCallbacks
  ): Promise<AsrStreamSession>
  testConnection(config: AsrResolvedConfig): Promise<AsrConnectionTestResult>
}

export interface VoiceprintModelStatusInfo {
  status: VoiceprintModelStatus
  modelPath: string
  sizeBytes?: number | null
  error?: string
}

export interface VoiceprintMatcherPort {
  getModelStatus(): VoiceprintModelStatusInfo
  enroll(pcm: Buffer): Promise<Float32Array | null>
  verify(pcm: Buffer, reference: VoiceprintReference): Promise<VoiceprintMatchResult>
  score(pcm: Buffer, reference: VoiceprintReference): Promise<VoiceprintScoreResult>
  close?(): void
  warmup?(): void
  reset?(): void
  importModelFile?(sourceFilePath: string): Promise<VoiceprintModelStatusInfo>
  downloadModel?(
    onProgress?: (progress: VoiceprintDownloadProgress) => void
  ): Promise<VoiceprintModelStatusInfo>
  deleteModel?(): VoiceprintModelStatusInfo
}

export type PipelineTraceStage = 'echo' | 'voiceprint' | 'phase' | 'trigger'

export interface PipelineTraceEvent {
  stage: PipelineTraceStage
  action: string
  reason: string
  text?: string
  channel?: AudioChannel
  speaker?: Speaker
  detail?: Record<string, string | number | boolean | null | undefined>
}

export interface ExternalPorts {
  desktopHost: DesktopHostPort
  llmClient?: LlmClientPort
  offlineLlmRunner?: OfflineLlmPort
  asrProvider?: AsrProviderPort
  documentParser?: DocumentParserPort
  voiceprintMatcher?: VoiceprintMatcherPort
  clock?: Clock
  idGenerator?: () => string
  onPipelineTrace?: (event: PipelineTraceEvent) => void
}
