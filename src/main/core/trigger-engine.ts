import type {
  AudioChannel,
  CaptureMode,
  QaTriggerType,
  Speaker,
  TranscriptSegment,
  TranscriptStreamEvent,
  TurnPhase
} from '@shared/domain'
import { SKIP_GATE_TOKEN } from './prompt-builder'
import type { Clock, PipelineTraceEvent, TimerHandle } from './ports'

export type { TurnPhase }

export interface TriggerPolicyConfig {
  keywordTriggerEnabled: boolean
  silenceTriggerEnabled: boolean
  triggerPhrases: string[]
  silenceTimeoutMs: number
  minTriggerCharCount: number
}

export interface TriggerQaRequest {
  sessionId: string
  questionText: string
  triggerType: 'keyword' | 'silence'
  enableSkipGate: boolean
  segmentIds?: string[]
  contextSegments?: string[]
  voiceprintHint?: string
}

export interface TriggerEngineDeps {
  getPolicy: () => TriggerPolicyConfig
  getCaptureMode: () => CaptureMode
  getSessionSegments: (sessionId: string) => TranscriptSegment[]
  onTrigger: (request: TriggerQaRequest) => Promise<boolean>
  getInFlightQa: () => InFlightQaInfo | null
  onCandidateSegmentCorrectedToMe?: (sessionId: string, segmentId: string) => void
  onTurnPhaseChanged?: (sessionId: string | null, phase: TurnPhase) => void
  scoreRecentMicSpeech?: () => {
    decision: 'me' | 'interviewer' | 'uncertain'
    similarity: number | null
    threshold: number | null
    activeSpeechMs: number
  } | null
  onTrace?: (event: PipelineTraceEvent) => void
  clock: Clock
}

export interface InFlightQaInfo {
  hasVisibleBody: boolean
  sessionId: string
  triggerType: QaTriggerType
  startedAtMs: number
  questionText: string
  segmentIds: string[]
}

interface InterimSnapshot {
  channel: AudioChannel
  speaker: Speaker
  text: string
  normalizedText: string
  startMs: number
  endMs: number
  lastChangedAtMs: number
}

interface ConsumedInterimRef {
  channel: AudioChannel
  startMs: number
  normalizedText: string
}

const MIN_POST_FINAL_SILENCE_BUFFER_MS = 0
const CONTINUATION_MERGE_WINDOW_MS = 10_000
const CONTEXT_PREFIX_WINDOW_MS = 15_000
const USER_SPEAKING_IDLE_UNLOCK_MS = 2_500
const MIC_QUESTION_GRACE_MS = 400
const QUEUED_QUESTION_MAX_AGE_MS = 3_000
const PHASE_HOLD_MS = 300
const MIC_BARGE_IN_ACTIVE_FRAMES = 3
const SYSTEM_UNLOCK_ACTIVE_FRAMES = 7
const MIN_INTERIM_UNLOCK_EFFECTIVE_CHARS = 3

const SMALL_TALK_PHRASES = new Set([
  '嗯',
  '嗯嗯',
  '哦',
  '哦哦',
  '啊',
  '好',
  '好的',
  '好的好的',
  '行',
  '行行',
  '可以',
  '没问题',
  '明白',
  '明白了',
  '了解',
  '了解了',
  '知道',
  '知道了',
  '收到',
  '继续',
  '请继续',
  '请讲',
  '请说',
  '你说',
  '开始吧',
  '你好',
  '您好',
  '哈喽',
  '谢谢',
  '感谢',
  '辛苦了',
  '听得见吗',
  '能听到吗',
  '听得到吗',
  '声音可以吗',
  'ok',
  'okay',
  'yes',
  'yeah',
  'yep',
  'sure',
  'right',
  'gotit',
  'thanks',
  'thankyou',
  'hello',
  'hi',
  'goahead',
  'continue',
  'uhhuh',
  'mmhmm'
])

const SMALL_TALK_TOKENS = [
  '好的',
  '明白',
  '了解',
  '没问题',
  '请继续说',
  '请继续',
  '继续说',
  '继续',
  '请讲',
  '请说',
  '说吧',
  '讲吧',
  '谢谢',
  '你好',
  '您好',
  '可以',
  '收到',
  '嗯',
  '哦',
  '啊',
  '吧',
  '好',
  '行',
  'ok',
  'okay',
  'yes',
  'yeah',
  'sure',
  'thanks',
  'hello',
  'hi',
  'continue',
  'go ahead'
]

const CHINESE_QUESTION_CUES = [
  '吗',
  '呢',
  '什么',
  '怎么',
  '如何',
  '为什么',
  '为何',
  '哪些',
  '哪个',
  '哪种',
  '多少',
  '区别',
  '差异',
  '对比',
  '原理',
  '机制',
  '讲一下',
  '讲讲',
  '说说',
  '介绍一下',
  '介绍下',
  '谈谈',
  '解释一下',
  '解释下',
  '举例',
  '举个例',
  '举一个例',
  '换一种',
  '换个方案',
  '聊聊',
  '能不能',
  '可以不',
  '有没有',
  '是否',
  '手写',
  '写一个',
  '实现一个',
  '设计一个',
  '怎么看',
  '怎么解决',
  '怎么优化',
  '怎么设计',
  '怎么实现',
  '如何解决',
  '如何优化',
  '如何设计',
  '如何实现',
  '遇到过',
  '请问',
  '问一下',
  '问个'
]

const ENGLISH_QUESTION_REGEX =
  /\b(what|how|why|when|where|which|who|can you|could you|would you|do you|did you|have you|explain|describe|compare|difference|tell me|walk me through|design|implement)\b/i

function normalizeForFilter(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .trim()
}

export function countEffectiveChars(text: string): number {
  return normalizeForFilter(text).length
}

export function isPureSmallTalk(text: string): boolean {
  const normalized = normalizeForFilter(text)
  if (!normalized) return true
  if (SMALL_TALK_PHRASES.has(normalized)) return true

  let remainder = text.toLowerCase().replace(/[\p{P}\p{S}]+/gu, ' ')
  for (const token of SMALL_TALK_TOKENS) {
    remainder = remainder.split(token).join(' ')
  }
  return remainder.replace(/\s+/g, '').length === 0
}

export function hasQuestionFeature(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return false
  if (/[?？]/.test(trimmed)) return true
  if (CHINESE_QUESTION_CUES.some((cue) => trimmed.includes(cue))) return true
  return ENGLISH_QUESTION_REGEX.test(trimmed)
}

type SilenceCandidate = 'ignore' | 'context' | 'preamble' | 'complete'

function classifySilenceCandidate(text: string, minChars: number): SilenceCandidate {
  if (isPureSmallTalk(text)) return 'ignore'
  const normalized = normalizeForFilter(text)
  if (hasQuestionFeature(text) && normalized.length >= 2) return 'complete'
  if (/^(?:我(?:在|们这边|之前|以前|主要|负责|用过|没|做过)|没用过|没做过|没接触过)|^(?:用过|做过|接触过|没有|是的)$/u.test(normalized)) {
    return 'context'
  }
  if (/^(?:假设|假如|比如|现在有)|[，,：:]\s*$|(?:的话|假设|比如说)$/u.test(text)) return 'preamble'
  if (/^[a-z][a-z0-9]+$|(?:锁|并发|缓存|超卖|事务|索引|队列|协议|排序|算法|架构|优化)$/u.test(normalized)) {
    return 'complete'
  }
  return normalized.length >= minChars ? 'complete' : 'preamble'
}

function isAdditionalCondition(text: string): boolean {
  return /^(?:特别是|尤其是|还要|并且|再加上|补充|要求|条件是|限制是|假设|其中|同时)/u.test(text.trim())
}

function findMatchedTriggerPhrase(
  text: string,
  phrases: string[]
): { phrase: string; index: number } | null {
  const lowerText = text.toLowerCase()
  let best: { phrase: string; index: number } | null = null

  for (const rawPhrase of phrases) {
    const phrase = rawPhrase.trim()
    if (!phrase) continue
    const idx = lowerText.indexOf(phrase.toLowerCase())
    if (idx === -1) continue
    if (!best || idx < best.index || (idx === best.index && phrase.length > best.phrase.length)) {
      best = { phrase, index: idx }
    }
  }

  return best
}

function stripTriggerPrefix(text: string, matchIndex: number): string {
  return text
    .slice(0, matchIndex)
    .replace(/[\s，,。\.、！!；;：:~～-]+$/u, '')
    .trim()
}

function scheduleWithClock(clock: Clock, callback: () => void, delayMs: number): TimerHandle {
  if (clock.setTimeout) {
    return clock.setTimeout(callback, delayMs)
  }
  const timer = setTimeout(callback, delayMs)
  return {
    cancel: () => clearTimeout(timer)
  }
}

export class TriggerEngine {
  private readonly deps: TriggerEngineDeps

  private activeSessionId: string | null = null
  private consumedSegmentIds = new Set<string>()
  private pending = new Map<string, TranscriptSegment>()
  private queued: TranscriptSegment[][] = []
  private manualFallback: TranscriptSegment[] = []
  private queueTimer: TimerHandle | null = null
  private recentContext: TranscriptSegment[] = []
  private latestInterims: Partial<Record<AudioChannel, InterimSnapshot>> = {}
  private silenceTimer: TimerHandle | null = null
  private consumedMicInterimStartMs: number | null = null
  private consumedSystemInterimStartMs: number | null = null
  private lastManualConsumedInterim: ConsumedInterimRef | null = null
  private turnPhase: TurnPhase = 'listening'
  private phaseTimer: TimerHandle | null = null
  private phaseHoldUntilMs = 0
  private userSpeakingLastAtMs: number | null = null
  private userSpeakingTriggerSegmentId: string | null = null
  private micActiveStreak = 0
  private systemUnlockStreak = 0

  constructor(deps: TriggerEngineDeps) {
    this.deps = deps
  }

  getTurnPhase(): TurnPhase {
    return this.turnPhase
  }

  private setTurnPhase(next: TurnPhase, reset = false): void {
    this.phaseTimer?.cancel()
    this.phaseTimer = null
    if (reset) this.phaseHoldUntilMs = 0
    if (this.turnPhase === next) return
    const prev = this.turnPhase
    const now = this.deps.clock.now().getTime()
    if (next !== 'answering' && prev !== 'answering' && now < this.phaseHoldUntilMs) {
      this.phaseTimer = scheduleWithClock(
        this.deps.clock, () => this.setTurnPhase(next), this.phaseHoldUntilMs - now
      )
      return
    }
    this.phaseHoldUntilMs = !reset && this.deps.getCaptureMode() === 'dual' ? now + PHASE_HOLD_MS : 0
    this.turnPhase = next
    if (next !== 'user_speaking') {
      this.userSpeakingTriggerSegmentId = null
    }
    this.deps.onTrace?.({
      stage: 'phase',
      action: 'transition',
      reason: `${prev}_to_${next}`,
      detail: { from: prev, to: next }
    })
    this.deps.onTurnPhaseChanged?.(this.activeSessionId, next)
  }

  notifyChannelSpeechActivity(channel: AudioChannel, isActive: boolean, nowMs?: number): void {
    const ts = nowMs ?? this.deps.clock.now().getTime()
    if (!this.activeSessionId) return
    const captureMode = this.deps.getCaptureMode()
    if (captureMode !== 'dual') return

    const policy = this.deps.getPolicy()

    if (channel === 'mic') {
      if (!isActive) {
        this.micActiveStreak = 0
        return
      }
      this.micActiveStreak += 1
      if (this.micActiveStreak >= MIC_BARGE_IN_ACTIVE_FRAMES) {
        this.systemUnlockStreak = 0
        this.handleUserStartedSpeaking(this.activeSessionId, policy, ts, null)
      }
      return
    }

    if (channel === 'system') {
      if (!isActive) {
        this.systemUnlockStreak = 0
        return
      }
      if (this.turnPhase === 'user_speaking' || this.phaseTimer) {
        this.systemUnlockStreak += 1
        if (this.systemUnlockStreak >= SYSTEM_UNLOCK_ACTIVE_FRAMES) {
          this.systemUnlockStreak = 0
          this.setTurnPhase('listening')
        }
      }
    }
  }

  handleTranscriptEvent(event: TranscriptStreamEvent): void {
    if (event.type === 'status') {
      const nextSessionId = event.status.active ? event.status.sessionId : null
      if (!event.status.active || nextSessionId !== this.activeSessionId) {
        this.clearTransientState()
        this.activeSessionId = nextSessionId
      }
      return
    }

    if (event.type === 'interimCleared') {
      const hadInterim = Boolean(this.latestInterims[event.channel])
      delete this.latestInterims[event.channel]
      const policy = this.deps.getPolicy()
      if (hadInterim && this.pending.size && policy.silenceTriggerEnabled &&
          this.isSilenceEligibleChannel(this.deps.getCaptureMode(), event.channel)) {
        this.armSilenceTimer(event.sessionId, policy.silenceTimeoutMs)
      }
      return
    }

    if (event.type === 'segmentRemoved') {
      this.removeSegment(event.segmentId)
      return
    }

    if (event.type === 'segmentUpdated') {
      if (
        this.activeSessionId === event.sessionId &&
        this.deps.getCaptureMode() === 'mic' &&
        event.speaker === 'me'
      ) {
        const current = this.pending.has(event.segmentId)
        this.removeSegment(event.segmentId)
        if (current && this.pending.size === 0) {
          this.userSpeakingLastAtMs = this.deps.clock.now().getTime()
          this.userSpeakingTriggerSegmentId = event.segmentId
          this.setTurnPhase('user_speaking')
          this.cancelSilenceTimer()
        }
        this.deps.onCandidateSegmentCorrectedToMe?.(event.sessionId, event.segmentId)
      }
      return
    }

    if (
      event.type === 'error' ||
      event.type === 'reconnecting' ||
      event.type === 'reconnected'
    ) {
      return
    }

    this.activeSessionId = event.sessionId

    if (event.type === 'interim') {
      this.handleInterim(event)
      return
    }

    if (event.type === 'final') {
      this.handleFinal(event)
    }
  }

  cancelAutomaticTriggers(sessionId = this.activeSessionId): void {
    if (sessionId !== this.activeSessionId) return
    this.cancelSilenceTimer()
    this.queueTimer?.cancel()
    this.queueTimer = null
    this.manualFallback = this.currentQuestion()
    this.pending.clear()
    this.queued = []
  }

  recordManualTrigger(
    sessionId: string,
    segmentIds: string[] = [],
    consumedInterim?: { channel: AudioChannel; startMs: number; normalizedText: string }
  ): () => void {
    const selected = this.currentQuestion().filter((s) => segmentIds.includes(s.id))
    const fresh = segmentIds.filter((id) => !this.consumedSegmentIds.has(id))
    for (const id of fresh) this.consumedSegmentIds.add(id)
    if (this.activeSessionId === sessionId) {
      if (!segmentIds.length && !consumedInterim) this.cancelAutomaticTriggers()
      this.lastManualConsumedInterim = consumedInterim ?? null
      this.setTurnPhase('answering')
      for (const id of segmentIds) this.pending.delete(id)
      this.manualFallback = this.manualFallback.filter((s) => !segmentIds.includes(s.id))
      this.queued = this.queued.filter((turn) => !turn.some((s) => segmentIds.includes(s.id)))
      if (!this.pending.size) this.cancelSilenceTimer()
    }
    return () => {
      for (const id of fresh) this.consumedSegmentIds.delete(id)
      if (this.activeSessionId !== sessionId || this.currentQuestion().length) return
      this.lastManualConsumedInterim = null
      this.manualFallback = selected
    }
  }

  forgetHistory(sessionId: string, segmentIds: string[]): void {
    for (const id of segmentIds) this.consumedSegmentIds.delete(id)
    if (this.activeSessionId !== sessionId) return
    this.clearTransientState()
    this.activeSessionId = null
  }

  removeSegment(segmentId: string): void {
    this.pending.delete(segmentId)
    this.manualFallback = this.manualFallback.filter((s) => s.id !== segmentId)
    this.queued = this.queued
      .map((turn) => turn.filter((s) => s.id !== segmentId))
      .filter((turn) => turn.length > 0)
    this.recentContext = this.recentContext.filter((s) => s.id !== segmentId)
    if (this.userSpeakingTriggerSegmentId === segmentId) {
      this.userSpeakingTriggerSegmentId = null
      this.setTurnPhase('listening')
    }
  }

  extractManualQuickAnswerQuestion(
    sessionId: string,
    captureMode: CaptureMode
  ): {
    questionText: string
    segmentIds: string[]
    consumedInterim?: { channel: AudioChannel; startMs: number; normalizedText: string }
  } | null {
    const current = this.activeSessionId === sessionId
    const unconsumed = current
      ? this.currentQuestion()
      : this.deps.getSessionSegments(sessionId).filter(
          (s) => s.speaker !== 'me' && !this.consumedSegmentIds.has(s.id)
        )
    if (unconsumed.length > 0) {
      return {
        questionText: unconsumed.map((s) => s.text.trim()).filter(Boolean).join(' '),
        segmentIds: unconsumed.map((s) => s.id)
      }
    }

    if (!current) return null
    const interimChannel: AudioChannel = captureMode === 'dual' ? 'system' : 'mic'
    const interim = this.latestInterims[interimChannel]
    if (interim && interim.text.trim()) {
      const normalizedText = normalizeForFilter(interim.text)
      if (
        this.lastManualConsumedInterim &&
        this.lastManualConsumedInterim.channel === interimChannel &&
        this.lastManualConsumedInterim.normalizedText === normalizedText
      ) {
        return null
      }
      return {
        questionText: interim.text.trim(),
        segmentIds: [],
        consumedInterim: { channel: interimChannel, startMs: interim.startMs, normalizedText }
      }
    }

    return null
  }

  reset(): void {
    this.clearTransientState()
    this.activeSessionId = null
    this.consumedSegmentIds.clear()
  }

  private clearTransientState(): void {
    this.cancelSilenceTimer()
    this.queueTimer?.cancel()
    this.queueTimer = null
    this.pending.clear()
    this.queued = []
    this.manualFallback = []
    this.recentContext = []
    this.latestInterims = {}
    this.consumedMicInterimStartMs = null
    this.consumedSystemInterimStartMs = null
    this.lastManualConsumedInterim = null
    this.userSpeakingLastAtMs = null
    this.userSpeakingTriggerSegmentId = null
    this.micActiveStreak = 0
    this.systemUnlockStreak = 0
    this.setTurnPhase('listening', true)
  }

  private cancelSilenceTimer(): void {
    if (this.silenceTimer) {
      this.silenceTimer.cancel()
      this.silenceTimer = null
    }
  }

  private currentQuestion(): TranscriptSegment[] {
    if (this.pending.size) return Array.from(this.pending.values())
    return this.queued.at(-1) ?? this.manualFallback
  }

  needsKeywordScore(text: string) {
    const policy = this.deps.getPolicy()
    return policy.keywordTriggerEnabled && !!findMatchedTriggerPhrase(text, policy.triggerPhrases)
  }

  private handleInterim(event: Extract<TranscriptStreamEvent, { type: 'interim' }>): void {
    const nowMs = this.deps.clock.now().getTime()
    const normalizedText = normalizeForFilter(event.text)
    const prev = this.latestInterims[event.channel]
    const textChanged = !prev || prev.normalizedText !== normalizedText

    this.latestInterims[event.channel] = {
      channel: event.channel,
      speaker: event.speaker,
      text: event.text,
      normalizedText,
      startMs: event.startMs,
      endMs: event.endMs,
      lastChangedAtMs: textChanged ? nowMs : prev.lastChangedAtMs
    }

    const policy = this.deps.getPolicy()
    const captureMode = this.deps.getCaptureMode()

    if (event.channel === 'mic' && this.consumedMicInterimStartMs === event.startMs) return
    if (policy.keywordTriggerEnabled && event.channel === 'mic') {
      const triggered = this.tryKeywordTrigger({
        sessionId: event.sessionId,
        captureMode,
        text: event.text,
        currentSegmentId: null,
        currentSpeaker: event.speaker,
        triggerPhrases: policy.triggerPhrases
      })
      if (triggered) {
        this.consumedMicInterimStartMs = event.startMs
        return
      }
    }

    if (
      policy.silenceTriggerEnabled &&
      this.isSilenceEligibleChannel(captureMode, event.channel)
    ) {
      // Unlock user_speaking when interviewer resumes with real non-small-talk speech in dual mode
      if (
        captureMode === 'dual' &&
        event.channel === 'system' &&
        (this.turnPhase === 'user_speaking' || this.phaseTimer) &&
        countEffectiveChars(event.text) >= MIN_INTERIM_UNLOCK_EFFECTIVE_CHARS &&
        !isPureSmallTalk(event.text)
      ) {
        this.systemUnlockStreak = 0
        this.setTurnPhase('listening')
      }
      if (captureMode === 'mic' && event.speaker === 'unknown') {
        this.armSilenceTimer(event.sessionId, null)
      } else {
        this.cancelSilenceTimer()
      }
    } else if (captureMode === 'dual' && event.channel === 'mic') {
      this.handleUserStartedSpeaking(event.sessionId, policy, nowMs, null)
    }
  }

  private handleFinal(event: Extract<TranscriptStreamEvent, { type: 'final' }>): void {
    const prevInterim = this.latestInterims[event.channel]
    delete this.latestInterims[event.channel]
    const finalNormalizedText = normalizeForFilter(event.segment.text)

    if (this.lastManualConsumedInterim?.channel === event.channel) {
      const consumed = this.lastManualConsumedInterim
      this.lastManualConsumedInterim = null
      if (
        event.segment.startMs === consumed.startMs ||
        finalNormalizedText === consumed.normalizedText
      ) {
        this.consumedSegmentIds.add(event.segment.id)
        return
      }
    }

    const policy = this.deps.getPolicy()
    const captureMode = this.deps.getCaptureMode()
    const nowMs = this.deps.clock.now().getTime()

    if (event.channel === 'mic' && this.consumedMicInterimStartMs === event.segment.startMs) {
      this.consumedMicInterimStartMs = null
      this.consumedSegmentIds.add(event.segment.id)
      return
    }

    if (
      event.channel === 'system' &&
      this.consumedSystemInterimStartMs !== null &&
      event.segment.startMs === this.consumedSystemInterimStartMs
    ) {
      this.consumedSegmentIds.add(event.segment.id)
      this.consumedSystemInterimStartMs = null
      return
    }

    if (policy.keywordTriggerEnabled && event.channel === 'mic') {
      const triggered = this.tryKeywordTrigger({
        sessionId: event.sessionId,
        captureMode,
        text: event.segment.text,
        currentSegmentId: event.segment.id,
        currentSpeaker: event.segment.speaker,
        triggerPhrases: policy.triggerPhrases
      })
      if (triggered) {
        return
      }
    }

    if (event.segment.speaker === 'me') {
      this.deps.onTrace?.({
        stage: 'trigger',
        action: 'suppressed',
        reason: 'speaker_me',
        channel: event.channel,
        speaker: event.segment.speaker,
        text: event.segment.text
      })
      this.handleUserStartedSpeaking(event.sessionId, policy, nowMs, event.segment.id)
      return
    }
    if (!this.isSilenceEligibleChannel(captureMode, event.channel)) {
      this.deps.onTrace?.({
        stage: 'trigger',
        action: 'suppressed',
        reason: 'ineligible_channel',
        channel: event.channel,
        speaker: event.segment.speaker,
        text: event.segment.text,
        detail: { captureMode }
      })
      return
    }

    const kind = classifySilenceCandidate(event.segment.text, policy.minTriggerCharCount)
    const previous = Array.from(this.pending.values()).at(-1)
    if (!previous && kind === 'preamble' && event.segment.speaker === 'unknown' &&
        /的话[，,]?$/u.test(event.segment.text.trim()) && this.deps.getInFlightQa()) {
      this.deps.onTrace?.({
        stage: 'trigger',
        action: 'suppressed',
        reason: 'in_flight_preamble',
        channel: event.channel,
        speaker: event.segment.speaker,
        text: event.segment.text
      })
      this.recentContext = [...this.recentContext, event.segment].slice(-2)
      return
    }
    if (kind === 'ignore' || kind === 'context') {
      this.deps.onTrace?.({
        stage: 'trigger',
        action: 'suppressed',
        reason: kind === 'ignore' ? 'small_talk' : 'context_only',
        channel: event.channel,
        speaker: event.segment.speaker,
        text: event.segment.text
      })
      this.consumedSegmentIds.add(event.segment.id)
      if (kind === 'context') this.recentContext = [...this.recentContext, event.segment].slice(-2)
      if (previous && policy.silenceTriggerEnabled) this.armSilenceTimer(event.sessionId, policy.silenceTimeoutMs)
      return
    }
    if (this.turnPhase === 'user_speaking' || this.phaseTimer) {
      const stillSpeaking =
        event.segment.speaker === 'unknown' &&
        this.userSpeakingLastAtMs !== null &&
        nowMs - this.userSpeakingLastAtMs < USER_SPEAKING_IDLE_UNLOCK_MS
      if (stillSpeaking && kind === 'preamble') {
        this.deps.onTrace?.({
          stage: 'trigger',
          action: 'suppressed',
          reason: 'user_speaking_lock',
          channel: event.channel,
          speaker: event.segment.speaker,
          text: event.segment.text
        })
        this.recentContext = [...this.recentContext, event.segment].slice(-2)
        return
      }
      this.setTurnPhase('listening')
    }

    if (previous && classifySilenceCandidate(previous.text, policy.minTriggerCharCount) === 'complete' &&
        kind === 'complete' &&
        !isAdditionalCondition(event.segment.text)) {
      if (policy.silenceTriggerEnabled) this.tryDispatchSilenceCandidates(event.sessionId)
      else this.consumePending()
    }
    this.manualFallback = []
    this.pending.set(event.segment.id, event.segment)
    if (!policy.silenceTriggerEnabled) return

    const sameUtteranceAsInterim =
      prevInterim !== undefined &&
      (prevInterim.startMs === event.segment.startMs ||
        prevInterim.normalizedText === finalNormalizedText)
    const elapsedMs = sameUtteranceAsInterim ? Math.max(0, nowMs - prevInterim.lastChangedAtMs) : 0
    const waitMs = policy.silenceTimeoutMs * (kind === 'preamble' ? 2 : 1)
    const remainingMs = Math.max(MIN_POST_FINAL_SILENCE_BUFFER_MS, waitMs - elapsedMs)
    if (remainingMs <= 0) {
      this.cancelSilenceTimer()
      this.handleSilenceTimeout(event.sessionId)
    } else {
      this.armSilenceTimer(event.sessionId, remainingMs)
    }
  }

  private isSilenceEligibleChannel(captureMode: CaptureMode, channel: AudioChannel): boolean {
    if (captureMode === 'dual') {
      return channel === 'system'
    }
    return channel === 'mic'
  }

  private tryKeywordTrigger(params: {
    sessionId: string
    captureMode: CaptureMode
    text: string
    currentSegmentId: string | null
    currentSpeaker: Speaker
    triggerPhrases: string[]
  }): boolean {
    const match = findMatchedTriggerPhrase(params.text, params.triggerPhrases)
    if (!match) return false
    const segments = this.currentQuestion()
    const parts = segments.map((s) => s.text.trim())
    if (params.captureMode === 'dual' && !parts.length) {
      const interim = this.latestInterims.system
      if (!interim || this.consumedSystemInterimStartMs === interim.startMs) return false
      this.consumedSystemInterimStartMs = interim.startMs
      parts.push(interim.text.trim())
    }
    if (params.captureMode === 'mic') {
      const me = params.currentSpeaker === 'me' ||
        (params.currentSegmentId === null && this.deps.scoreRecentMicSpeech?.()?.decision === 'me')
      const prefix = stripTriggerPrefix(params.text, match.index)
      const kind = classifySilenceCandidate(prefix, this.deps.getPolicy().minTriggerCharCount)
      if (!me && kind !== 'ignore' && kind !== 'context') parts.push(prefix)
    }
    const questionText = parts.join(' ').trim()
    if (!questionText) return false

    if (this.pending.size) this.consumePending()
    else {
      for (const segment of this.manualFallback) this.consumedSegmentIds.add(segment.id)
      this.manualFallback = []
    }
    this.queued = []
    this.queueTimer?.cancel()
    this.queueTimer = null
    this.cancelSilenceTimer()
    this.setTurnPhase('answering')
    const segmentIds = segments.map((s) => s.id)
    if (params.currentSegmentId) {
      this.consumedSegmentIds.add(params.currentSegmentId)
      segmentIds.push(params.currentSegmentId)
    }
    void this.dispatchTrigger({
      sessionId: params.sessionId,
      questionText,
      segmentIds,
      triggerType: 'keyword',
      enableSkipGate: false
    })
    return true
  }

  private consumePending(): void {
    for (const id of this.pending.keys()) this.consumedSegmentIds.add(id)
    this.pending.clear()
  }

  private async dispatchTrigger(request: TriggerQaRequest): Promise<void> {
    try {
      const accepted = await this.deps.onTrigger(request)
      if (!accepted && !this.deps.getInFlightQa() && this.turnPhase === 'answering') {
        this.setTurnPhase('listening')
      }
    } catch {
      // Errors are surfaced via QaStreamEvent by ApplicationCore
    }
  }

  private micQuestionDeadline(): number | null {
    const policy = this.deps.getPolicy()
    let lastInterviewer: TranscriptSegment | undefined
    let complete = false
    for (const segment of this.pending.values()) {
      if (segment.speaker !== 'interviewer') continue
      lastInterviewer = segment
      complete ||= classifySilenceCandidate(segment.text, policy.minTriggerCharCount) === 'complete'
    }
    return complete && lastInterviewer
      ? Date.parse(lastInterviewer.createdAt) + policy.silenceTimeoutMs + MIC_QUESTION_GRACE_MS
      : null
  }

  private armSilenceTimer(sessionId: string, timeoutMs: number | null): void {
    this.cancelSilenceTimer()
    const deadline = this.deps.getCaptureMode() === 'mic' ? this.micQuestionDeadline() : null
    // An unidentified interim suspends the ordinary pause, but cannot extend a confirmed question.
    let delay = timeoutMs
    if (deadline !== null) {
      const remaining = Math.max(0, deadline - this.deps.clock.now().getTime())
      delay = Math.min(timeoutMs ?? remaining, remaining)
    }
    if (delay === null) return
    this.silenceTimer = scheduleWithClock(
      this.deps.clock,
      () => {
        this.silenceTimer = null
        this.handleSilenceTimeout(sessionId)
      },
      delay
    )
  }

  private handleUserStartedSpeaking(
    sessionId: string,
    policy: TriggerPolicyConfig,
    nowMs: number,
    triggerSegmentId: string | null
  ): void {
    this.userSpeakingLastAtMs = nowMs

    // Accelerate pending finalized interviewer question if candidate starts responding before silence timeout expires
    if (policy.silenceTriggerEnabled && this.pending.size) {
      this.tryDispatchSilenceCandidates(sessionId)
    }

    // Lock current answer card while candidate is speaking (never abort an in-flight interviewer question)
    if (triggerSegmentId !== null) {
      this.userSpeakingTriggerSegmentId = triggerSegmentId
    }
    this.setTurnPhase('user_speaking')
    this.cancelSilenceTimer()
  }

  private handleSilenceTimeout(sessionId: string): void {
    if (this.activeSessionId !== sessionId || !this.deps.getPolicy().silenceTriggerEnabled) return
    const channel = this.deps.getCaptureMode() === 'dual' ? 'system' : 'mic'
    const deadline = channel === 'mic' ? this.micQuestionDeadline() : null
    if (this.latestInterims[channel]?.text.trim() &&
        (deadline === null || this.deps.clock.now().getTime() < deadline)) {
      this.deps.onTrace?.({
        stage: 'trigger',
        action: 'suppressed',
        reason: 'interim_active',
        channel,
        text: this.latestInterims[channel]?.text.trim()
      })
      return
    }
    this.tryDispatchSilenceCandidates(sessionId)
  }

  private tryDispatchSilenceCandidates(sessionId: string): void {
    if (!this.pending.size) return
    const candidates = Array.from(this.pending.values())
    this.consumePending()
    this.cancelSilenceTimer()
    const inFlight = this.deps.getInFlightQa()
    const first = candidates[0]
    if (inFlight && !this.queued.length && inFlight.sessionId === sessionId &&
        inFlight.triggerType === 'silence' && isAdditionalCondition(first.text) &&
        this.deps.clock.now().getTime() - inFlight.startedAtMs <= CONTINUATION_MERGE_WINDOW_MS) {
      this.sendQuestion(sessionId, candidates, inFlight)
      return
    }
    if (inFlight && inFlight.sessionId === sessionId && this.queued.length > 0) {
      const lastQueued = this.queued[this.queued.length - 1]
      const lastAtMs = Date.parse(lastQueued[lastQueued.length - 1].createdAt)
      const nextAtMs = Date.parse(first.createdAt)
      if (nextAtMs - lastAtMs <= CONTINUATION_MERGE_WINDOW_MS) {
        lastQueued.push(...candidates)
        this.deps.onTrace?.({
          stage: 'trigger',
          action: 'merged',
          reason: 'queued_followup_merged',
          text: lastQueued.map((s) => s.text).join(' '),
          detail: { segmentCount: lastQueued.length }
        })
        this.onQaSettled(sessionId)
        return
      }
    }
    this.queued.push(candidates)
    this.onQaSettled(sessionId)
  }

  onQaSettled(sessionId: string): void {
    if (this.activeSessionId !== sessionId || !this.queued.length) return
    if (!this.deps.getPolicy().silenceTriggerEnabled) {
      this.queued = []
      return
    }
    const inFlight = this.deps.getInFlightQa()
    if (inFlight) {
      this.deps.onTrace?.({
        stage: 'trigger',
        action: 'suppressed',
        reason: 'queued_in_flight',
        text: this.queued.at(-1)?.map((s) => s.text).join(' '),
        detail: { queuedCount: this.queued.length }
      })
      if (!this.queueTimer && inFlight.triggerType === 'silence' && !inFlight.hasVisibleBody) {
        this.queueTimer = scheduleWithClock(this.deps.clock, () => {
          this.queueTimer = null
          const active = this.deps.getInFlightQa()
          if (active?.sessionId === sessionId && active.triggerType === 'silence' && !active.hasVisibleBody &&
              active.startedAtMs === inFlight.startedAtMs &&
              this.deps.getPolicy().silenceTriggerEnabled) {
            this.dispatchNextQueued(sessionId)
          }
        }, CONTINUATION_MERGE_WINDOW_MS)
      }
      return
    }
    this.queueTimer?.cancel()
    this.queueTimer = null
    this.dispatchNextQueued(sessionId)
  }

  private dispatchNextQueued(sessionId: string): void {
    const now = this.deps.clock.now().getTime()
    while (this.queued.length) {
      const turn = this.queued.shift()!
      const ageMs = now - Date.parse(turn.at(-1)!.createdAt)
      if (this.turnPhase !== 'user_speaking' || ageMs <= QUEUED_QUESTION_MAX_AGE_MS) {
        this.sendQuestion(sessionId, turn)
        return
      }
      this.deps.onTrace?.({
        stage: 'trigger',
        action: 'suppressed',
        reason: 'queued_question_expired',
        text: turn.map(segment => segment.text).join(' '),
        detail: { ageMs }
      })
    }
  }

  private sendQuestion(
    sessionId: string,
    candidates: TranscriptSegment[],
    continuation?: InFlightQaInfo
  ): void {
    const captureMode = this.deps.getCaptureMode()
    const questionText = [continuation?.questionText, ...candidates.map((s) => s.text.trim())]
      .filter(Boolean).join(' ')
    const nowMs = this.deps.clock.now().getTime()
    const contextSegments = this.recentContext
      .filter((s) => nowMs - Date.parse(s.createdAt) <= CONTEXT_PREFIX_WINDOW_MS)
      .map((s) => s.text)

    let voiceprintHint: string | undefined
    if (
      captureMode === 'mic' &&
      candidates.some((seg) => seg.speaker === 'unknown') &&
      this.deps.scoreRecentMicSpeech
    ) {
      const vp = this.deps.scoreRecentMicSpeech()
      if (vp && vp.similarity !== null && vp.threshold !== null && vp.decision === 'uncertain') {
        voiceprintHint = `本地声纹参考：与求职者（「我」）余弦相似度 ${vp.similarity.toFixed(2)}（参考阈值 ${vp.threshold.toFixed(2)}，处于不确定灰区；若判断为求职者本人发言请只输出 ${SKIP_GATE_TOKEN}）`
      }
    }

    this.setTurnPhase('answering')
    this.deps.onTrace?.({
      stage: 'trigger',
      action: 'dispatch',
      reason: continuation ? 'silence_continuation' : 'silence_timeout',
      text: questionText,
      detail: {
        segmentCount: candidates.length,
        contextCount: contextSegments.length,
        hasVoiceprintHint: Boolean(voiceprintHint)
      }
    })
    void this.dispatchTrigger({
      sessionId,
      questionText,
      triggerType: 'silence',
      enableSkipGate: !candidates.some(segment =>
        segment.speaker === 'interviewer' && segment.text.includes('项目') &&
        /说说|聊聊|介绍|讲讲|谈谈|[?？]/u.test(segment.text)
      ),
      segmentIds: [...(continuation?.segmentIds ?? []), ...candidates.map((seg) => seg.id)],
      ...(contextSegments.length > 0 ? { contextSegments } : {}),
      ...(voiceprintHint ? { voiceprintHint } : {})
    })
  }
}
