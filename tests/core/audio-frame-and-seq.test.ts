import { describe, expect, it } from 'vitest'
import { decodeSequencedPcmFrame, encodeSequencedPcmFrame } from '../../src/shared/audio-frame'
import { AsrSessionManager } from '../../src/main/core/asr-session-manager'
import { FakeAsrProvider } from '../fakes/fake-asr-provider'
import { FakeClock } from '../fakes/fake-desktop-host'

function makePcmMs(durationMs: number, sampleValue = 1000): Buffer {
  const samples = durationMs * 16
  const buf = Buffer.alloc(samples * 2)
  for (let i = 0; i < samples; i++) {
    buf.writeInt16LE(sampleValue, i * 2)
  }
  return buf
}

describe('音频帧单调采样序号编码与时间基线', () => {
  it('编码并解码带单调采样计数的 PCM 帧，并兼容旧版裸 PCM 帧', () => {
    const pcm = new Uint8Array(makePcmMs(40, 1234))
    const seq = 0x1_0000_0280 // > 2^32
    const framed = encodeSequencedPcmFrame(pcm, seq)
    const decoded = decodeSequencedPcmFrame(framed)

    expect(decoded.sampleSeq).toBe(seq)
    expect(Buffer.from(decoded.pcm).equals(Buffer.from(pcm))).toBe(true)

    const legacy = decodeSequencedPcmFrame(pcm)
    expect(legacy.sampleSeq).toBeUndefined()
    expect(Buffer.from(legacy.pcm).equals(Buffer.from(pcm))).toBe(true)
  })

  it('主进程在存在跨进程抖动与丢包缺口时优先按单调采样序号对齐环形缓冲', async () => {
    const clock = new FakeClock('2026-01-01T00:00:00.000Z')
    const asrProvider = new FakeAsrProvider()
    const manager = new AsrSessionManager({
      getAsrProvider: () => asrProvider,
      resolveAsrConfig: () => ({
        provider: 'dashscope',
        tencent: { appId: '', secretId: '', secretKey: '', engineModelType: '' },
        dashscope: { model: 'fun-asr-realtime', apiKey: 'test', vocabularyId: '' },
        hotwords: []
      }),
      persistFinalSegment: (input) => ({
        id: 'seg-1',
        sessionId: input.sessionId,
        speaker: input.speaker,
        text: input.text,
        startMs: input.startMs,
        endMs: input.endMs,
        isFinal: true,
        createdAt: clock.now().toISOString()
      }),
      clock
    })

    await manager.start('s1', 'mic', false)

    // Frame 1: 0..100ms (samples 0..1600)
    manager.pushPcm('mic', makePcmMs(100, 1000), 0)
    // Simulate 50ms dropped packet (samples 1600..2400) + event loop burst (wall clock only +5ms)
    clock.advanceMs(5)
    // Frame 2: 150..250ms (samples 2400..4000)
    manager.pushPcm('mic', makePcmMs(100, 2000), 2400)

    // Ring buffer should reflect 250ms total duration (100ms + 50ms zero-padded gap + 100ms)
    const tailSlice = manager.sliceMicPcmBuffer(150, 250)
    expect(tailSlice.length).toBe(100 * 32)
    expect(tailSlice.readInt16LE(0)).toBe(2000)

    const gapSlice = manager.sliceMicPcmBuffer(100, 150)
    expect(gapSlice.length).toBe(50 * 32)
    expect(gapSlice.readInt16LE(0)).toBe(0)

    // Duplicate / out-of-order frame behind latestEndSamples must be ignored (no ring buffer corruption)
    manager.pushPcm('mic', makePcmMs(100, 9999), 1600)
    expect(manager.sliceMicPcmBuffer(150, 250).readInt16LE(0)).toBe(2000)
    expect(manager.sliceMicPcmBuffer(250, 350).length).toBe(0)

    await manager.stop()
  })
})
