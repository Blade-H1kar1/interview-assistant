import {
  DEFAULT_AUDIO_CAPTURE_STATUS,
  resolveDesiredAudioChannels,
  type AudioCaptureStatus,
  type AudioChannel,
  type CaptureMode,
  type Speaker,
  type TranscriptSegment,
  type TranscriptStreamEvent
} from '@shared/domain'
import { EchoDeduplicator } from './echo-dedup'
import { AdaptiveEchoGate, computePcmRms } from './echo-gate'
import { PcmRingBuffer } from './pcm-ring-buffer'
import type {
  AsrProviderPort,
  AsrResolvedConfig,
  AsrStreamSession,
  AsrTranscriptCallbackEvent,
  Clock,
  TimerHandle
} from './ports'
import {
  resolveVoiceprintFallbackSpeaker,
  type VoiceprintScoreResult
} from './voiceprint-service'

const TAIL_ROUNDING_TOLERANCE_MS = 250
const SYSTEM_SPEECH_ACTIVE_RMS = 0.008
const MIC_SPEECH_ACTIVE_RMS = 0.012
const STALE_INTERIM_CLEAR_MS = 6_000
const RECONNECT_BACKOFF_MS = [1_000, 2_000, 4_000, 8_000, 15_000] as const
const RECONNECT_EXHAUSTED_MESSAGE = '语音识别连接已断开，自动重连失败，请重新开始监听'

export interface PersistTranscriptInput {
  sessionId: string
  speaker: Speaker
  text: string
  startMs: number
  endMs: number
}

export interface PersistedSegmentNotification {
  sessionId: string
  channel: AudioChannel
  segment: TranscriptSegment
  needsSpeaker: boolean
  voiceprintScore?: VoiceprintScoreResult
}

export interface AsrSessionManagerDeps {
  getAsrProvider: () => AsrProviderPort | undefined
  resolveAsrConfig: () => AsrResolvedConfig
  persistFinalSegment: (input: PersistTranscriptInput) => TranscriptSegment
  retractMicSegment?: (sessionId: string, segmentId: string) => void
  onSegmentPersisted?: (info: PersistedSegmentNotification) => void
  scoreMicSegment?: (pcmSlice: Buffer) => VoiceprintScoreResult
  isVoiceprintReady?: () => boolean
  canUseAiSpeakerAttribution?: () => boolean
  onChannelSpeechActivity?: (channel: AudioChannel, isActive: boolean, nowMs: number) => void
  clock: Clock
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
  private readonly echoGate = new AdaptiveEchoGate()
  private readonly echoDedup = new EchoDeduplicator({
    windowMs: 8_000,
    micRetractWindowMs: 5_000,
    similarityThreshold: 0.65
  })
  private readonly activeStreams = new Map<AudioChannel, AsrStreamSession>()
  private readonly channelTokens = new Map<AudioChannel, number>()
  private readonly reconnectingChannels = new Set<AudioChannel>()
  private readonly reconnectTimers = new Map<AudioChannel, TimerHandle>()
  private readonly interimStaleTimers = new Map<AudioChannel, TimerHandle>()

  private activeSessionId: string | null = null
  private captureMode: CaptureMode = 'dual'
  private transcribeMyVoice = false
  private active = false
  private nextStreamToken = 0
  private micStreamBaseMs = 0
  private micKeepaliveOffsetMs = 0

  constructor(deps: AsrSessionManagerDeps) {
    this.deps = deps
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
    this.echoGate.reset()
    this.echoDedup.clear()
    this.micStreamBaseMs = 0
    this.micKeepaliveOffsetMs = 0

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

    const modeChanged = this.captureMode !== captureMode
    this.captureMode = captureMode
    this.transcribeMyVoice = transcribeMyVoice
    if (modeChanged) {
      this.echoGate.reset()
      this.echoDedup.clear()
    }
    const desired = new Set(resolveDesiredAudioChannels(captureMode, transcribeMyVoice))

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
        await stream.stop().catch(() => {})
      }
    }

    const config = this.deps.resolveAsrConfig()
    for (const channel of desired) {
      if (!this.activeStreams.has(channel) && !this.reconnectingChannels.has(channel)) {
        if (channel === 'mic') {
          this.micRingBuffer.clear()
          this.micStreamBaseMs = 0
          this.micKeepaliveOffsetMs = 0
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
    this.clearAllInterimStaleTimers()
    this.channelTokens.clear()
    const streams = Array.from(this.activeStreams.values())
    this.activeStreams.clear()

    this.active = false
    this.activeSessionId = null
    this.echoGate.reset()
    this.echoDedup.clear()
    this.micStreamBaseMs = 0
    this.micKeepaliveOffsetMs = 0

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

    const nowMs = this.deps.clock.now().getTime()
    let outgoingChunk = chunk

    if (channel === 'mic') {
      this.micRingBuffer.append(chunk)
    }

    if (this.captureMode === 'dual') {
      if (channel === 'system') {
        const sysRms = this.echoGate.onSystemPcm(chunk, nowMs)
        this.deps.onChannelSpeechActivity?.('system', sysRms >= SYSTEM_SPEECH_ACTIVE_RMS, nowMs)
      } else if (channel === 'mic') {
        if (this.activeStreams.has('system')) {
          const gateResult = this.echoGate.processMicPcm(chunk, nowMs)
          outgoingChunk = gateResult.pcm
          this.deps.onChannelSpeechActivity?.(
            'mic',
            !gateResult.muted && gateResult.micRms >= MIC_SPEECH_ACTIVE_RMS,
            nowMs
          )
        } else {
          const micRms = computePcmRms(chunk)
          this.deps.onChannelSpeechActivity?.('mic', micRms >= MIC_SPEECH_ACTIVE_RMS, nowMs)
        }
      }
    } else if (channel === 'mic') {
      const micRms = computePcmRms(chunk)
      this.deps.onChannelSpeechActivity?.('mic', micRms >= MIC_SPEECH_ACTIVE_RMS, nowMs)
    }

    const stream = this.activeStreams.get(channel)
    if (stream) {
      stream.sendPcm(outgoingChunk)
    }
  }

  sliceMicPcmBuffer(startMs: number, endMs: number): Buffer {
    return this.micRingBuffer.sliceByMs(startMs, endMs)
  }

  scoreRecentMicVoiceprint(windowMs = 1600): VoiceprintScoreResult | null {
    if (!this.deps.isVoiceprintReady?.() || !this.deps.scoreMicSegment) {
      return null
    }
    const range = this.micRingBuffer.getAvailableRangeMs()
    if (range.endMs <= range.startMs) return null
    const sliceStart = Math.max(range.startMs, range.endMs - windowMs)
    const pcmSlice = this.micRingBuffer.sliceByMs(sliceStart, range.endMs)
    if (pcmSlice.length === 0) return null
    return this.deps.scoreMicSegment(pcmSlice)
  }

  getActiveSessionId(): string | null {
    return this.active ? this.activeSessionId : null
  }

  emitSegmentUpdated(
    sessionId: string,
    segmentId: string,
    patch: { speaker?: Speaker; text?: string }
  ): void {
    if (patch.speaker === undefined && patch.text === undefined) return
    this.emit({
      type: 'segmentUpdated',
      sessionId,
      segmentId,
      ...(patch.speaker !== undefined ? { speaker: patch.speaker } : {}),
      ...(patch.text !== undefined ? { text: patch.text } : {})
    })
  }

  emitSegmentRemoved(sessionId: string, segmentId: string): void {
    this.emit({
      type: 'segmentRemoved',
      sessionId,
      segmentId
    })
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

  private clearInterimStaleTimer(channel: AudioChannel): void {
    const timer = this.interimStaleTimers.get(channel)
    if (timer) {
      timer.cancel()
      this.interimStaleTimers.delete(channel)
    }
  }

  private clearAllInterimStaleTimers(): void {
    for (const timer of this.interimStaleTimers.values()) {
      timer.cancel()
    }
    this.interimStaleTimers.clear()
  }

  private armInterimStaleTimer(sessionId: string, channel: AudioChannel): void {
    this.clearInterimStaleTimer(channel)
    const timer = this.scheduleTimer(() => {
      this.interimStaleTimers.delete(channel)
      if (!this.active || this.activeSessionId !== sessionId) return
      if (channel === 'system') {
        this.echoDedup.clearSystemInterim()
      }
      this.emit({
        type: 'interimCleared',
        sessionId,
        channel
      })
    }, STALE_INTERIM_CLEAR_MS)
    this.interimStaleTimers.set(channel, timer)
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
      },
      onKeepaliveSent: (durationMs) => {
        if (!this.active || this.channelTokens.get(channel) !== token) return
        if (channel === 'mic' && durationMs > 0) {
          this.micKeepaliveOffsetMs += durationMs
        }
      }
    })

    if (!this.active || this.channelTokens.get(channel) !== token) {
      await stream.stop().catch(() => {})
      return false
    }

    if (channel === 'mic') {
      this.micStreamBaseMs = this.micRingBuffer.getTotalDurationMs()
      this.micKeepaliveOffsetMs = 0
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

  private sliceMicForAsrRange(asrStartMs: number, asrEndMs: number): Buffer {
    const bufStartMs = Math.max(0, this.micStreamBaseMs + asrStartMs - this.micKeepaliveOffsetMs)
    const bufEndMs = Math.max(
      bufStartMs,
      this.micStreamBaseMs + asrEndMs - this.micKeepaliveOffsetMs
    )
    if (bufEndMs <= bufStartMs) {
      return Buffer.alloc(0)
    }

    const range = this.micRingBuffer.getAvailableRangeMs()
    if (bufStartMs < range.startMs || bufEndMs > range.endMs + TAIL_ROUNDING_TOLERANCE_MS) {
      return Buffer.alloc(0)
    }

    return this.micRingBuffer.sliceByMs(bufStartMs, Math.min(bufEndMs, range.endMs))
  }

  private persistAndEmitFinal(
    channel: AudioChannel,
    speaker: Speaker,
    text: string,
    startMs: number,
    endMs: number
  ): TranscriptSegment | null {
    if (!this.activeSessionId) return null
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

    return segment
  }

  private handleSingleMicTranscript(event: AsrTranscriptCallbackEvent, text: string): void {
    if (!this.activeSessionId) return

    if (!event.isFinal) {
      this.armInterimStaleTimer(this.activeSessionId, 'mic')
      this.emit({
        type: 'interim',
        sessionId: this.activeSessionId,
        channel: 'mic',
        speaker: 'unknown',
        text,
        startMs: event.startMs,
        endMs: event.endMs
      })
      return
    }
    this.clearInterimStaleTimer('mic')

    const pcmSlice = this.sliceMicForAsrRange(event.startMs, event.endMs)
    const score: VoiceprintScoreResult = this.deps.scoreMicSegment
      ? this.deps.scoreMicSegment(pcmSlice)
      : { similarity: null, threshold: null, activeSpeechMs: 0, decision: 'uncertain' }

    let initialSpeaker: Speaker
    let needsSpeaker = false
    if (score.decision === 'me' || score.decision === 'interviewer') {
      initialSpeaker = score.decision
    } else if (this.deps.canUseAiSpeakerAttribution?.()) {
      initialSpeaker = 'unknown'
      needsSpeaker = true
    } else {
      initialSpeaker = resolveVoiceprintFallbackSpeaker(score)
    }

    const segment = this.persistAndEmitFinal(
      'mic',
      initialSpeaker,
      text,
      event.startMs,
      event.endMs
    )
    if (segment) {
      this.deps.onSegmentPersisted?.({
        sessionId: this.activeSessionId,
        channel: 'mic',
        segment,
        needsSpeaker,
        voiceprintScore: score
      })
    }
  }

  private handleTranscript(channel: AudioChannel, event: AsrTranscriptCallbackEvent): void {
    if (!this.active || !this.activeSessionId) return
    const text = event.text.trim()
    if (!text) {
      if (event.isFinal) {
        this.clearInterimStaleTimer(channel)
        if (channel === 'system') {
          this.echoDedup.clearSystemInterim()
        }
        this.emit({
          type: 'interimCleared',
          sessionId: this.activeSessionId,
          channel
        })
      }
      return
    }

    if (this.captureMode === 'mic' && channel === 'mic') {
      this.handleSingleMicTranscript(event, text)
      return
    }

    const speaker = resolveChannelSpeaker(this.captureMode, channel)
    const nowMs = this.deps.clock.now().getTime()

    if (!event.isFinal) {
      if (this.captureMode === 'dual') {
        if (channel === 'system') {
          this.echoDedup.updateSystemInterim(text, nowMs)
        } else if (
          channel === 'mic' &&
          (this.echoGate.isSuppressingSpeakerEcho(nowMs) ||
            this.echoDedup.shouldSuppressMicInterim(text, nowMs))
        ) {
          this.clearInterimStaleTimer('mic')
          this.emit({
            type: 'interimCleared',
            sessionId: this.activeSessionId,
            channel: 'mic'
          })
          return
        }
      }
      this.armInterimStaleTimer(this.activeSessionId, channel)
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

    this.clearInterimStaleTimer(channel)

    if (this.captureMode === 'dual') {
      if (channel === 'mic') {
        if (this.echoDedup.isEcho(text, nowMs)) {
          this.emit({
            type: 'interimCleared',
            sessionId: this.activeSessionId,
            channel: 'mic'
          })
          return
        }
        const segment = this.persistAndEmitFinal(channel, speaker, text, event.startMs, event.endMs)
        if (!segment) return

        let highConfidenceMe = false
        if (this.deps.isVoiceprintReady?.() && this.deps.scoreMicSegment) {
          const pcmSlice = this.sliceMicForAsrRange(event.startMs, event.endMs)
          highConfidenceMe = this.deps.scoreMicSegment(pcmSlice).decision === 'me'
        }
        this.echoDedup.recordMicSegment(segment.id, text, nowMs, highConfidenceMe)
        this.deps.onSegmentPersisted?.({
          sessionId: this.activeSessionId,
          channel,
          segment,
          needsSpeaker: false
        })
        return
      }

      if (channel === 'system') {
        const segment = this.persistAndEmitFinal(channel, speaker, text, event.startMs, event.endMs)
        if (segment) {
          this.deps.onSegmentPersisted?.({
            sessionId: this.activeSessionId,
            channel,
            segment,
            needsSpeaker: false
          })
        }
        const retractedIds = this.echoDedup.recordInterviewerFinalAndFindRetractions(text, nowMs)
        for (const retractedId of retractedIds) {
          this.deps.retractMicSegment?.(this.activeSessionId, retractedId)
          this.emitSegmentRemoved(this.activeSessionId, retractedId)
        }
        return
      }
    }

    const segment = this.persistAndEmitFinal(channel, speaker, text, event.startMs, event.endMs)
    if (segment) {
      this.deps.onSegmentPersisted?.({
        sessionId: this.activeSessionId,
        channel,
        segment,
        needsSpeaker: false
      })
    }
  }

  private emit(event: TranscriptStreamEvent): void {
    for (const listener of this.listeners) {
      listener(event)
    }
  }
}
