import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type {
  AskQuestionInput,
  CreateInterviewSessionInput,
  QaStreamEvent,
  UpdateAppSettingsInput,
  UpdateInterviewSessionInput,
  UpdateLlmConfigInput
} from '@shared/domain'
import { IPC_CHANNELS, type InterviewAssistApi } from '@shared/ipc'

const interviewAssistApi: InterviewAssistApi = {
  getSettings: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_GET),
  updateSettings: (patch: UpdateAppSettingsInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_UPDATE, patch),
  getLlmConfig: () => ipcRenderer.invoke(IPC_CHANNELS.LLM_CONFIG_GET),
  updateLlmConfig: (input: UpdateLlmConfigInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.LLM_CONFIG_UPDATE, input),
  testLlmConnection: (override?: UpdateLlmConfigInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.LLM_TEST_CONNECTION, override),
  listSessions: () => ipcRenderer.invoke(IPC_CHANNELS.SESSIONS_LIST),
  getSessionDetail: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.SESSIONS_GET, id),
  createSession: (input?: CreateInterviewSessionInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.SESSIONS_CREATE, input),
  updateSession: (id: string, input: UpdateInterviewSessionInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.SESSIONS_UPDATE, id, input),
  endSession: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.SESSIONS_END, id),
  resumeSession: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.SESSIONS_RESUME, id),
  deleteSession: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.SESSIONS_DELETE, id),
  askQuestion: (input: AskQuestionInput) => ipcRenderer.invoke(IPC_CHANNELS.QA_ASK, input),
  onQaStreamEvent: (listener: (event: QaStreamEvent) => void) => {
    const handler = (_ipcEvent: IpcRendererEvent, payload: QaStreamEvent): void => {
      listener(payload)
    }
    ipcRenderer.on(IPC_CHANNELS.QA_STREAM_EVENT, handler)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.QA_STREAM_EVENT, handler)
    }
  }
}

contextBridge.exposeInMainWorld('interviewAssist', interviewAssistApi)
