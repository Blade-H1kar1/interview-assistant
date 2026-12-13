import { reviewFollowup, type Followup } from './voiceprint-followup'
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
  PipelineTraceEvent,
  TimerHandle
} from './ports'
import {
  resolveVoiceprintFallbackSpeaker,
  type VoiceprintScoreResult
} from './voiceprint-service'

const PCM_BYTES_PER_MS = 32
const PCM_SAMPLES_PER_MS = 16
const MAX_BACKLOG_MS = 2_000

interface SampleProgress {
  baseSeq: number
  baseWallMs: number
  latestEndSamples: number
}

interface AudioBacklog {
  data: Buffer
  since: number
  timer?: TimerHandle
}

interface StreamTime {
  baseline: 'gap' | { origin: number; micBaseMs: number }
  sentMs: number
  silence: { start: number; duration: number }[]
}

export function adjustTranscriptTime(
  event: AsrTranscriptCallbackEvent,
  silence: StreamTime['silence']
): AsrTranscriptCallbackEvent {
  if (!silence.length) return event
  const audioTime = (ms: number): number => ms - silence.reduce((total, gap) =>
    total + Math.min(gap.duration, Math.max(0, ms - gap.start)), 0)
  const adjust = <T extends { startMs: number; endMs: number }>(range: T): T => ({
    ...range, startMs: audioTime(range.startMs), endMs: audioTime(range.endMs)
  })
  const adjusted = adjust(event)
  if (event.words) adjusted.words = event.words.map(adjust)
  return adjusted
}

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
  scoreMicSegment?: (pcmSlice: Buffer) => Promise<VoiceprintScoreResult>
  resetVoiceprint?: () => void
  warmVoiceprint?: () => void
  needsKeywordScore?: (text: string) => boolean
  isVoiceprintReady?: () => boolean
  canUseAiSpeakerAttribution?: () => boolean
  onChannelSpeechActivity?: (channel: AudioChannel, isActive: boolean, nowMs: number) => void
  onTrace?: (event: PipelineTraceEvent) => void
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
  private readonly listeners = new Set<(event: TranscriptStreamEvent, followup?: Followup) => void>()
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
  private readonly recentFinals = new Set<string>()
  private readonly streamTimes = new Map<AudioChannel, StreamTime>()
  private readonly backlogs = new Map<AudioChannel, AudioBacklog>()
  private readonly sampleProgress = new Map<AudioChannel, SampleProgress>()

  constructor(deps: AsrSessionManagerDeps) {
    this.deps = deps
  }

  onEvent(listener: (event: TranscriptStreamEvent, followup?: Followup) => void): () => void {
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
    if (this.deps.isVoiceprintReady?.()) this.deps.warmVoiceprint?.()
    this.micRingBuffer.clear()
    this.sampleProgress.clear()
    this.echoGate.reset()
    this.echoDedup.clear()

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
      this.resetScoring()
      this.echoGate.reset()
      this.echoDedup.clear()
      for (const queue of this.backlogs.values()) queue.timer?.cancel()
      this.backlogs.clear()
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
    this.resetScoring()
    this.cancelAllReconnects()
    this.clearAllInterimStaleTimers()
    this.streamTimes.clear()
    this.sampleProgress.clear()
    for (const queue of this.backlogs.values()) queue.timer?.cancel()
    this.backlogs.clear()
    this.channelTokens.clear()
    this.recentFinals.clear()
    const streams = Array.from(this.activeStreams.values())
    this.activeStreams.clear()

    this.active = false
    this.activeSessionId = null
    this.echoGate.reset()
    this.echoDedup.clear()

    const status = this.getStatus()
    this.emit({ type: 'status', status })
    await Promise.all(streams.map((stream) => stream.stop().catch(() => {})))
    return status
  }

  private anchorSampleProgress(
    channel: AudioChannel,
    sampleSeq: number,
    chunkSamples: number,
    wallNowMs: number
  ): { frameTimeMs: number; gapBytes: number; drop: boolean } {
    const chunkMs = Math.floor(chunkSamples / PCM_SAMPLES_PER_MS)
    this.sampleProgress.set(channel, {
      baseSeq: sampleSeq,
      baseWallMs: wallNowMs - chunkMs,
      latestEndSamples: sampleSeq + chunkSamples
    })
    return { frameTimeMs: wallNowMs, gapBytes: 0, drop: false }
  }

  private resolveFrameTime(
    channel: AudioChannel,
    chunkBytes: number,
    wallNowMs: number,
    sampleSeq?: number
  ): { frameTimeMs: number; gapBytes: number; drop: boolean } {
    if (typeof sampleSeq !== 'number' || !Number.isFinite(sampleSeq) || sampleSeq < 0) {
      return { frameTimeMs: wallNowMs, gapBytes: 0, drop: false }
    }
    const chunkSamples = Math.floor(chunkBytes / 2)
    const prev = this.sampleProgress.get(channel)
    if (!prev || sampleSeq < prev.baseSeq) {
      return this.anchorSampleProgress(channel, sampleSeq, chunkSamples, wallNowMs)
    }
    if (sampleSeq + chunkSamples <= prev.latestEndSamples) {
      return { frameTimeMs: this.getChannelTimeMs(channel), gapBytes: 0, drop: true }
    }
    const gapSamples = Math.max(0, sampleSeq - prev.latestEndSamples)
    if (gapSamples > MAX_BACKLOG_MS * PCM_SAMPLES_PER_MS) {
      return this.anchorSampleProgress(channel, sampleSeq, chunkSamples, wallNowMs)
    }
    prev.latestEndSamples = Math.max(prev.latestEndSamples, sampleSeq + chunkSamples)
    return { frameTimeMs: this.getChannelTimeMs(channel), gapBytes: gapSamples * 2, drop: false }
  }

  private getChannelTimeMs(channel: AudioChannel): number {
    const progress = this.sampleProgress.get(channel)
    if (!progress) return this.deps.clock.now().getTime()
    return (
      progress.baseWallMs +
      Math.floor((progress.latestEndSamples - progress.baseSeq) / PCM_SAMPLES_PER_MS)
    )
  }

  pushPcm(channel: AudioChannel, pcmData: Uint8Array | Buffer, sampleSeq?: number): void {
    if (!this.active || pcmData.length === 0) return

    const chunk = Buffer.isBuffer(pcmData)
      ? pcmData
      : Buffer.from(pcmData.buffer, pcmData.byteOffset, pcmData.byteLength)

    const wallNowMs = this.deps.clock.now().getTime()
    const { frameTimeMs: nowMs, gapBytes, drop } = this.resolveFrameTime(
      channel,
      chunk.length,
      wallNowMs,
      sampleSeq
    )
    if (drop) return

    const alignedChunk = gapBytes > 0 ? Buffer.concat([Buffer.alloc(gapBytes), chunk]) : chunk
    let outgoingChunk = alignedChunk

    if (channel === 'mic') {
      this.micRingBuffer.append(alignedChunk)
    }

    if (this.captureMode === 'dual') {
      if (channel === 'system') {
        const sysRms = this.echoGate.onSystemPcm(alignedChunk, nowMs)
        this.deps.onChannelSpeechActivity?.('system', sysRms >= SYSTEM_SPEECH_ACTIVE_RMS, nowMs)
      } else if (channel === 'mic') {
        const gateResult = this.echoGate.processMicPcm(alignedChunk, nowMs)
        outgoingChunk = gateResult.pcm
        this.deps.onChannelSpeechActivity?.(
          'mic',
          !gateResult.muted && gateResult.micRms >= MIC_SPEECH_ACTIVE_RMS,
          nowMs
        )
      }
    } else if (channel === 'mic') {
      const micRms = computePcmRms(alignedChunk)
      this.deps.onChannelSpeechActivity?.('mic', micRms >= MIC_SPEECH_ACTIVE_RMS, nowMs)
    }

    const stream = this.activeStreams.get(channel)
    if (this.backlogs.has(channel) || this.reconnectingChannels.has(channel)) {
      this.bufferUnsent(channel, outgoingChunk, nowMs)
    } else if (stream) {
      this.sendAudio(channel, stream, outgoingChunk)
    }
  }

  private sendAudio(channel: AudioChannel, stream: AsrStreamSession, chunk: Buffer): void {
    stream.sendPcm(chunk)
    const time = this.streamTimes.get(channel)
    if (time) time.sentMs += chunk.length / PCM_BYTES_PER_MS
  }

  private bufferUnsent(channel: AudioChannel, chunk: Buffer, now: number): void {
    const queue = this.backlogs.get(channel) ?? { data: Buffer.alloc(0), since: now }
    if (queue.data.length + chunk.length > MAX_BACKLOG_MS * PCM_BYTES_PER_MS) {
      this.dropBacklog(channel)
      return
    }
    queue.data = Buffer.concat([queue.data, chunk])
    this.backlogs.set(channel, queue)
  }

  private dropBacklog(channel: AudioChannel): void {
    this.backlogs.get(channel)?.timer?.cancel()
    this.backlogs.delete(channel)
    const time = this.streamTimes.get(channel)
    if (time) time.baseline = 'gap'
    const stream = this.activeStreams.get(channel)
    if (stream) {
      // Keep the token for trailing finals until openChannel installs the next stream.
      this.activeStreams.delete(channel)
      this.reconnectingChannels.add(channel)
      void stream.stop().catch(() => {})
      this.scheduleReconnect(channel, 1, '补发音频超出缓冲上限')
    }
    this.emit({ type: 'error', sessionId: this.activeSessionId, channel,
      message: '断线期间部分语音未能恢复，转写可能有缺口' })
  }

  private replayAudio(channel: AudioChannel, frameMs: number): void {
    const queue = this.backlogs.get(channel)
    const stream = this.activeStreams.get(channel)
    if (!queue || !stream) return
    if (!queue.data.length) {
      this.backlogs.delete(channel)
      return
    }
    const frame = queue.data.subarray(0, frameMs * PCM_BYTES_PER_MS)
    queue.data = queue.data.subarray(frame.length)
    this.sendAudio(channel, stream, frame)
    queue.timer = this.scheduleTimer(() => this.replayAudio(channel, frameMs), frame.length / PCM_BYTES_PER_MS)
  }

  sliceMicPcmBuffer(startMs: number, endMs: number): Buffer {
    return this.micRingBuffer.sliceByMs(startMs, endMs)
  }

  private generation = 0
  private pending?: Promise<void>
  private recentScore: VoiceprintScoreResult | null = null

  private resetScoring() {
    this.generation++
    this.pending = undefined
    this.recentScore = null
    this.deps.resetVoiceprint?.()
  }

  async drainVoiceprint() {
    while (this.pending) await this.pending
  }

  private inOrder<T>(job: Promise<T>, apply: (result: T) => void) {
    const generation = this.generation
    const task = Promise.all([this.pending, job]).then(([, result]) => {
      if (generation === this.generation) apply(result)
    }).catch(error => {
      if (generation === this.generation && this.activeSessionId) {
        this.emit({ type: 'error', channel: 'mic', sessionId: this.activeSessionId, message: String(error) })
      }
    }).finally(() => {
      if (this.pending === task) this.pending = undefined
    })
    this.pending = task
  }

  scoreRecentMicVoiceprint() { return this.recentScore }

  private scoreRecent(windowMs = 1600): Promise<VoiceprintScoreResult> | null {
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
    patch: { speaker?: Speaker; text?: string; rawText?: string }
  ): void {
    if (patch.speaker === undefined && patch.text === undefined) return
    this.emit({
      type: 'segmentUpdated',
      sessionId,
      segmentId,
      ...(patch.speaker !== undefined ? { speaker: patch.speaker } : {}),
      ...(patch.text !== undefined ? { text: patch.text, rawText: patch.rawText } : {})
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
    this.backlogs.get(channel)?.timer?.cancel()
    this.backlogs.delete(channel)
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

    const time: StreamTime = { baseline: 'gap', sentMs: 0, silence: [] }
    this.streamTimes.set(channel, time)
    const stream = await provider.openStream(config, channel, {
      onTranscript: (ev) => {
        if (!this.active || this.channelTokens.get(channel) !== token) return
        this.handleTranscript(channel, adjustTranscriptTime(ev, time.silence))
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
        if (durationMs <= 0) return
        const last = time.silence.at(-1)
        if (last && last.start + last.duration === time.sentMs) last.duration += durationMs
        else time.silence.push({ start: time.sentMs, duration: durationMs })
        time.sentMs += durationMs
      }
    })

    if (!this.active || this.channelTokens.get(channel) !== token) {
      await stream.stop().catch(() => {})
      return false
    }

    const backlog = this.backlogs.get(channel)
    const now = this.getChannelTimeMs(channel)
    if (backlog && now - backlog.since > MAX_BACKLOG_MS) this.dropBacklog(channel)
    const bufferedMs = (this.backlogs.get(channel)?.data.length ?? 0) / PCM_BYTES_PER_MS
    time.baseline = {
      origin: now - bufferedMs,
      micBaseMs: channel === 'mic' ? this.micRingBuffer.getTotalDurationMs() - bufferedMs : 0
    }

    this.activeStreams.set(channel, stream)
    this.replayAudio(channel, config.provider === 'tencent' ? 40 : 100)
    return true
  }

  private handleUnexpectedClose(channel: AudioChannel, token: number, reason?: string): void {
    if (!this.active || !this.activeSessionId) return
    if (this.channelTokens.get(channel) !== token) return

    this.activeStreams.delete(channel)
    this.channelTokens.delete(channel)
    const queue = this.backlogs.get(channel)
    if (queue) {
      queue.timer?.cancel()
      queue.since = this.getChannelTimeMs(channel) - queue.data.length / PCM_BYTES_PER_MS
    }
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
      this.cancelReconnect(channel)
      this.emit({ type: 'status', status: this.getStatus() })
      return
    }

    const sessionId = this.activeSessionId
    const provider = this.deps.getAsrProvider()
    if (!provider) {
      this.cancelReconnect(channel)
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
        this.cancelReconnect(channel)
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

  private sliceMicForAsrRange(asrStartMs: number, asrEndMs: number): Buffer | undefined {
    const baseline = this.streamTimes.get('mic')?.baseline
    if (!baseline || baseline === 'gap') return undefined
    const bufStartMs = Math.max(0, baseline.micBaseMs + asrStartMs)
    const bufEndMs = Math.max(bufStartMs, baseline.micBaseMs + asrEndMs)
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
    endMs: number,
    followup?: Followup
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
    }, followup)

    return segment
  }

  private handleSingleMicTranscript(event: AsrTranscriptCallbackEvent, text: string): void {
    if (!this.activeSessionId) return

    if (!event.isFinal) {
      const keyword = this.deps.needsKeywordScore?.(text) && this.scoreRecent()
      if (keyword) {
        this.inOrder(keyword, score => {
          this.recentScore = score
          this.emitMicInterim(event, text)
        })
      } else if (this.pending) {
        this.inOrder(Promise.resolve(), () => this.emitMicInterim(event, text))
      } else this.emitMicInterim(event, text)
      return
    }
    this.clearInterimStaleTimer('mic')
    const pcm = this.sliceMicForAsrRange(event.startMs, event.endMs)
    const fallback: VoiceprintScoreResult = {
      similarity: null, threshold: null, activeSpeechMs: 0, decision: 'uncertain'
    }
    const score = pcm?.length && this.deps.isVoiceprintReady?.() && this.deps.scoreMicSegment?.(pcm)
    if (!score && !this.pending) {
      this.recentScore = null
      return this.finishSingle(event, text, fallback)
    }
    const generation = this.generation
    const result = Promise.resolve(score || fallback).then(async value => {
      const hint = generation === this.generation && value.decision === 'uncertain' && value.similarity !== null
        ? await this.scoreRecent() : null
      const followup = generation === this.generation && value.decision === 'me' && pcm && this.deps.scoreMicSegment
        ? await reviewFollowup(event, pcm, this.deps.scoreMicSegment, trace => {
            if (generation === this.generation) this.deps.onTrace?.(trace)
          }) : undefined
      return { value, hint, followup }
    })
    this.inOrder(result, ({ value, hint, followup }) => {
      this.recentScore = hint
      this.finishSingle(event, text, value, followup)
    })
  }

  private emitMicInterim(event: AsrTranscriptCallbackEvent, text: string) {
    if (!this.activeSessionId) return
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
  }

  private finishSingle(event: AsrTranscriptCallbackEvent, text: string, score: VoiceprintScoreResult, followup?: Followup) {
    if (!this.activeSessionId) return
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
      event.endMs,
      followup
    )
    this.deps.onTrace?.({
      stage: 'voiceprint',
      action: 'classify',
      reason: score.decision,
      channel: 'mic',
      speaker: initialSpeaker,
      text,
      detail: {
        segmentId: segment?.id,
        similarity: score.similarity,
        threshold: score.threshold,
        activeSpeechMs: score.activeSpeechMs,
        needsSpeaker
      }
    })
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

    if (event.isFinal && event.endMs > event.startMs) {
      const key = JSON.stringify([this.channelTokens.get(channel), event.startMs, event.endMs, text])
      if (this.recentFinals.has(key)) {
        this.clearInterimStaleTimer(channel)
        if (channel === 'system') this.echoDedup.clearSystemInterim()
        this.emit({ type: 'interimCleared', sessionId: this.activeSessionId, channel })
        return
      }
      this.recentFinals.add(key)
      if (this.recentFinals.size > 128) this.recentFinals.delete(this.recentFinals.values().next().value!)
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
        } else if (channel === 'mic') {
          const gateMuted = this.echoGate.isSuppressingSpeakerEcho(nowMs)
          const dedupMuted = !gateMuted && this.echoGate.hasSpeakerEchoRisk(nowMs) &&
            this.echoDedup.shouldSuppressMicInterim(text, nowMs)
          if (gateMuted || dedupMuted) {
            this.deps.onTrace?.({
              stage: 'echo',
              action: 'drop_interim',
              reason: gateMuted ? 'echo_gate_active' : 'echo_dedup_interim',
              channel: 'mic',
              speaker,
              text
            })
            this.clearInterimStaleTimer('mic')
            this.emit({
              type: 'interimCleared',
              sessionId: this.activeSessionId,
              channel: 'mic'
            })
            return
          }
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

    const baseline = this.streamTimes.get(channel)?.baseline
    if (this.captureMode === 'dual' && baseline && baseline !== 'gap') {
      const { origin } = baseline
      const range = { startMs: origin + event.startMs, endMs: origin + event.endMs }
      if (channel === 'mic') {
        const pcmSlice = this.deps.isVoiceprintReady?.()
          ? this.sliceMicForAsrRange(event.startMs, event.endMs)
          : undefined
        const finish = (decision?: VoiceprintScoreResult['decision']) => {
          if (!this.activeSessionId) return
          const highConfidenceMe = decision === 'me'
          if (!highConfidenceMe && this.echoDedup.isEcho(text, nowMs, range)) {
            this.deps.onTrace?.({
              stage: 'echo',
              action: 'drop_final',
              reason: 'echo_dedup_final',
              channel: 'mic',
              speaker,
              text,
              detail: { voiceprintDecision: decision ?? 'none' }
            })
            this.emit({
              type: 'interimCleared',
              sessionId: this.activeSessionId,
              channel: 'mic'
            })
            return
          }
          const segment = this.persistAndEmitFinal(channel, speaker, text, event.startMs, event.endMs)
          if (!segment) return

          this.echoDedup.recordMicSegment(segment.id, text, nowMs, highConfidenceMe, range)
          this.deps.onSegmentPersisted?.({
            sessionId: this.activeSessionId,
            channel,
            segment,
            needsSpeaker: false
          })
        }
        const score = pcmSlice && this.deps.scoreMicSegment?.(pcmSlice)
        if (score || this.pending) this.inOrder(Promise.resolve(score), value => finish(value?.decision))
        else finish()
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
        const retractedIds = this.echoDedup.recordInterviewerFinalAndFindRetractions(text, nowMs, range)
        for (const retractedId of retractedIds) {
          this.deps.onTrace?.({
            stage: 'echo',
            action: 'retract_mic',
            reason: 'interviewer_final_matched_mic',
            channel: 'mic',
            text,
            detail: { retractedId }
          })
          this.deps.retractMicSegment?.(this.activeSessionId, retractedId)
          this.emitSegmentRemoved(this.activeSessionId, retractedId)
        }
        return
      }
    }

    if (channel === 'system') this.echoDedup.clearSystemInterim()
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

  private emit(event: TranscriptStreamEvent, followup?: Followup): void {
    for (const listener of this.listeners) {
      listener(event, followup)
    }
  }
}
