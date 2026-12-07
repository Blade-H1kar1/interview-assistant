import type { AsrConnectionTestResult, AudioChannel } from '@shared/domain'
import type {
  AsrProviderPort,
  AsrResolvedConfig,
  AsrStreamCallbacks,
  AsrStreamSession,
  AsrTranscriptCallbackEvent
} from '../../src/main/core/ports'

export interface FakeOpenedStream {
  channel: AudioChannel
  config: AsrResolvedConfig
  callbacks: AsrStreamCallbacks
  receivedChunks: Buffer[]
  stopped: boolean
}

export class FakeAsrProvider implements AsrProviderPort {
  readonly openedStreams: FakeOpenedStream[] = []
  readonly testRequests: AsrResolvedConfig[] = []
  readonly openStreamErrors: Error[] = []
  nextTestResult: AsrConnectionTestResult = {
    ok: true,
    message: '连通测试成功（Fake）',
    latencyMs: 25
  }

  async openStream(
    config: AsrResolvedConfig,
    channel: AudioChannel,
    callbacks: AsrStreamCallbacks
  ): Promise<AsrStreamSession> {
    if (this.openStreamErrors.length > 0) {
      throw this.openStreamErrors.shift()!
    }
    const record: FakeOpenedStream = {
      channel,
      config,
      callbacks,
      receivedChunks: [],
      stopped: false
    }
    this.openedStreams.push(record)

    return {
      sendPcm(chunk: Buffer): void {
        record.receivedChunks.push(Buffer.from(chunk))
      },
      async stop(): Promise<void> {
        record.stopped = true
      }
    }
  }

  async testConnection(config: AsrResolvedConfig): Promise<AsrConnectionTestResult> {
    this.testRequests.push(config)
    return this.nextTestResult
  }

  getActiveStream(channel: AudioChannel): FakeOpenedStream | undefined {
    for (let i = this.openedStreams.length - 1; i >= 0; i -= 1) {
      const s = this.openedStreams[i]
      if (s.channel === channel && !s.stopped) {
        return s
      }
    }
    return undefined
  }

  emitTranscript(channel: AudioChannel, event: AsrTranscriptCallbackEvent): void {
    const stream = this.getActiveStream(channel)
    if (!stream) {
      throw new Error(`No active fake ASR stream for channel: ${channel}`)
    }
    stream.callbacks.onTranscript(event)
  }

  simulateUnexpectedClose(channel: AudioChannel, reason = 'code=1006'): void {
    const stream = this.getActiveStream(channel)
    if (!stream) {
      throw new Error(`No active fake ASR stream for channel: ${channel}`)
    }
    stream.stopped = true
    stream.callbacks.onClose?.(reason)
  }

  simulateKeepaliveSent(channel: AudioChannel, durationMs = 160): void {
    const stream = this.getActiveStream(channel)
    if (!stream) {
      throw new Error(`No active fake ASR stream for channel: ${channel}`)
    }
    stream.callbacks.onKeepaliveSent?.(durationMs)
  }
}
