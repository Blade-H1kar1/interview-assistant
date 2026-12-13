import type { InterviewAssistApi } from '@shared/ipc'

declare global {
  const __REPLAY_LAB__: boolean
  interface Window {
    replayLab?: import('@shared/replay-lab').LabBridge
    interviewAssist: InterviewAssistApi
  }
}

export {}
