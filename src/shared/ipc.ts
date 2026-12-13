import type {
  AppSettings,
  AskQuestionInput,
  AsrConfigSummary,
  AsrConnectionTestResult,
  AudioCaptureStatus,
  AudioChannel,
  CreateInterviewSessionInput,
  CreateKnowledgeBaseInput,
  CreateKnowledgeDocumentInput,
  CreateResumeInput,
  DesktopEvent,
  DesktopWindowState,
  DocumentFileInspection,
  ExportSessionMarkdownInput,
  ExportSessionMarkdownResult,
  ExtractHotwordsInput,
  ExtractHotwordsResult,
  ImportDocumentOptions,
  InterviewSession,
  InterviewSessionDetail,
  KnowledgeBase,
  KnowledgeDocument,
  LlmConfigSummary,
  LlmConnectionTarget,
  LlmConnectionTestResult,
  ManualSpeaker,
  OfflineCliTestResult,
  PhoneMicEvent,
  PhoneMicStatus,
  QaRecord,
  QaStreamEvent,
  Resume,
  StreamingQaSnapshot,
  TestOfflineCliInput,
  TranscriptSegment,
  TranscriptStreamEvent,
  UpdateAppSettingsInput,
  UpdateAsrConfigInput,
  UpdateInterviewSessionInput,
  UpdateKnowledgeBaseInput,
  UpdateKnowledgeDocumentInput,
  UpdateLlmConfigInput,
  UpdateResumeInput,
  VoiceprintDownloadProgress,
  VoiceprintEnrollOptions,
  VoiceprintMatchResult,
  VoiceprintProfileSummary,
  WindowMode
} from './domain'

export const IPC_CHANNELS = {
  SETTINGS_GET: 'settings:get',
  SETTINGS_UPDATE: 'settings:update',
  DESKTOP_GET_STATE: 'desktop:getState',
  DESKTOP_SET_WINDOW_MODE: 'desktop:setWindowMode',
  DESKTOP_SET_ACTIVE_SESSION: 'desktop:setActiveSession',
  DESKTOP_SET_FLOATING_CLICK_THROUGH: 'desktop:setFloatingClickThrough',
  DESKTOP_TRIGGER_SCREENSHOT_QA: 'desktop:triggerScreenshotQa',
  DESKTOP_RESIZE_FLOATING_HEIGHT: 'desktop:resizeFloatingHeight',
  DESKTOP_EVENT: 'desktop:event',
  LLM_CONFIG_GET: 'llm:getConfig',
  LLM_CONFIG_UPDATE: 'llm:updateConfig',
  LLM_TEST_CONNECTION: 'llm:testConnection',
  LLM_TEST_OFFLINE_CLI: 'llm:testOfflineCli',
  ASR_CONFIG_GET: 'asr:getConfig',
  ASR_CONFIG_UPDATE: 'asr:updateConfig',
  ASR_TEST_CONNECTION: 'asr:testConnection',
  AUDIO_START_CAPTURE: 'audio:startCapture',
  AUDIO_STOP_CAPTURE: 'audio:stopCapture',
  AUDIO_GET_STATUS: 'audio:getStatus',
  AUDIO_PUSH_PCM: 'audio:pushPcm',
  TRANSCRIPT_STREAM_EVENT: 'transcript:streamEvent',
  SESSIONS_LIST: 'sessions:list',
  SESSIONS_GET: 'sessions:get',
  SESSIONS_CREATE: 'sessions:create',
  SESSIONS_UPDATE: 'sessions:update',
  SESSIONS_END: 'sessions:end',
  SESSIONS_RESUME: 'sessions:resume',
  SESSIONS_DELETE: 'sessions:delete',
  SESSIONS_EXPORT_MARKDOWN: 'sessions:exportMarkdown',
  QA_ASK: 'qa:ask',
  QA_QUICK_ANSWER: 'qa:quickAnswer',
  QA_DELETE_RECORD: 'qa:deleteRecord',
  TRANSCRIPT_DELETE_SEGMENT: 'transcript:deleteSegment',
  TRANSCRIPT_UPDATE_SPEAKER: 'transcript:updateSpeaker',
  QA_GET_ACTIVE_STREAM: 'qa:getActiveStream',
  QA_READ_IMAGE_DATA_URL: 'qa:readImageDataUrl',
  QA_STREAM_EVENT: 'qa:streamEvent',
  DIALOG_PICK_DOCUMENT_FILES: 'dialog:pickDocumentFiles',
  DOCUMENTS_INSPECT_FILE: 'documents:inspectFile',
  RESUMES_LIST: 'resumes:list',
  RESUMES_CREATE: 'resumes:create',
  RESUMES_IMPORT_FILE: 'resumes:importFile',
  RESUMES_UPDATE: 'resumes:update',
  RESUMES_DELETE: 'resumes:delete',
  KBS_LIST: 'kbs:list',
  KBS_CREATE: 'kbs:create',
  KBS_UPDATE: 'kbs:update',
  KBS_DELETE: 'kbs:delete',
  KB_DOCS_LIST: 'kbDocs:list',
  KB_DOCS_CREATE: 'kbDocs:create',
  KB_DOCS_IMPORT_FILE: 'kbDocs:importFile',
  KB_DOCS_UPDATE: 'kbDocs:update',
  KB_DOCS_DELETE: 'kbDocs:delete',
  KB_DOCS_ENRICH: 'kbDocs:enrich',
  HOTWORDS_EXTRACT: 'hotwords:extract',
  DIALOG_PICK_VOICEPRINT_MODEL_FILE: 'dialog:pickVoiceprintModelFile',
  VOICEPRINT_GET_PROFILE: 'voiceprint:getProfile',
  VOICEPRINT_ENROLL: 'voiceprint:enroll',
  VOICEPRINT_SELECT: 'voiceprint:select',
  VOICEPRINT_DELETE: 'voiceprint:delete',
  VOICEPRINT_UPDATE_THRESHOLD: 'voiceprint:updateThreshold',
  VOICEPRINT_VERIFY: 'voiceprint:verify',
  VOICEPRINT_IMPORT_MODEL: 'voiceprint:importModel',
  VOICEPRINT_DOWNLOAD_MODEL: 'voiceprint:downloadModel',
  VOICEPRINT_DELETE_MODEL: 'voiceprint:deleteModel',
  VOICEPRINT_DOWNLOAD_PROGRESS: 'voiceprint:downloadProgress',
  PHONE_MIC_GET_STATUS: 'phoneMic:getStatus',
  PHONE_MIC_SELECT_ADDRESS: 'phoneMic:selectAddress',
  PHONE_MIC_REFRESH_NETWORKS: 'phoneMic:refreshNetworks',
  PHONE_MIC_RESET_TOKEN: 'phoneMic:resetToken',
  PHONE_MIC_DISCONNECT_CLIENT: 'phoneMic:disconnectClient',
  PHONE_MIC_SET_PCM_MIRROR: 'phoneMic:setPcmMirror',
  PHONE_MIC_EVENT: 'phoneMic:event',
  PHONE_MIC_PCM: 'phoneMic:pcm'
} as const

export interface InterviewAssistApi {
  getSettings(): Promise<AppSettings>
  updateSettings(patch: UpdateAppSettingsInput): Promise<AppSettings>
  getDesktopWindowState(): Promise<DesktopWindowState>
  setWindowMode(mode: WindowMode, sessionId?: string): Promise<DesktopWindowState>
  setActiveSession(sessionId: string | null): Promise<DesktopWindowState>
  setFloatingClickThrough(enabled: boolean): Promise<DesktopWindowState>
  triggerScreenshotQa(sessionId?: string): Promise<QaRecord | null>
  resizeFloatingHeight(height: number): void
  onDesktopEvent(listener: (event: DesktopEvent) => void): () => void
  getLlmConfig(): Promise<LlmConfigSummary>
  updateLlmConfig(input: UpdateLlmConfigInput): Promise<LlmConfigSummary>
  testLlmConnection(
    override?: UpdateLlmConfigInput,
    target?: LlmConnectionTarget
  ): Promise<LlmConnectionTestResult>
  testOfflineCli(input: TestOfflineCliInput): Promise<OfflineCliTestResult>
  getAsrConfig(): Promise<AsrConfigSummary>
  updateAsrConfig(input: UpdateAsrConfigInput): Promise<AsrConfigSummary>
  testAsrConnection(override?: UpdateAsrConfigInput): Promise<AsrConnectionTestResult>
  startAudioCapture(sessionId: string): Promise<AudioCaptureStatus>
  stopAudioCapture(): Promise<AudioCaptureStatus>
  getAudioCaptureStatus(): Promise<AudioCaptureStatus>
  pushAudioPcm(channel: AudioChannel, pcmData: Uint8Array, sampleSeq?: number): void
  onTranscriptStreamEvent(listener: (event: TranscriptStreamEvent) => void): () => void
  listSessions(): Promise<InterviewSession[]>
  getSessionDetail(id: string): Promise<InterviewSessionDetail | null>
  createSession(input?: CreateInterviewSessionInput): Promise<InterviewSession>
  updateSession(id: string, input: UpdateInterviewSessionInput): Promise<InterviewSession>
  endSession(id: string): Promise<InterviewSession>
  resumeSession(id: string): Promise<InterviewSession>
  deleteSession(id: string): Promise<void>
  exportSessionMarkdown(input: ExportSessionMarkdownInput): Promise<ExportSessionMarkdownResult>
  askQuestion(input: AskQuestionInput): Promise<QaRecord>
  quickAnswer(sessionId: string): Promise<QaRecord | null>
  deleteQaRecord(sessionId: string, qaRecordId: string): Promise<InterviewSessionDetail>
  deleteTranscriptSegment(sessionId: string, segmentId: string): Promise<InterviewSessionDetail>
  updateTranscriptSegmentSpeaker(
    sessionId: string,
    segmentId: string,
    speaker: ManualSpeaker
  ): Promise<TranscriptSegment>
  getActiveQaStream(): Promise<StreamingQaSnapshot | null>
  readQaImageDataUrl(imagePath: string): Promise<string | null>
  onQaStreamEvent(listener: (event: QaStreamEvent) => void): () => void
  pickDocumentFiles(options?: { title?: string; multi?: boolean }): Promise<string[]>
  inspectDocumentFile(filePath: string): Promise<DocumentFileInspection>
  listResumes(): Promise<Resume[]>
  createResume(input: CreateResumeInput): Promise<Resume>
  importResumeFile(filePath: string, options?: ImportDocumentOptions): Promise<Resume>
  updateResume(id: string, input: UpdateResumeInput): Promise<Resume>
  deleteResume(id: string): Promise<void>
  listKnowledgeBases(): Promise<KnowledgeBase[]>
  createKnowledgeBase(input: CreateKnowledgeBaseInput): Promise<KnowledgeBase>
  updateKnowledgeBase(id: string, input: UpdateKnowledgeBaseInput): Promise<KnowledgeBase>
  deleteKnowledgeBase(id: string): Promise<void>
  listKnowledgeDocuments(kbId: string): Promise<KnowledgeDocument[]>
  createKnowledgeDocument(input: CreateKnowledgeDocumentInput): Promise<KnowledgeDocument>
  importKnowledgeDocumentFile(
    kbId: string,
    filePath: string,
    options?: ImportDocumentOptions
  ): Promise<KnowledgeDocument>
  updateKnowledgeDocument(id: string, input: UpdateKnowledgeDocumentInput): Promise<KnowledgeDocument>
  deleteKnowledgeDocument(id: string): Promise<void>
  enrichKnowledgeDocument(id: string): Promise<KnowledgeDocument>
  extractHotwords(input: ExtractHotwordsInput): Promise<ExtractHotwordsResult>
  pickVoiceprintModelFile(): Promise<string | null>
  getVoiceprintProfile(): Promise<VoiceprintProfileSummary>
  enrollVoiceprint(
    pcmData: Uint8Array,
    options?: VoiceprintEnrollOptions
  ): Promise<VoiceprintProfileSummary>
  selectVoiceprint(profileId: string): Promise<VoiceprintProfileSummary>
  deleteVoiceprint(profileId?: string): Promise<VoiceprintProfileSummary>
  updateVoiceprintThreshold(threshold: number, profileId?: string): Promise<VoiceprintProfileSummary>
  verifyVoiceprint(pcmData: Uint8Array): Promise<VoiceprintMatchResult>
  importVoiceprintModel(filePath: string): Promise<VoiceprintProfileSummary>
  downloadVoiceprintModel(): Promise<VoiceprintProfileSummary>
  deleteVoiceprintModel(): Promise<VoiceprintProfileSummary>
  onVoiceprintDownloadProgress(listener: (progress: VoiceprintDownloadProgress) => void): () => void
  getPhoneMicStatus(): Promise<PhoneMicStatus>
  selectPhoneMicAddress(address: string): Promise<PhoneMicStatus>
  refreshPhoneMicNetworks(): Promise<PhoneMicStatus>
  resetPhoneMicToken(): Promise<PhoneMicStatus>
  disconnectPhoneMicClient(): Promise<PhoneMicStatus>
  setPhoneMicPcmMirror(enabled: boolean): void
  onPhoneMicEvent(listener: (event: PhoneMicEvent) => void): () => void
  onPhoneMicPcm(listener: (pcmData: Uint8Array) => void): () => void
}
