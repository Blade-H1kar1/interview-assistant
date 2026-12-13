import { afterEach, describe, expect, it } from 'vitest'
import type { TranscriptStreamEvent } from '@shared/domain'
import { createApplicationCore } from '../../src/main/core/app-core'
import { adjustTranscriptTime } from '../../src/main/core/asr-session-manager'
import { FakeAsrProvider } from '../fakes/fake-asr-provider'
import { FakeClock, FakeDesktopHost } from '../fakes/fake-desktop-host'
import { FakeVoiceprintMatcher } from '../fakes/fake-voiceprint-matcher'

const closes: Array<() => void> = []
afterEach(() => {
  while (closes.length) closes.pop()!()
})

async function setup(provider: 'tencent' | 'dashscope', captureMode: 'dual' | 'mic') {
  const asrProvider = new FakeAsrProvider()
  const clock = new FakeClock('2026-12-13T00:00:00Z')
  const voiceprintMatcher = new FakeVoiceprintMatcher()
  const desktopHost = new FakeDesktopHost()
  const core = createApplicationCore({ dbPath: ':memory:', ports: { desktopHost, asrProvider, clock, voiceprintMatcher } })
  closes.push(() => core.close())
  core.updateAsrConfig({
    provider,
    tencent: { appId: '12345678', secretId: 'test', secretKey: 'fake' },
    dashscope: { model: 'fun-asr-realtime', apiKey: 'fake' }
  })
  core.updateSettings({ transcribeMyVoice: true })
  const session = core.createSession({ title: '断线重连回放', captureMode })
  const events: TranscriptStreamEvent[] = []
  core.onTranscriptStreamEvent((event) => events.push(event))
  await core.startAudioCapture(session.id)
  async function advance(ms: number) {
    clock.advanceMs(ms)
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
  return { core, asrProvider, events, advance, session, voiceprintMatcher }
}

describe('语音识别断线恢复', () => {
  it('重连后尾句复核扣除保活并使用新流基线，原文只写一次', async () => {
    const { core, asrProvider, advance, session, voiceprintMatcher } = await setup('dashscope', 'mic')
    const me = Buffer.alloc(5000 * 32, 8)
    const other = Buffer.alloc(1200 * 32, 250)
    await core.enrollVoiceprint(me)
    core.pushAudioPcm('mic', me)
    asrProvider.simulateUnexpectedClose('mic')
    await advance(1000)
    core.pushAudioPcm('mic', me)
    asrProvider.simulateKeepaliveSent('mic', 160)
    core.pushAudioPcm('mic', other)
    voiceprintMatcher.extractedBuffers.length = 0
    const text = '我完成了性能优化那索引呢'
    asrProvider.emitTranscript('mic', {
      text, startMs: 0, endMs: 6360, isFinal: true,
      words: [
        { text: '我完成了性能优化', startMs: 0, endMs: 4880 },
        { text: '那索引呢', startMs: 5160, endMs: 6360 }
      ]
    })
    await core.drainVoiceprint()
    expect(voiceprintMatcher.extractedBuffers.map(pcm => pcm.length / 32)).toEqual([6200, 5000, 1200])
    expect(voiceprintMatcher.extractedBuffers[2].equals(other)).toBe(true)
    expect(core.getSessionDetail(session.id)!.transcriptSegments).toEqual([
      expect.objectContaining({ text, speaker: 'me', startMs: 0, endMs: 6200 })
    ])
  })

  it('扣除多段保活，句和每个词分别按各自起止时间修正', () => {
    const event = {
      text: '如何重连', isFinal: true, startMs: 20, endMs: 820,
      words: [
        { text: '如何', startMs: 20, endMs: 180 },
        { text: '重连', startMs: 460, endMs: 820 }
      ]
    }
    expect(adjustTranscriptTime(event, [{ start: 100, duration: 160 }, { start: 500, duration: 160 }]))
      .toEqual({
        ...event, endMs: 500,
        words: [
          { text: '如何', startMs: 20, endMs: 100 },
          { text: '重连', startMs: 300, endMs: 500 }
        ]
      })
  })

  it('recognizes a repeated question at the same local offset after reconnect', async () => {
    const { core, session, asrProvider, advance } = await setup('tencent', 'dual')
    const event = { startMs: 0, endMs: 800, text: '为什么？', isFinal: true }
    asrProvider.emitTranscript('system', event)
    asrProvider.simulateUnexpectedClose('system')
    await advance(1000)
    asrProvider.emitTranscript('system', event)
    asrProvider.emitTranscript('system', event)
    expect(core.getSessionDetail(session.id)?.transcriptSegments).toHaveLength(2)
  })

  it('keeps two seconds per channel, reports overflow and clears pending frames on stop', async () => {
    const { core, asrProvider, events, advance, session } = await setup('tencent', 'dual')
    asrProvider.simulateUnexpectedClose('system')
    asrProvider.simulateUnexpectedClose('mic')
    core.pushAudioPcm('system', Buffer.alloc(64000, 1))
    core.pushAudioPcm('mic', Buffer.alloc(64002, 2))
    await advance(1000)
    const system = asrProvider.getActiveStream('system')!
    const mic = asrProvider.getActiveStream('mic')!
    expect(system.receivedChunks[0]).toEqual(Buffer.alloc(1280, 1))
    expect(mic.receivedChunks).toHaveLength(0)
    expect(events.some(e => e.type === 'error' && e.channel === 'mic' && e.message.includes('缺口'))).toBe(true)
    await core.stopAudioCapture()
    await core.startAudioCapture(session.id)
    await advance(2500)
    expect(system.receivedChunks).toHaveLength(1)
    expect(asrProvider.getActiveStream('system')!.receivedChunks).toHaveLength(0)
  })

  it('补发中溢出时暂停声纹切片，下一次建连使用新基线', async () => {
    const { core, asrProvider, advance, session } = await setup('tencent', 'mic')
    await core.enrollVoiceprint(Buffer.alloc(4000 * 32, 8))
    asrProvider.simulateUnexpectedClose('mic')
    core.pushAudioPcm('mic', Buffer.alloc(2000 * 32, 250))
    await advance(1000)
    const previous = asrProvider.getActiveStream('mic')!
    core.pushAudioPcm('mic', Buffer.alloc(100 * 32, 250))
    const event = { text: '我的项目经历', startMs: 0, endMs: 1200, isFinal: true }
    previous.callbacks.onTranscript(event)
    await advance(1000)
    expect(previous.stopped).toBe(true)
    core.pushAudioPcm('mic', Buffer.alloc(1200 * 32, 8))
    asrProvider.emitTranscript('mic', event)
    await core.drainVoiceprint()
    expect(core.getSessionDetail(session.id)!.transcriptSegments.map(s => s.speaker))
      .toEqual(['unknown', 'me'])
  })

  it('双路补发溢出期间保留同文定稿，重连后恢复回声回撤', async () => {
    const { core, asrProvider, advance, session } = await setup('tencent', 'dual')
    const channels = ['mic', 'system'] as const
    for (const channel of channels) {
      asrProvider.simulateUnexpectedClose(channel)
      core.pushAudioPcm(channel, Buffer.alloc(2000 * 32))
    }
    await advance(1000)
    const event = { text: '介绍一下项目经历', startMs: 0, endMs: 800, isFinal: true }
    for (const channel of channels) {
      const previous = asrProvider.getActiveStream(channel)!
      core.pushAudioPcm(channel, Buffer.alloc(100 * 32))
      previous.callbacks.onTranscript(event)
    }
    const speakers = () => core.getSessionDetail(session.id)!.transcriptSegments.map(s => s.speaker)
    expect(speakers()).toEqual(['me', 'interviewer'])
    await advance(1000)
    for (const channel of channels) asrProvider.emitTranscript(channel, event)
    expect(speakers()).toEqual(['me', 'interviewer', 'interviewer'])
  })

  it('discards stale audio when the first reconnect fails and resumes live', async () => {
    const { core, asrProvider, events, advance } = await setup('dashscope', 'dual')
    asrProvider.openStreamErrors.push(new Error('offline'))
    asrProvider.simulateUnexpectedClose('system')
    core.pushAudioPcm('system', Buffer.alloc(3200, 4))
    await advance(1000)
    await advance(2000)
    core.pushAudioPcm('system', Buffer.alloc(3200, 5))
    expect(asrProvider.getActiveStream('system')!.receivedChunks).toEqual([Buffer.alloc(3200, 5)])
    expect(events.some(e => e.type === 'error' && e.message.includes('缺口'))).toBe(true)
  })

  it.each([
    ['tencent', 40],
    ['dashscope', 100]
  ] as const)('%s 按实时速率按序补发未发送音频，保活偏移不改变本人判断', async (provider, frameMs) => {
    const { core, asrProvider, advance, session } = await setup(provider, 'mic')
    await core.enrollVoiceprint(Buffer.alloc(4000 * 32, 8))
    core.pushAudioPcm('mic', Buffer.alloc(32 * 200, 9))
    const old = asrProvider.getActiveStream('mic')!
    asrProvider.simulateUnexpectedClose('mic')
    const queued = Buffer.alloc(32 * 1200, 8)
    core.pushAudioPcm('mic', queued)
    await advance(1000)
    const received = asrProvider.getActiveStream('mic')!.receivedChunks
    expect(received.map(b => b.length)).toEqual([32 * frameMs])
    const live = Buffer.alloc(32 * 1200, 250)
    core.pushAudioPcm('mic', live.subarray(0, 32 * frameMs))
    await advance(frameMs - 1)
    expect(received).toHaveLength(1)
    await advance(1201)
    expect(Buffer.concat(received).equals(Buffer.concat([queued, live.subarray(0, 32 * frameMs)]))).toBe(true)
    core.pushAudioPcm('mic', live.subarray(32 * frameMs))
    asrProvider.simulateKeepaliveSent('mic', 160)
    const final = { text: '本人回答', startMs: 0, endMs: 1200, isFinal: true }
    old.callbacks.onTranscript({ ...final, text: '旧连接' })
    asrProvider.emitTranscript('mic', final)
    asrProvider.emitTranscript('mic', final)
    asrProvider.emitTranscript('mic', { ...final, text: '面试官提问', startMs: 1360, endMs: 2560 })
    await core.drainVoiceprint()
    const segments = core.getSessionDetail(session.id)!.transcriptSegments
    expect(segments.map(s => [s.text, s.speaker])).toEqual([['本人回答', 'me'], ['面试官提问', 'interviewer']])
  })
})
