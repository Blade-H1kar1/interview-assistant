import type { InterviewAssistApi } from '@shared/ipc'

declare global {
  interface Window {
    interviewAssist: InterviewAssistApi
  }
}

export {}
