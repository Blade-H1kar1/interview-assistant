import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { LabBridge } from '@shared/replay-lab'
import type {
  AskQuestionInput,
  AudioChannel,
  CreateInterviewSessionInput,
  CreateKnowledgeBaseInput,
  CreateKnowledgeDocumentInput,
  CreateResumeInput,
  DesktopEvent,
  ExportSessionMarkdownInput,
  ExtractHotwordsInput,
  ImportDocumentOptions,
  LlmConnectionTarget,
  ManualSpeaker,
  PhoneMicEvent,
  QaStreamEvent,
  TestOfflineCliInput,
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
  WindowMode
} from '@shared/domain'
import { IPC_CHANNELS, type InterviewAssistApi } from '@shared/ipc'

const interviewAssistApi: InterviewAssistApi = {
  getSettings: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_GET),
  updateSettings: (patch: UpdateAppSettingsInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_UPDATE, patch),
  getDesktopWindowState: () => ipcRenderer.invoke(IPC_CHANNELS.DESKTOP_GET_STATE),
  setWindowMode: (mode: WindowMode, sessionId?: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.DESKTOP_SET_WINDOW_MODE, mode, sessionId),
  setActiveSession: (sessionId: string | null) =>
    ipcRenderer.invoke(IPC_CHANNELS.DESKTOP_SET_ACTIVE_SESSION, sessionId),
  setFloatingClickThrough: (enabled: boolean) =>
    ipcRenderer.invoke(IPC_CHANNELS.DESKTOP_SET_FLOATING_CLICK_THROUGH, enabled),
  triggerScreenshotQa: (sessionId?: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.DESKTOP_TRIGGER_SCREENSHOT_QA, sessionId),
  resizeFloatingHeight: (height: number) => {
    ipcRenderer.send(IPC_CHANNELS.DESKTOP_RESIZE_FLOATING_HEIGHT, height)
  },
  onDesktopEvent: (listener: (event: DesktopEvent) => void) => {
    const handler = (_ipcEvent: IpcRendererEvent, payload: DesktopEvent): void => {
      listener(payload)
    }
    ipcRenderer.on(IPC_CHANNELS.DESKTOP_EVENT, handler)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.DESKTOP_EVENT, handler)
    }
  },
  getLlmConfig: () => ipcRenderer.invoke(IPC_CHANNELS.LLM_CONFIG_GET),
  updateLlmConfig: (input: UpdateLlmConfigInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.LLM_CONFIG_UPDATE, input),
  testLlmConnection: (override?: UpdateLlmConfigInput, target?: LlmConnectionTarget) =>
    ipcRenderer.invoke(IPC_CHANNELS.LLM_TEST_CONNECTION, override, target),
  testOfflineCli: (input: TestOfflineCliInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.LLM_TEST_OFFLINE_CLI, input),
  getAsrConfig: () => ipcRenderer.invoke(IPC_CHANNELS.ASR_CONFIG_GET),
  updateAsrConfig: (input: UpdateAsrConfigInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.ASR_CONFIG_UPDATE, input),
  testAsrConnection: (override?: UpdateAsrConfigInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.ASR_TEST_CONNECTION, override),
  startAudioCapture: (sessionId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.AUDIO_START_CAPTURE, sessionId),
  stopAudioCapture: () => ipcRenderer.invoke(IPC_CHANNELS.AUDIO_STOP_CAPTURE),
  getAudioCaptureStatus: () => ipcRenderer.invoke(IPC_CHANNELS.AUDIO_GET_STATUS),
  pushAudioPcm: (channel: AudioChannel, pcmData: Uint8Array, sampleSeq?: number) => {
    ipcRenderer.send(IPC_CHANNELS.AUDIO_PUSH_PCM, channel, pcmData, sampleSeq)
  },
  onTranscriptStreamEvent: (listener: (event: TranscriptStreamEvent) => void) => {
    const handler = (_ipcEvent: IpcRendererEvent, payload: TranscriptStreamEvent): void => {
      listener(payload)
    }
    ipcRenderer.on(IPC_CHANNELS.TRANSCRIPT_STREAM_EVENT, handler)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.TRANSCRIPT_STREAM_EVENT, handler)
    }
  },
  listSessions: () => ipcRenderer.invoke(IPC_CHANNELS.SESSIONS_LIST),
  getSessionDetail: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.SESSIONS_GET, id),
  createSession: (input?: CreateInterviewSessionInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.SESSIONS_CREATE, input),
  updateSession: (id: string, input: UpdateInterviewSessionInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.SESSIONS_UPDATE, id, input),
  endSession: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.SESSIONS_END, id),
  resumeSession: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.SESSIONS_RESUME, id),
  deleteSession: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.SESSIONS_DELETE, id),
  exportSessionMarkdown: (input: ExportSessionMarkdownInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.SESSIONS_EXPORT_MARKDOWN, input),
  askQuestion: (input: AskQuestionInput) => ipcRenderer.invoke(IPC_CHANNELS.QA_ASK, input),
  quickAnswer: (sessionId: string) => ipcRenderer.invoke(IPC_CHANNELS.QA_QUICK_ANSWER, sessionId),
  deleteQaRecord: (sessionId: string, qaRecordId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.QA_DELETE_RECORD, sessionId, qaRecordId),
  deleteTranscriptSegment: (sessionId: string, segmentId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.TRANSCRIPT_DELETE_SEGMENT, sessionId, segmentId),
  updateTranscriptSegmentSpeaker: (
    sessionId: string,
    segmentId: string,
    speaker: ManualSpeaker
  ) => ipcRenderer.invoke(IPC_CHANNELS.TRANSCRIPT_UPDATE_SPEAKER, sessionId, segmentId, speaker),
  getActiveQaStream: () => ipcRenderer.invoke(IPC_CHANNELS.QA_GET_ACTIVE_STREAM),
  readQaImageDataUrl: (imagePath: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.QA_READ_IMAGE_DATA_URL, imagePath),
  onQaStreamEvent: (listener: (event: QaStreamEvent) => void) => {
    const handler = (_ipcEvent: IpcRendererEvent, payload: QaStreamEvent): void => {
      listener(payload)
    }
    ipcRenderer.on(IPC_CHANNELS.QA_STREAM_EVENT, handler)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.QA_STREAM_EVENT, handler)
    }
  },
  pickDocumentFiles: (options?: { title?: string; multi?: boolean }) =>
    ipcRenderer.invoke(IPC_CHANNELS.DIALOG_PICK_DOCUMENT_FILES, options),
  inspectDocumentFile: (filePath: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.DOCUMENTS_INSPECT_FILE, filePath),
  listResumes: () => ipcRenderer.invoke(IPC_CHANNELS.RESUMES_LIST),
  createResume: (input: CreateResumeInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.RESUMES_CREATE, input),
  importResumeFile: (filePath: string, options?: ImportDocumentOptions) =>
    ipcRenderer.invoke(IPC_CHANNELS.RESUMES_IMPORT_FILE, filePath, options),
  updateResume: (id: string, input: UpdateResumeInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.RESUMES_UPDATE, id, input),
  deleteResume: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.RESUMES_DELETE, id),
  listKnowledgeBases: () => ipcRenderer.invoke(IPC_CHANNELS.KBS_LIST),
  createKnowledgeBase: (input: CreateKnowledgeBaseInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.KBS_CREATE, input),
  updateKnowledgeBase: (id: string, input: UpdateKnowledgeBaseInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.KBS_UPDATE, id, input),
  deleteKnowledgeBase: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.KBS_DELETE, id),
  listKnowledgeDocuments: (kbId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.KB_DOCS_LIST, kbId),
  createKnowledgeDocument: (input: CreateKnowledgeDocumentInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.KB_DOCS_CREATE, input),
  importKnowledgeDocumentFile: (
    kbId: string,
    filePath: string,
    options?: ImportDocumentOptions
  ) => ipcRenderer.invoke(IPC_CHANNELS.KB_DOCS_IMPORT_FILE, kbId, filePath, options),
  updateKnowledgeDocument: (id: string, input: UpdateKnowledgeDocumentInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.KB_DOCS_UPDATE, id, input),
  deleteKnowledgeDocument: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.KB_DOCS_DELETE, id),
  enrichKnowledgeDocument: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.KB_DOCS_ENRICH, id),
  extractHotwords: (input: ExtractHotwordsInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.HOTWORDS_EXTRACT, input),
  pickVoiceprintModelFile: () => ipcRenderer.invoke(IPC_CHANNELS.DIALOG_PICK_VOICEPRINT_MODEL_FILE),
  getVoiceprintProfile: () => ipcRenderer.invoke(IPC_CHANNELS.VOICEPRINT_GET_PROFILE),
  enrollVoiceprint: (pcmData: Uint8Array, options?: VoiceprintEnrollOptions) =>
    ipcRenderer.invoke(IPC_CHANNELS.VOICEPRINT_ENROLL, pcmData, options),
  selectVoiceprint: (profileId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.VOICEPRINT_SELECT, profileId),
  deleteVoiceprint: (profileId?: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.VOICEPRINT_DELETE, profileId),
  updateVoiceprintThreshold: (threshold: number, profileId?: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.VOICEPRINT_UPDATE_THRESHOLD, threshold, profileId),
  verifyVoiceprint: (pcmData: Uint8Array) =>
    ipcRenderer.invoke(IPC_CHANNELS.VOICEPRINT_VERIFY, pcmData),
  importVoiceprintModel: (filePath: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.VOICEPRINT_IMPORT_MODEL, filePath),
  downloadVoiceprintModel: () => ipcRenderer.invoke(IPC_CHANNELS.VOICEPRINT_DOWNLOAD_MODEL),
  deleteVoiceprintModel: () => ipcRenderer.invoke(IPC_CHANNELS.VOICEPRINT_DELETE_MODEL),
  onVoiceprintDownloadProgress: (listener: (progress: VoiceprintDownloadProgress) => void) => {
    const handler = (_ipcEvent: IpcRendererEvent, payload: VoiceprintDownloadProgress): void => {
      listener(payload)
    }
    ipcRenderer.on(IPC_CHANNELS.VOICEPRINT_DOWNLOAD_PROGRESS, handler)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.VOICEPRINT_DOWNLOAD_PROGRESS, handler)
    }
  },
  getPhoneMicStatus: () => ipcRenderer.invoke(IPC_CHANNELS.PHONE_MIC_GET_STATUS),
  selectPhoneMicAddress: (address: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.PHONE_MIC_SELECT_ADDRESS, address),
  refreshPhoneMicNetworks: () => ipcRenderer.invoke(IPC_CHANNELS.PHONE_MIC_REFRESH_NETWORKS),
  resetPhoneMicToken: () => ipcRenderer.invoke(IPC_CHANNELS.PHONE_MIC_RESET_TOKEN),
  disconnectPhoneMicClient: () => ipcRenderer.invoke(IPC_CHANNELS.PHONE_MIC_DISCONNECT_CLIENT),
  setPhoneMicPcmMirror: (enabled: boolean) => {
    ipcRenderer.send(IPC_CHANNELS.PHONE_MIC_SET_PCM_MIRROR, enabled)
  },
  onPhoneMicEvent: (listener: (event: PhoneMicEvent) => void) => {
    const handler = (_ipcEvent: IpcRendererEvent, payload: PhoneMicEvent): void => {
      listener(payload)
    }
    ipcRenderer.on(IPC_CHANNELS.PHONE_MIC_EVENT, handler)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.PHONE_MIC_EVENT, handler)
    }
  },
  onPhoneMicPcm: (listener: (pcmData: Uint8Array) => void) => {
    const handler = (_ipcEvent: IpcRendererEvent, payload: Uint8Array): void => {
      listener(payload)
    }
    ipcRenderer.on(IPC_CHANNELS.PHONE_MIC_PCM, handler)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.PHONE_MIC_PCM, handler)
    }
  }
}

contextBridge.exposeInMainWorld('interviewAssist', interviewAssistApi)

declare const __REPLAY_LAB__: boolean
if (__REPLAY_LAB__) {
  const bridge: LabBridge = {
    state: () => ipcRenderer.invoke('lab:state'),
    run: batch => ipcRenderer.invoke('lab:run', batch),
    stop: () => ipcRenderer.invoke('lab:stop'),
    report: id => ipcRenderer.invoke('lab:report', id),
    audio: () => ipcRenderer.invoke('lab:audio'),
    save: id => ipcRenderer.invoke('lab:save', id)
  }
  contextBridge.exposeInMainWorld('replayLab', bridge)
}
