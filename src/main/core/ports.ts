import type { LlmConnectionTestResult } from '@shared/domain'

export interface Clock {
  now(): Date
}

export interface DesktopHostPort {
  setContentProtection(enabled: boolean): void
  setAlwaysOnTop(enabled: boolean): void
  encryptSecret(plainText: string): Buffer
  decryptSecret(cipherBuffer: Buffer): string
}

export interface LlmChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface LlmResolvedConfig {
  baseUrl: string
  apiKey: string
  model: string
}

export interface LlmStreamRequest extends LlmResolvedConfig {
  messages: LlmChatMessage[]
  signal?: AbortSignal
}

export interface LlmClientPort {
  streamChat(request: LlmStreamRequest, onDelta: (chunk: string) => void): Promise<string>
  testConnection(config: LlmResolvedConfig): Promise<LlmConnectionTestResult>
}

export interface ExternalPorts {
  desktopHost: DesktopHostPort
  llmClient?: LlmClientPort
  clock?: Clock
  idGenerator?: () => string
}
