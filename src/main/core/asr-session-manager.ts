import {
  DEFAULT_AUDIO_CAPTURE_STATUS,
  VOICEPRINT_MIN_SEGMENT_MS,
  resolveDesiredAudioChannels,
  type AudioCaptureStatus,
  type AudioChannel,
  type CaptureMode,
  type Speaker,
  type TranscriptSegment,
  type TranscriptStreamEvent
} from '@shared/domain'
import { EchoDeduplicator } from './echo-dedup'
import { LiveSpeakerTracker } from './live-speaker-tracker'
import { PcmRingBuffer } from './pcm-ring-buffer'
import type {
  AsrProviderPort,
  AsrResolvedConfig,
  AsrStreamSession,
  AsrTranscriptCallbackEvent,
  AsrWordTiming,
  Clock
} from './ports'
import type { SpeakerClassification } from './voiceprint-service'

const TAIL_ROUNDING_TOLERANCE_MS = 250
const SHORT_SEGMENT_INHERIT_MAX_STALE_MS = 2500
const FINAL_INTERNAL_SPLIT_MIN_SPAN_MS = 2400
const INTERNAL_SPLIT_WINDOW_MS = 1100
const INTERNAL_SPLIT_HOP_MS = 350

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
  attributeMicSegment?: (pcmSlice: Buffer, startMs: number, endMs: number) => Speaker
  classifyMicWindow?: (pcmSlice: Buffer, minDurationMs: number) => SpeakerClassification | null
  onSessionReset?: () => void
  clock: Clock
}

interface ActiveMicUtterance {
  asrStartMs: number
  latestRawText: string
  latestEndMs: number
  committedPrefixText: string
  committedEndMs: number
  committedCount: number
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
  private readonly liveSpeakerTracker: LiveSpeakerTracker | null

  private activeSessionId: string | null = null
  private captureMode: CaptureMode = 'dual'
  private transcribeMyVoice = false
  private active = false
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
      connectedChannels: Array.from(this.activeStreams.keys())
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
    for (const [channel, stream] of Array.from(this.activeStreams.entries())) {
      if (!desired.has(channel)) {
        this.activeStreams.delete(channel)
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
      if (!this.activeStreams.has(channel)) {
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
      if (this.captureMode === 'mic') {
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

  private async openChannel(
    provider: AsrProviderPort,
    config: AsrResolvedConfig,
    channel: AudioChannel
  ): Promise<void> {
    const stream = await provider.openStream(config, channel, {
      onTranscript: (ev) => this.handleTranscript(channel, ev),
      onError: (message) => {
        this.emit({
          type: 'error',
          sessionId: this.activeSessionId,
          channel,
          message
        })
      }
    })
    this.activeStreams.set(channel, stream)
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

    const remaining = stripCommittedPrefix(
      this.activeMicUtterance.latestRawText,
      this.activeMicUtterance.committedPrefixText
    )
    if (!remaining) return

    const startMs = this.activeMicUtterance.committedEndMs
    const endMs = Math.max(startMs, trackerEvent.splitAtMs)
    this.persistAndEmitFinal('mic', trackerEvent.from, remaining, startMs, endMs)

    this.activeMicUtterance.committedPrefixText = this.activeMicUtterance.latestRawText
    this.activeMicUtterance.committedEndMs = endMs
    this.activeMicUtterance.committedCount += 1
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

  private trySplitFinalWithWords(event: AsrTranscriptCallbackEvent): boolean {
    if (!this.deps.classifyMicWindow || !event.words?.length) return false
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

    let flipEvent: { from: Speaker; to: Speaker; splitAtMs: number } | null = null
    for (
      let cursorMs = event.startMs + INTERNAL_SPLIT_WINDOW_MS;
      cursorMs <= clampedEndMs;
      cursorMs += INTERNAL_SPLIT_HOP_MS
    ) {
      const ev = scanner.evaluate(cursorMs, (s, e) => this.micRingBuffer.sliceByMs(s, e))
      if (ev && ev.type === 'flipped') {
        flipEvent = ev
        break
      }
    }

    if (!flipEvent) return false

    const leftWords: AsrWordTiming[] = []
    const rightWords: AsrWordTiming[] = []
    for (const word of event.words) {
      const midpointMs = (word.startMs + word.endMs) / 2
      if (midpointMs <= flipEvent.splitAtMs) {
        leftWords.push(word)
      } else {
        rightWords.push(word)
      }
    }

    const leftText = joinWordTimings(leftWords)
    const rightText = joinWordTimings(rightWords)
    if (!leftText || !rightText) return false

    const leftEndMs = Math.max(event.startMs, leftWords[leftWords.length - 1].endMs)
    const rightStartMs = rightWords[0].startMs
    this.persistAndEmitFinal('mic', flipEvent.from, leftText, event.startMs, leftEndMs)
    this.persistAndEmitFinal('mic', flipEvent.to, rightText, rightStartMs, event.endMs)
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
          committedPrefixText: '',
          committedEndMs: event.startMs,
          committedCount: 0
        }
      } else {
        this.activeMicUtterance.latestRawText = text
        this.activeMicUtterance.latestEndMs = Math.max(this.activeMicUtterance.latestEndMs, event.endMs)
      }

      const displayText = stripCommittedPrefix(text, this.activeMicUtterance.committedPrefixText)
      if (!displayText) return

      const liveSpeaker = this.liveSpeakerTracker?.getCurrentSpeaker() ?? 'unknown'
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
    if (this.trySplitFinalWithWords(event)) {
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
