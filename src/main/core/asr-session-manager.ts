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
import { PcmRingBuffer } from './pcm-ring-buffer'
import type {
  AsrProviderPort,
  AsrResolvedConfig,
  AsrStreamSession,
  Clock
} from './ports'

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
  private readonly echoDedup = new EchoDeduplicator({ windowMs: 5_000, similarityThreshold: 0.65 })
  private readonly activeStreams = new Map<AudioChannel, AsrStreamSession>()

  private activeSessionId: string | null = null
  private captureMode: CaptureMode = 'dual'
  private transcribeMyVoice = false
  private active = false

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
        await stream.stop().catch(() => {})
      }
    }

    // Open newly required channels
    const config = this.deps.resolveAsrConfig()
    for (const channel of desired) {
      if (!this.activeStreams.has(channel)) {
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
    const streams = Array.from(this.activeStreams.values())
    this.activeStreams.clear()

    this.active = false
    this.activeSessionId = null
    this.echoDedup.clear()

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

  private handleTranscript(
    channel: AudioChannel,
    event: { text: string; startMs: number; endMs: number; isFinal: boolean }
  ): void {
    if (!this.active || !this.activeSessionId) return
    const text = event.text.trim()
    if (!text) return

    let speaker = resolveChannelSpeaker(this.captureMode, channel)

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

    if (this.captureMode === 'mic' && channel === 'mic' && this.deps.attributeMicSegment) {
      const range = this.micRingBuffer.getAvailableRangeMs()
      if (event.startMs >= range.startMs && event.endMs <= range.endMs) {
        const pcmSlice = this.micRingBuffer.sliceByMs(event.startMs, event.endMs)
        speaker = this.deps.attributeMicSegment(pcmSlice, event.startMs, event.endMs)
      } else {
        speaker = 'unknown'
      }
    }

    const nowMs = this.deps.clock.now().getTime()
    if (this.captureMode === 'dual') {
      if (channel === 'system') {
        this.echoDedup.recordInterviewerSegment(text, nowMs)
      } else if (channel === 'mic' && this.echoDedup.isEcho(text, nowMs)) {
        return
      }
    }

    const segment = this.deps.persistFinalSegment({
      sessionId: this.activeSessionId,
      speaker,
      text,
      startMs: event.startMs,
      endMs: event.endMs
    })

    this.emit({
      type: 'final',
      sessionId: this.activeSessionId,
      channel,
      segment
    })
  }

  private emit(event: TranscriptStreamEvent): void {
    for (const listener of this.listeners) {
      listener(event)
    }
  }
}
