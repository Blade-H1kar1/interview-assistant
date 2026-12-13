import { z } from 'zod'
import {
  AnswerModeSchema, CaptureModeSchema, ReasoningEffortSchema, TranscriptPolishLevelSchema,
  MAX_VOICEPRINT_THRESHOLD, MIN_VOICEPRINT_THRESHOLD, MAX_SILENCE_TIMEOUT_MS,
  type QaStreamEvent, type Speaker
} from './domain'

export const labConfig = z.object({
  scene: z.number().int().min(0).max(6),
  capture: CaptureModeSchema,
  mode: z.enum(['offline', 'asr', 'ai']),
  silence: z.number().int().min(0).max(MAX_SILENCE_TIMEOUT_MS),
  voiceprint: z.boolean(),
  threshold: z.number().min(MIN_VOICEPRINT_THRESHOLD).max(MAX_VOICEPRINT_THRESHOLD),
  speakerAI: z.boolean(),
  polish: TranscriptPolishLevelSchema,
  model: z.string().trim().max(100).regex(/^[\w.:-]*$/),
  effort: ReasoningEffortSchema,
  answer: AnswerModeSchema,
  budget: z.number().int().min(1).max(1000000)
}).strict()

export type LabConfig = z.infer<typeof labConfig>
export type LabTraceStage = 'echo' | 'voiceprint' | 'phase' | 'trigger'
export interface LabEvent {
  kind: 'reference' | 'transcript' | 'qa' | 'notice' | 'trace'
  start: number
  end: number
  text: string
  speaker?: Speaker
  finalAt?: number
  waitMs?: number
  corrected?: string
  similarity?: number
  status?: QaStreamEvent['type']
  prompt?: string
  answer?: string
  firstMs?: number
  tokens?: number
  trigger?: string
  stage?: LabTraceStage
  action?: string
  reason?: string
  detail?: Record<string, string | number | boolean | null | undefined>
}
export interface LabMissedTurn {
  index: number
  start: number
  end: number
  text: string
  bestSimilarity: number
}
export interface LabFalseAnswer {
  start: number
  end: number
  text: string
  reason: 'unmatched' | 'duplicate'
  bestSimilarity: number
  matchedTurnIndex?: number
}
export interface LabDiagnosis {
  expectedTurns: number
  matchedTurns: number
  missedTurns: LabMissedTurn[]
  falseAnswers: LabFalseAnswer[]
}
export interface LabQaCounts {
  done: number
  skipped: number
  aborted: number
  error: number
}
export interface LabReport {
  id: string
  date: string
  config: LabConfig
  source: string
  offset: number
  duration: number
  position: number
  status: 'running' | 'done' | 'stopped' | 'error'
  events: LabEvent[]
  error?: string
  metrics: {
    accuracy?: number
    rawAccuracy?: number
    falseRate?: number
    missedRate?: number
    speakerAccuracy?: number
    waitMs?: number
    firstMs?: number
    e2eFirstMs?: number
    qaCounts?: LabQaCounts
    tokens: number
    promptTokens?: number
    cachedPromptTokens?: number
    completionTokens?: number
    cacheHitRate?: number
    estimatedCostCny?: number
    estimatedHourlyCostCny?: number
    unknownUsage: number
    estimatedTokens?: number
    batchRemaining?: number
  }
  diagnosis?: LabDiagnosis
}
export interface LabState {
  running: boolean
  current?: LabReport
  history: Omit<LabReport, 'events'>[]
  scenes: string[]
  model: string
  hasAI: boolean
  hasAsr: boolean
  hasVoiceprint: boolean
  pending: number
}
export interface LabBridge {
  state(): Promise<LabState>
  run(batch: LabConfig[]): Promise<void>
  stop(): Promise<void>
  report(id: string): Promise<LabReport>
  audio(): Promise<Uint8Array>
  save(id: string): Promise<boolean>
}
