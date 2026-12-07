import {
  DEFAULT_AUDIO_CAPTURE_STATUS,
  VOICEPRINT_MIN_SEGMENT_MS,
  resolveDesiredAudioChannels,
  type AudioCaptureStatus,
  type AudioChannel,
  type CaptureMode,
  type SingleMicSpeakerMode,
  type Speaker,
  type TranscriptSegment,
  type TranscriptStreamEvent
} from '@shared/domain'
import { EchoDeduplicator } from './echo-dedup'
import { LiveSpeakerTracker } from './live-speaker-tracker'
import { PcmRingBuffer } from './pcm-ring-buffer'
import { shouldRunVoiceprint } from './trigger-engine'
import type {
  AsrProviderPort,
  AsrResolvedConfig,
  AsrStreamSession,
  AsrTranscriptCallbackEvent,
  AsrWordTiming,
  Clock,
  TimerHandle
} from './ports'
import type { SpeakerClassification } from './voiceprint-service'

const TAIL_ROUNDING_TOLERANCE_MS = 250
const SHORT_SEGMENT_INHERIT_MAX_STALE_MS = 2500
const FINAL_INTERNAL_SPLIT_MIN_SPAN_MS = 2400
const INTERNAL_SPLIT_WINDOW_MS = 1100
const INTERNAL_SPLIT_HOP_MS = 350
const MAX_INTERIM_SNAPSHOTS = 40
const SNAPSHOT_TIME_TOLERANCE_MS = 150
const PUNCTUATION_SNAP_RADIUS_CHARS = 4
const CLAUSE_BOUNDARY_RE = /[，,。\.、！!？?；;：:\s]/u
const RECONNECT_BACKOFF_MS = [1_000, 2_000, 4_000, 8_000, 15_000] as const
const RECONNECT_EXHAUSTED_MESSAGE = '语音识别连接已断开，自动重连失败，请重新开始监听'

export interface PersistTranscriptInput {
  sessionId: string
  speaker: Speaker
  text: string
  startMs: number
  endMs: number
}

export interface AsrSessionManagerDeps {
  getAsrProvider: () => AsrProviderPort | undefined
  resolveAsrConfig: () => AsrResolvedConfig
  persistFinalSegment: (input: PersistTranscriptInput) => TranscriptSegment
  getSingleMicSpeakerMode?: () => SingleMicSpeakerMode
  attributeMicSegment?: (pcmSlice: Buffer, startMs: number, endMs: number) => Speaker
  classifyMicWindow?: (pcmSlice: Buffer, minDurationMs: number) => SpeakerClassification | null
  onSessionReset?: () => void
  clock: Clock
}

interface InterimSnapshotPoint {
  endMs: number
  rawText: string
  words?: AsrWordTiming[]
}

interface ActiveMicUtterance {
  asrStartMs: number
  latestRawText: string
  latestEndMs: number
  latestWords?: AsrWordTiming[]
  interimSnapshots: InterimSnapshotPoint[]
  committedPrefixText: string
  committedEndMs: number
  committedCount: number
}

interface LiveSplitResolution {
  committedText: string
  committedRawPrefix: string
  remainingText: string
}

function stripLeadingSplitPunctuation(text: string): string {
  return text.replace(/^[\s，,。\.、！!？?；;：:]+/u, '').trim()
}

function stripCommittedPrefix(rawText: string, committedPrefix: string): string {
  const trimmedRaw = rawText.trim()
  if (!committedPrefix) return trimmedRaw

  if (trimmedRaw.startsWith(committedPrefix)) {
    return stripLeadingSplitPunctuation(trimmedRaw.slice(committedPrefix.length))
  }

  const trimmedPrefix = committedPrefix.replace(/[\s，,。\.、！!？?；;：:]+$/u, '')
  if (trimmedPrefix && trimmedRaw.startsWith(trimmedPrefix)) {
    return stripLeadingSplitPunctuation(trimmedRaw.slice(trimmedPrefix.length))
  }

  let lcp = 0
  const maxLen = Math.min(trimmedRaw.length, trimmedPrefix.length)
  while (lcp < maxLen && trimmedRaw[lcp] === trimmedPrefix[lcp]) {
    lcp += 1
  }
  if (trimmedPrefix.length > 0 && lcp >= Math.floor(trimmedPrefix.length * 0.6)) {
    if (trimmedRaw.length <= committedPrefix.length) {
      return ''
    }
    return stripLeadingSplitPunctuation(trimmedRaw.slice(committedPrefix.length))
  }

  return trimmedRaw
}

function joinWordTimings(words: AsrWordTiming[]): string {
  return stripLeadingSplitPunctuation(words.map((w) => w.text).join(''))
}

function snapCutIndexToClauseBoundary(
  text: string,
  targetIndex: number,
  minExclusive: number,
  maxExclusive: number,
  radius: number
): number {
  const clamped = Math.max(minExclusive + 1, Math.min(maxExclusive - 1, targetIndex))
  let bestIndex = clamped
  let bestDistance = Number.POSITIVE_INFINITY

  const searchStart = Math.max(minExclusive + 1, clamped - radius)
  const searchEnd = Math.min(maxExclusive - 1, clamped + radius)
  for (let i = searchStart; i <= searchEnd; i += 1) {
    const prevChar = text[i - 1]
    if (prevChar && CLAUSE_BOUNDARY_RE.test(prevChar)) {
      const dist = Math.abs(i - clamped)
      if (dist < bestDistance) {
        bestDistance = dist
        bestIndex = i
      }
    }
  }

  return bestIndex
}

function resolveLiveSplitText(
  utt: ActiveMicUtterance,
  splitAtMs: number
): LiveSplitResolution | null {
  const latestRaw = utt.latestRawText.trim()
  if (!latestRaw) return null

  if (utt.latestWords && utt.latestWords.length > 0) {
    const leftWords: AsrWordTiming[] = []
    const rightWords: AsrWordTiming[] = []
    for (const word of utt.latestWords) {
      const midpointMs = (word.startMs + word.endMs) / 2
      if (midpointMs <= splitAtMs) {
        leftWords.push(word)
      } else {
        rightWords.push(word)
      }
    }
    if (leftWords.length > 0) {
      const committedRawPrefix = leftWords.map((w) => w.text).join('').trim()
      const committedText = stripCommittedPrefix(committedRawPrefix, utt.committedPrefixText)
      if (committedText) {
        return {
          committedText,
          committedRawPrefix,
          remainingText: joinWordTimings(rightWords)
        }
      }
    }
  }

  let matchedSnapshot: InterimSnapshotPoint | null = null
  for (let i = utt.interimSnapshots.length - 1; i >= 0; i -= 1) {
    const snap = utt.interimSnapshots[i]
    if (snap.endMs <= splitAtMs + SNAPSHOT_TIME_TOLERANCE_MS) {
      const candidateCommitted = stripCommittedPrefix(snap.rawText, utt.committedPrefixText)
      if (candidateCommitted) {
        matchedSnapshot = snap
        break
      }
    }
  }

  if (matchedSnapshot) {
    const snapText = matchedSnapshot.rawText.trim()
    if (snapText.length < latestRaw.length) {
      const strippedCheck = stripCommittedPrefix(latestRaw, snapText)
      if (strippedCheck !== latestRaw) {
        const minExclusive = Math.max(0, utt.committedPrefixText.length)
        const cutIndex = snapCutIndexToClauseBoundary(
          latestRaw,
          snapText.length,
          minExclusive,
          latestRaw.length,
          PUNCTUATION_SNAP_RADIUS_CHARS
        )
        const committedRawPrefix = latestRaw.slice(0, cutIndex).trim()
        const cleanedPrefix =
          !CLAUSE_BOUNDARY_RE.test(snapText[snapText.length - 1] ?? '')
            ? committedRawPrefix.replace(/[，,、；;：:\s]+$/u, '').trim()
            : committedRawPrefix
        const committedText = stripCommittedPrefix(cleanedPrefix, utt.committedPrefixText)
        if (committedText) {
          return {
            committedText,
            committedRawPrefix,
            remainingText: stripCommittedPrefix(latestRaw, committedRawPrefix)
          }
        }
      }
    }
  }

  const fallbackCommitted = stripCommittedPrefix(latestRaw, utt.committedPrefixText)
  if (!fallbackCommitted) return null
  return {
    committedText: fallbackCommitted,
    committedRawPrefix: latestRaw,
    remainingText: ''
  }
}

export function resolveChannelSpeaker(captureMode: CaptureMode, channel: AudioChannel): Speaker {
  if (captureMode === 'mic') {
    return 'unknown'
  }
  return channel === 'system' ? 'interviewer' : 'me'
}

export class AsrSessionManager {
  private readonly deps: AsrSessionManagerDeps
  private readonly listeners = new Set<(event: TranscriptStreamEvent) => void>()
  private readonly micRingBuffer = new PcmRingBuffer({ maxDurationMs: 30_000 })
  private readonly echoDedup = new EchoDeduplicator({ windowMs: 5_000, similarityThreshold: 0.65 })
  private readonly activeStreams = new Map<AudioChannel, AsrStreamSession>()
  private readonly channelTokens = new Map<AudioChannel, number>()
  private readonly reconnectingChannels = new Set<AudioChannel>()
  private readonly reconnectTimers = new Map<AudioChannel, TimerHandle>()
  private readonly liveSpeakerTracker: LiveSpeakerTracker | null

  private activeSessionId: string | null = null
  private captureMode: CaptureMode = 'dual'
  private transcribeMyVoice = false
  private active = false
  private nextStreamToken = 0
  private activeMicUtterance: ActiveMicUtterance | null = null
  private firstLockedAtMs: number | null = null

  constructor(deps: AsrSessionManagerDeps) {
    this.deps = deps
    this.liveSpeakerTracker = deps.classifyMicWindow
      ? new LiveSpeakerTracker({ classifyWindow: deps.classifyMicWindow })
      : null
  }

  onEvent(listener: (event: TranscriptStreamEvent) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getStatus(): AudioCaptureStatus {
    return {
      sessionId: this.activeSessionId,
      active: this.active,
      captureMode: this.captureMode,
      transcribeMyVoice: this.transcribeMyVoice,
      connectedChannels: Array.from(this.activeStreams.keys()),
      reconnectingChannels: Array.from(this.reconnectingChannels)
    }
  }

  async start(
    sessionId: string,
    captureMode: CaptureMode,
    transcribeMyVoice: boolean
  ): Promise<AudioCaptureStatus> {
    if (this.active) {
      await this.stop()
    }

    const provider = this.deps.getAsrProvider()
    if (!provider) {
      throw new Error('当前环境未配置实时语音识别客户端')
    }

    const config = this.deps.resolveAsrConfig()
    this.activeSessionId = sessionId
    this.captureMode = captureMode
    this.transcribeMyVoice = transcribeMyVoice
    this.active = true
    this.micRingBuffer.clear()
    this.echoDedup.clear()
    this.resetMicTracking()

    const desiredChannels = resolveDesiredAudioChannels(captureMode, transcribeMyVoice)
    try {
      for (const channel of desiredChannels) {
        await this.openChannel(provider, config, channel)
      }
    } catch (err) {
      await this.stop()
      throw err
    }

    const status = this.getStatus()
    this.emit({ type: 'status', status })
    return status
  }

  async reconcile(captureMode: CaptureMode, transcribeMyVoice: boolean): Promise<AudioCaptureStatus> {
    if (!this.active || !this.activeSessionId) {
      return DEFAULT_AUDIO_CAPTURE_STATUS
    }

    const provider = this.deps.getAsrProvider()
    if (!provider) {
      return this.getStatus()
    }

    this.captureMode = captureMode
    this.transcribeMyVoice = transcribeMyVoice
    const desired = new Set(resolveDesiredAudioChannels(captureMode, transcribeMyVoice))

    // Stop channels no longer needed
    for (const channel of Array.from(this.reconnectingChannels)) {
      if (!desired.has(channel)) {
        this.cancelReconnect(channel)
        this.channelTokens.delete(channel)
      }
    }
    for (const [channel, stream] of Array.from(this.activeStreams.entries())) {
      if (!desired.has(channel)) {
        this.activeStreams.delete(channel)
        this.channelTokens.delete(channel)
        this.cancelReconnect(channel)
        if (channel === 'mic') {
          this.activeMicUtterance = null
          this.firstLockedAtMs = null
          this.liveSpeakerTracker?.reset()
        }
        await stream.stop().catch(() => {})
      }
    }

    // Open newly required channels
    const config = this.deps.resolveAsrConfig()
    for (const channel of desired) {
      if (!this.activeStreams.has(channel) && !this.reconnectingChannels.has(channel)) {
        if (channel === 'mic') {
          this.micRingBuffer.clear()
          this.activeMicUtterance = null
          this.firstLockedAtMs = null
          this.liveSpeakerTracker?.reset()
        }
        try {
          await this.openChannel(provider, config, channel)
        } catch (err) {
          const message = err instanceof Error ? err.message : '开启语音识别通道失败'
          this.emit({ type: 'error', sessionId: this.activeSessionId, channel, message })
        }
      }
    }

    const status = this.getStatus()
    this.emit({ type: 'status', status })
    return status
  }

  async stop(): Promise<AudioCaptureStatus> {
    this.cancelAllReconnects()
    this.channelTokens.clear()
    const streams = Array.from(this.activeStreams.values())
    this.activeStreams.clear()

    this.active = false
    this.activeSessionId = null
    this.echoDedup.clear()
    this.resetMicTracking()

    await Promise.all(streams.map((stream) => stream.stop().catch(() => {})))

    const status = this.getStatus()
    this.emit({ type: 'status', status })
    return status
  }

  pushPcm(channel: AudioChannel, pcmData: Uint8Array | Buffer): void {
    if (!this.active || pcmData.length === 0) return

    const chunk = Buffer.isBuffer(pcmData)
      ? pcmData
      : Buffer.from(pcmData.buffer, pcmData.byteOffset, pcmData.byteLength)

    if (channel === 'mic') {
      this.micRingBuffer.append(chunk)
      if (this.captureMode === 'mic' && this.isVoiceprintEnabled()) {
        this.evaluateLiveSpeaker()
      }
    }

    const stream = this.activeStreams.get(channel)
    if (stream) {
      stream.sendPcm(chunk)
    }
  }

  sliceMicPcmBuffer(startMs: number, endMs: number): Buffer {
    return this.micRingBuffer.sliceByMs(startMs, endMs)
  }

  getActiveSessionId(): string | null {
    return this.active ? this.activeSessionId : null
  }

  emitSpeakerUpdated(sessionId: string, segmentIds: string[], speaker: Speaker): void {
    if (segmentIds.length === 0) return
    this.emit({
      type: 'speakerUpdated',
      sessionId,
      segmentIds: [...segmentIds],
      speaker
    })
  }

  private isVoiceprintEnabled(): boolean {
    const mode = this.deps.getSingleMicSpeakerMode?.() ?? 'voiceprint_only'
    return shouldRunVoiceprint(mode)
  }

  private scheduleTimer(callback: () => void, delayMs: number): TimerHandle {
    if (this.deps.clock.setTimeout) {
      return this.deps.clock.setTimeout(callback, delayMs)
    }
    const timer = setTimeout(callback, delayMs)
    return {
      cancel: () => clearTimeout(timer)
    }
  }

  private cancelReconnect(channel: AudioChannel): void {
    const timer = this.reconnectTimers.get(channel)
    if (timer) {
      timer.cancel()
      this.reconnectTimers.delete(channel)
    }
    this.reconnectingChannels.delete(channel)
  }

  private cancelAllReconnects(): void {
    for (const timer of this.reconnectTimers.values()) {
      timer.cancel()
    }
    this.reconnectTimers.clear()
    this.reconnectingChannels.clear()
  }

  private async openChannel(
    provider: AsrProviderPort,
    config: AsrResolvedConfig,
    channel: AudioChannel
  ): Promise<boolean> {
    const token = ++this.nextStreamToken
    this.channelTokens.set(channel, token)

    const stream = await provider.openStream(config, channel, {
      onTranscript: (ev) => {
        if (!this.active || this.channelTokens.get(channel) !== token) return
        this.handleTranscript(channel, ev)
      },
      onError: (message) => {
        if (!this.active || this.channelTokens.get(channel) !== token) return
        this.emit({
          type: 'error',
          sessionId: this.activeSessionId,
          channel,
          message
        })
      },
      onClose: (reason) => {
        this.handleUnexpectedClose(channel, token, reason)
      }
    })

    if (!this.active || this.channelTokens.get(channel) !== token) {
      await stream.stop().catch(() => {})
      return false
    }

    this.activeStreams.set(channel, stream)
    return true
  }

  private handleUnexpectedClose(channel: AudioChannel, token: number, reason?: string): void {
    if (!this.active || !this.activeSessionId) return
    if (this.channelTokens.get(channel) !== token) return

    this.activeStreams.delete(channel)
    this.reconnectingChannels.add(channel)
    this.scheduleReconnect(channel, 1, reason)
  }

  private scheduleReconnect(channel: AudioChannel, attempt: number, reason?: string): void {
    if (!this.active || !this.activeSessionId) return
    const existingTimer = this.reconnectTimers.get(channel)
    if (existingTimer) {
      existingTimer.cancel()
      this.reconnectTimers.delete(channel)
    }

    const sessionId = this.activeSessionId
    const maxAttempts = RECONNECT_BACKOFF_MS.length
    const delayMs = RECONNECT_BACKOFF_MS[attempt - 1] ?? RECONNECT_BACKOFF_MS[maxAttempts - 1]

    this.emit({
      type: 'reconnecting',
      sessionId,
      channel,
      attempt,
      maxAttempts,
      ...(reason ? { reason } : {})
    })
    this.emit({ type: 'status', status: this.getStatus() })

    const timer = this.scheduleTimer(() => {
      void this.attemptReconnect(channel, attempt, reason)
    }, delayMs)
    this.reconnectTimers.set(channel, timer)
  }

  private async attemptReconnect(
    channel: AudioChannel,
    attempt: number,
    reason?: string
  ): Promise<void> {
    this.reconnectTimers.delete(channel)
    if (!this.active || !this.activeSessionId || !this.reconnectingChannels.has(channel)) {
      return
    }

    const desired = resolveDesiredAudioChannels(this.captureMode, this.transcribeMyVoice)
    if (!desired.includes(channel)) {
      this.reconnectingChannels.delete(channel)
      this.emit({ type: 'status', status: this.getStatus() })
      return
    }

    const sessionId = this.activeSessionId
    const provider = this.deps.getAsrProvider()
    if (!provider) {
      this.reconnectingChannels.delete(channel)
      this.emit({
        type: 'error',
        sessionId,
        channel,
        message: RECONNECT_EXHAUSTED_MESSAGE
      })
      this.emit({ type: 'status', status: this.getStatus() })
      return
    }

    const config = this.deps.resolveAsrConfig()
    try {
      const opened = await this.openChannel(provider, config, channel)
      if (!opened || !this.active || this.activeSessionId !== sessionId) {
        return
      }
      this.reconnectingChannels.delete(channel)
      this.emit({ type: 'reconnected', sessionId, channel })
      this.emit({ type: 'status', status: this.getStatus() })
    } catch (err) {
      if (
        !this.active ||
        this.activeSessionId !== sessionId ||
        !this.reconnectingChannels.has(channel)
      ) {
        return
      }
      const maxAttempts = RECONNECT_BACKOFF_MS.length
      if (attempt < maxAttempts) {
        const nextReason = err instanceof Error && err.message ? err.message : reason
        this.scheduleReconnect(channel, attempt + 1, nextReason)
      } else {
        this.reconnectingChannels.delete(channel)
        this.emit({
          type: 'error',
          sessionId,
          channel,
          message: RECONNECT_EXHAUSTED_MESSAGE
        })
        this.emit({ type: 'status', status: this.getStatus() })
      }
    }
  }

  private resetMicTracking(): void {
    this.activeMicUtterance = null
    this.firstLockedAtMs = null
    this.liveSpeakerTracker?.reset()
    this.deps.onSessionReset?.()
  }

  private evaluateLiveSpeaker(): void {
    if (!this.liveSpeakerTracker || !this.activeSessionId) return

    const totalDurationMs = this.micRingBuffer.getTotalDurationMs()
    const trackerEvent = this.liveSpeakerTracker.evaluate(totalDurationMs, (startMs, endMs) =>
      this.micRingBuffer.sliceByMs(startMs, endMs)
    )
    if (!trackerEvent) return

    if (trackerEvent.type === 'locked') {
      if (this.firstLockedAtMs === null) {
        this.firstLockedAtMs = trackerEvent.atMs
      }
      if (this.activeMicUtterance) {
        const displayText = stripCommittedPrefix(
          this.activeMicUtterance.latestRawText,
          this.activeMicUtterance.committedPrefixText
        )
        if (displayText) {
          this.emit({
            type: 'interim',
            sessionId: this.activeSessionId,
            channel: 'mic',
            speaker: trackerEvent.speaker,
            text: displayText,
            startMs: this.activeMicUtterance.committedEndMs,
            endMs: this.activeMicUtterance.latestEndMs
          })
        }
      }
      return
    }

    if (!this.activeMicUtterance) return

    const resolved = resolveLiveSplitText(this.activeMicUtterance, trackerEvent.splitAtMs)
    if (!resolved) return

    const startMs = this.activeMicUtterance.committedEndMs
    const endMs = Math.max(startMs, trackerEvent.splitAtMs)
    this.persistAndEmitFinal('mic', trackerEvent.from, resolved.committedText, startMs, endMs)

    this.activeMicUtterance.committedPrefixText = resolved.committedRawPrefix
    this.activeMicUtterance.committedEndMs = endMs
    this.activeMicUtterance.committedCount += 1

    if (resolved.remainingText) {
      this.emit({
        type: 'interim',
        sessionId: this.activeSessionId,
        channel: 'mic',
        speaker: trackerEvent.to,
        text: resolved.remainingText,
        startMs: endMs,
        endMs: Math.max(endMs, this.activeMicUtterance.latestEndMs)
      })
    }
  }

  private persistAndEmitFinal(
    channel: AudioChannel,
    speaker: Speaker,
    text: string,
    startMs: number,
    endMs: number
  ): void {
    if (!this.activeSessionId) return
    const segment = this.deps.persistFinalSegment({
      sessionId: this.activeSessionId,
      speaker,
      text,
      startMs,
      endMs
    })

    this.emit({
      type: 'final',
      sessionId: this.activeSessionId,
      channel,
      segment
    })
  }

  private attributeMicRange(startMs: number, endMs: number, allowShortInherit: boolean): Speaker {
    if (!this.isVoiceprintEnabled()) {
      return 'unknown'
    }
    const range = this.micRingBuffer.getAvailableRangeMs()
    if (startMs < range.startMs || endMs > range.endMs + TAIL_ROUNDING_TOLERANCE_MS) {
      return 'unknown'
    }

    const clampedEndMs = Math.min(endMs, range.endMs)
    if (endMs - startMs < VOICEPRINT_MIN_SEGMENT_MS) {
      if (
        allowShortInherit &&
        this.liveSpeakerTracker &&
        this.firstLockedAtMs !== null &&
        this.firstLockedAtMs <= startMs
      ) {
        return this.liveSpeakerTracker.getCurrentSpeaker(startMs, SHORT_SEGMENT_INHERIT_MAX_STALE_MS)
      }
      return 'unknown'
    }

    if (!this.deps.attributeMicSegment) {
      return 'unknown'
    }

    const pcmSlice = this.micRingBuffer.sliceByMs(startMs, clampedEndMs)
    return this.deps.attributeMicSegment(pcmSlice, startMs, clampedEndMs)
  }

  private trySplitFinal(event: AsrTranscriptCallbackEvent, text: string): boolean {
    if (!this.isVoiceprintEnabled()) return false
    if (!this.deps.classifyMicWindow) return false
    if (event.endMs - event.startMs < FINAL_INTERNAL_SPLIT_MIN_SPAN_MS) return false

    const range = this.micRingBuffer.getAvailableRangeMs()
    if (event.startMs < range.startMs || event.endMs > range.endMs + TAIL_ROUNDING_TOLERANCE_MS) {
      return false
    }

    const clampedEndMs = Math.min(event.endMs, range.endMs)
    const scanner = new LiveSpeakerTracker({
      classifyWindow: this.deps.classifyMicWindow,
      windowMs: INTERNAL_SPLIT_WINDOW_MS,
      hopMs: INTERNAL_SPLIT_HOP_MS
    })

    const flips: Array<{ from: Speaker; to: Speaker; splitAtMs: number }> = []
    for (
      let cursorMs = event.startMs + INTERNAL_SPLIT_WINDOW_MS;
      cursorMs <= clampedEndMs;
      cursorMs += INTERNAL_SPLIT_HOP_MS
    ) {
      const ev = scanner.evaluate(cursorMs, (s, e) => this.micRingBuffer.sliceByMs(s, e))
      if (ev && ev.type === 'flipped') {
        const prevSplitMs = flips.length > 0 ? flips[flips.length - 1].splitAtMs : event.startMs
        if (ev.splitAtMs > prevSplitMs) {
          flips.push(ev)
        }
      }
    }

    if (flips.length === 0) return false

    const turns: Array<{ speaker: Speaker; startMs: number; endMs: number }> = []
    let turnStartMs = event.startMs
    for (const flip of flips) {
      turns.push({ speaker: flip.from, startMs: turnStartMs, endMs: flip.splitAtMs })
      turnStartMs = flip.splitAtMs
    }
    turns.push({
      speaker: flips[flips.length - 1].to,
      startMs: turnStartMs,
      endMs: event.endMs
    })

    if (event.words && event.words.length > 0) {
      const buckets: AsrWordTiming[][] = turns.map(() => [])
      for (const word of event.words) {
        const midpointMs = (word.startMs + word.endMs) / 2
        let bucketIndex = turns.length - 1
        for (let i = 0; i < turns.length - 1; i += 1) {
          if (midpointMs <= turns[i].endMs) {
            bucketIndex = i
            break
          }
        }
        buckets[bucketIndex].push(word)
      }

      const resolvedTurns = turns
        .map((turn, idx) => {
          const words = buckets[idx]
          const turnText = joinWordTimings(words)
          if (!turnText || words.length === 0) return null
          return {
            speaker: turn.speaker,
            text: turnText,
            startMs: idx === 0 ? event.startMs : words[0].startMs,
            endMs:
              idx === turns.length - 1
                ? event.endMs
                : Math.max(words[0].startMs, words[words.length - 1].endMs)
          }
        })
        .filter((item): item is NonNullable<typeof item> => item !== null)

      if (resolvedTurns.length < 2) return false
      for (const turn of resolvedTurns) {
        this.persistAndEmitFinal('mic', turn.speaker, turn.text, turn.startMs, turn.endMs)
      }
      return true
    }

    const totalSpanMs = Math.max(1, event.endMs - event.startMs)
    const totalChars = text.length
    if (totalChars < turns.length * 2) return false

    const cutIndices: number[] = [0]
    const snapRadius = Math.max(4, Math.floor(totalChars * 0.2))
    for (let i = 0; i < turns.length - 1; i += 1) {
      const ratio = Math.max(0, Math.min(1, (turns[i].endMs - event.startMs) / totalSpanMs))
      const rawIndex = Math.round(ratio * totalChars)
      const prevCut = cutIndices[cutIndices.length - 1]
      const remainingTurns = turns.length - 1 - i
      const maxExclusive = totalChars - remainingTurns
      if (maxExclusive <= prevCut + 1) return false
      const snapped = snapCutIndexToClauseBoundary(
        text,
        rawIndex,
        prevCut,
        maxExclusive,
        snapRadius
      )
      cutIndices.push(snapped)
    }
    cutIndices.push(totalChars)

    const resolvedTurns = turns
      .map((turn, idx) => {
        const piece = stripLeadingSplitPunctuation(text.slice(cutIndices[idx], cutIndices[idx + 1]))
        if (!piece) return null
        return {
          speaker: turn.speaker,
          text: piece,
          startMs: turn.startMs,
          endMs: turn.endMs
        }
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)

    if (resolvedTurns.length < 2) return false
    for (const turn of resolvedTurns) {
      this.persistAndEmitFinal('mic', turn.speaker, turn.text, turn.startMs, turn.endMs)
    }
    return true
  }

  private handleSingleMicTranscript(event: AsrTranscriptCallbackEvent, text: string): void {
    if (!this.activeSessionId) return

    if (!event.isFinal) {
      if (!this.activeMicUtterance || this.activeMicUtterance.asrStartMs !== event.startMs) {
        this.activeMicUtterance = {
          asrStartMs: event.startMs,
          latestRawText: text,
          latestEndMs: event.endMs,
          latestWords: event.words,
          interimSnapshots: [{ endMs: event.endMs, rawText: text, words: event.words }],
          committedPrefixText: '',
          committedEndMs: event.startMs,
          committedCount: 0
        }
      } else {
        const utt = this.activeMicUtterance
        utt.latestRawText = text
        utt.latestEndMs = Math.max(utt.latestEndMs, event.endMs)
        utt.latestWords = event.words
        const lastSnap = utt.interimSnapshots[utt.interimSnapshots.length - 1]
        if (!lastSnap || lastSnap.rawText !== text || lastSnap.endMs !== event.endMs) {
          utt.interimSnapshots.push({ endMs: event.endMs, rawText: text, words: event.words })
          if (utt.interimSnapshots.length > MAX_INTERIM_SNAPSHOTS) {
            utt.interimSnapshots.shift()
          }
        }
      }

      const displayText = stripCommittedPrefix(text, this.activeMicUtterance.committedPrefixText)
      if (!displayText) return

      const liveSpeaker = this.isVoiceprintEnabled()
        ? (this.liveSpeakerTracker?.getCurrentSpeaker() ?? 'unknown')
        : 'unknown'
      this.emit({
        type: 'interim',
        sessionId: this.activeSessionId,
        channel: 'mic',
        speaker: liveSpeaker,
        text: displayText,
        startMs: this.activeMicUtterance.committedEndMs,
        endMs: event.endMs
      })
      return
    }

    if (
      this.activeMicUtterance &&
      this.activeMicUtterance.asrStartMs === event.startMs &&
      this.activeMicUtterance.committedCount > 0
    ) {
      const utt = this.activeMicUtterance
      this.activeMicUtterance = null

      const strippedTail = stripCommittedPrefix(text, utt.committedPrefixText)
      const tailWords = event.words?.filter((w) => w.endMs > utt.committedEndMs) ?? []
      const prefixMatched = strippedTail !== text.trim()
      const tailText =
        prefixMatched
          ? strippedTail
          : tailWords.length > 0
            ? joinWordTimings(tailWords)
            : strippedTail
      if (!tailText) return

      const tailStartMs = utt.committedEndMs
      const tailEndMs = Math.max(tailStartMs, event.endMs)
      let tailSpeaker = this.attributeMicRange(tailStartMs, tailEndMs, false)
      if (tailSpeaker === 'unknown') {
        tailSpeaker = this.liveSpeakerTracker?.getCurrentSpeaker() ?? 'unknown'
      }

      this.persistAndEmitFinal('mic', tailSpeaker, tailText, tailStartMs, tailEndMs)
      return
    }

    this.activeMicUtterance = null
    if (this.trySplitFinal(event, text)) {
      return
    }

    const speaker = this.attributeMicRange(event.startMs, event.endMs, true)
    this.persistAndEmitFinal('mic', speaker, text, event.startMs, event.endMs)
  }

  private handleTranscript(channel: AudioChannel, event: AsrTranscriptCallbackEvent): void {
    if (!this.active || !this.activeSessionId) return
    const text = event.text.trim()
    if (!text) return

    if (this.captureMode === 'mic' && channel === 'mic') {
      this.handleSingleMicTranscript(event, text)
      return
    }

    const speaker = resolveChannelSpeaker(this.captureMode, channel)

    if (!event.isFinal) {
      this.emit({
        type: 'interim',
        sessionId: this.activeSessionId,
        channel,
        speaker,
        text,
        startMs: event.startMs,
        endMs: event.endMs
      })
      return
    }

    const nowMs = this.deps.clock.now().getTime()
    if (this.captureMode === 'dual') {
      if (channel === 'system') {
        this.echoDedup.recordInterviewerSegment(text, nowMs)
      } else if (channel === 'mic' && this.echoDedup.isEcho(text, nowMs)) {
        return
      }
    }

    this.persistAndEmitFinal(channel, speaker, text, event.startMs, event.endMs)
  }

  private emit(event: TranscriptStreamEvent): void {
    for (const listener of this.listeners) {
      listener(event)
    }
  }
}
