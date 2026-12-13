import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { TranscriptStreamEvent } from '@shared/domain'
import { createApplicationCore } from '../../src/main/core/app-core'
import { FakeAsrProvider } from '../fakes/fake-asr-provider'
import { FakeClock, FakeDesktopHost } from '../fakes/fake-desktop-host'
import { FakeLlmClient } from '../fakes/fake-llm-client'

const tempDirs: string[] = []

function createTempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'interview-assist-asr-'))
  tempDirs.push(dir)
  return join(dir, 'interview-assist.db')
}

function makePcmMs(durationMs: number, sampleValue: number): Buffer {
  const samples = durationMs * 16
  const buf = Buffer.allocUnsafe(samples * 2)
  for (let i = 0; i < samples; i += 1) {
    buf.writeInt16LE(sampleValue, i * 2)
  }
  return buf
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('ApplicationCore — ASR Config, Dual/Mic Capture, Echo Dedup & Ring Buffer', () => {
  it('encrypts Tencent and DashScope ASR secrets, masks reads, persists hotwords, and tests connection', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const asrProvider = new FakeAsrProvider()
    const clock = new FakeClock('2026-12-05T15:00:00.000Z')

    const core = createApplicationCore({ dbPath, ports: { desktopHost, asrProvider, clock } })

    const initial = core.getAsrConfig()
    expect(initial.provider).toBe('tencent')
    expect(initial.tencent.hasSecretKey).toBe(false)
    expect(initial.dashscope.hasApiKey).toBe(false)

    const savedTencent = core.updateAsrConfig({
      provider: 'tencent',
      tencent: {
        appId: '1250000123',
        secretId: 'AKID_SAMPLE',
        secretKey: 'tencent-secret-99887766',
        engineModelType: '16k_zh'
      },
      hotwords: ['React', 'TypeScript', 'React', '  ']
    })

    expect(savedTencent.tencent.hasSecretKey).toBe(true)
    expect(savedTencent.tencent.secretKeyMask).not.toContain('9988')
    expect(savedTencent.tencent.secretKeyMask).toContain('7766')
    expect(savedTencent.hotwords).toEqual(['React', 'TypeScript'])

    const tencentTest = await core.testAsrConnection()
    expect(tencentTest.ok).toBe(true)
    expect(asrProvider.testRequests[0].provider).toBe('tencent')
    expect(asrProvider.testRequests[0].tencent.secretKey).toBe('tencent-secret-99887766')
    expect(asrProvider.testRequests[0].hotwords).toEqual(['React', 'TypeScript'])

    const savedDashscope = core.updateAsrConfig({
      provider: 'dashscope',
      dashscope: {
        model: 'fun-asr-realtime',
        apiKey: 'sk-dashscope-11223344',
        vocabularyId: 'vocab-demo'
      }
    })
    expect(savedDashscope.provider).toBe('dashscope')
    expect(savedDashscope.dashscope.model).toBe('fun-asr-realtime')
    expect(savedDashscope.dashscope.hasApiKey).toBe(true)
    expect(savedDashscope.dashscope.apiKeyMask).not.toContain('1122')
    expect(savedDashscope.dashscope.apiKeyMask).toContain('3344')

    core.close()

    const restarted = createApplicationCore({ dbPath, ports: { desktopHost, asrProvider, clock } })
    const reloaded = restarted.getAsrConfig()
    expect(reloaded.provider).toBe('dashscope')
    expect(reloaded.tencent.hasSecretKey).toBe(true)
    expect(reloaded.dashscope.hasApiKey).toBe(true)
    expect(reloaded.hotwords).toEqual(['React', 'TypeScript'])

    expect(restarted.getSettings().micDeviceId).toBe('')
    restarted.updateSettings({ micDeviceId: 'usb-mic-device-001' })
    expect(restarted.getSettings().micDeviceId).toBe('usb-mic-device-001')
    restarted.close()

    const restartedAgain = createApplicationCore({
      dbPath,
      ports: { desktopHost, asrProvider, clock }
    })
    expect(restartedAgain.getSettings().micDeviceId).toBe('usb-mic-device-001')
    restartedAgain.close()
  })

  it('saves ASR cost in dual mode by omitting mic stream unless transcribeMyVoice is enabled, and adapts on mode switch', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const asrProvider = new FakeAsrProvider()
    const clock = new FakeClock('2026-12-05T15:00:00.000Z')

    const core = createApplicationCore({ dbPath, ports: { desktopHost, asrProvider, clock } })
    core.updateAsrConfig({
      provider: 'dashscope',
      dashscope: { model: 'paraformer-realtime-v2', apiKey: 'sk-dash-valid' }
    })

    const session = core.createSession({ title: '系统设计面', captureMode: 'dual' })

    // Default transcribeMyVoice=false => dual mode opens ONLY system channel
    const status1 = await core.startAudioCapture(session.id)
    expect(status1.active).toBe(true)
    expect(status1.captureMode).toBe('dual')
    expect(status1.connectedChannels).toEqual(['system'])
    expect(asrProvider.getActiveStream('system')).toBeDefined()
    expect(asrProvider.getActiveStream('mic')).toBeUndefined()

    // Enabling transcribeMyVoice opens mic channel dynamically
    core.updateSettings({ transcribeMyVoice: true })
    await new Promise((r) => setTimeout(r, 20))
    expect(core.getAudioCaptureStatus().connectedChannels).toEqual(['system', 'mic'])
    expect(asrProvider.getActiveStream('mic')).toBeDefined()

    // Switching session to mic mode stops system channel and keeps mic channel
    core.updateSession(session.id, { captureMode: 'mic' })
    await new Promise((r) => setTimeout(r, 20))
    expect(core.getAudioCaptureStatus().captureMode).toBe('mic')
    expect(core.getAudioCaptureStatus().connectedChannels).toEqual(['mic'])
    expect(asrProvider.getActiveStream('system')).toBeUndefined()
    expect(asrProvider.getActiveStream('mic')).toBeDefined()

    // Ending session stops capture automatically
    core.endSession(session.id)
    await new Promise((r) => setTimeout(r, 20))
    expect(core.getAudioCaptureStatus().active).toBe(false)
    expect(asrProvider.getActiveStream('mic')).toBeUndefined()

    core.close()
  })

  it('suppresses dual-channel speaker echo, persists final segments with sentence timestamps, and maintains 30s mic PCM ring buffer', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const asrProvider = new FakeAsrProvider()
    const clock = new FakeClock('2026-12-05T15:00:00.000Z')

    const core = createApplicationCore({ dbPath, ports: { desktopHost, asrProvider, clock } })
    core.updateAsrConfig({
      provider: 'tencent',
      tencent: {
        appId: '1250000123',
        secretId: 'AKID_1',
        secretKey: 'SECRET_1',
        engineModelType: '16k_zh'
      }
    })
    core.updateSettings({ transcribeMyVoice: true })

    const session = core.createSession({ title: '前端双路测试', captureMode: 'dual' })
    const events: TranscriptStreamEvent[] = []
    const unsubscribe = core.onTranscriptStreamEvent((e) => events.push(e))

    await core.startAudioCapture(session.id)

    // Push 2s of mic PCM (first 1s value=77, next 1s value=88)
    core.pushAudioPcm('mic', makePcmMs(1000, 77))
    core.pushAudioPcm('mic', makePcmMs(1000, 88))
    const sliced = core.sliceMicPcmBuffer(1000, 2000)
    expect(sliced.length).toBe(1000 * 32)
    expect(sliced.readInt16LE(0)).toBe(88)

    // Interim preview from interviewer is broadcast but NOT persisted
    asrProvider.emitTranscript('system', {
      text: '请讲一下浏览器',
      startMs: 1000,
      endMs: 1800,
      isFinal: false
    })
    expect(events.some((e) => e.type === 'interim' && e.speaker === 'interviewer')).toBe(true)
    expect(core.getSessionDetail(session.id)?.transcriptSegments).toHaveLength(0)

    // Final segment from interviewer is persisted with sentence timestamps
    asrProvider.emitTranscript('system', {
      text: '请讲一下浏览器的渲染管线和重排重绘优化',
      startMs: 1000,
      endMs: 4200,
      isFinal: true
    })

    // Mic picks up speaker echo 1s later => suppressed
    clock.advanceMs(1000)
    asrProvider.emitTranscript('mic', {
      text: '请讲一下浏览器的渲染管线和重排重绘',
      startMs: 1100,
      endMs: 4100,
      isFinal: true
    })

    // Candidate speaks genuine answer 1.5s later => persisted as speaker='me'
    clock.advanceMs(1500)
    asrProvider.emitTranscript('mic', {
      text: '浏览器渲染会先构建 DOM 树和 CSSOM 树，再合并成渲染树',
      startMs: 4800,
      endMs: 8300,
      isFinal: true
    })

    await core.stopAudioCapture()
    unsubscribe()
    core.close()

    const restarted = createApplicationCore({ dbPath, ports: { desktopHost, asrProvider, clock } })
    const detail = restarted.getSessionDetail(session.id)
    expect(detail?.transcriptSegments).toHaveLength(2)
    expect(detail?.transcriptSegments[0]).toMatchObject({
      speaker: 'interviewer',
      text: '请讲一下浏览器的渲染管线和重排重绘优化',
      startMs: 1000,
      endMs: 4200,
      isFinal: true
    })
    expect(detail?.transcriptSegments[1]).toMatchObject({
      speaker: 'me',
      text: '浏览器渲染会先构建 DOM 树和 CSSOM 树，再合并成渲染树',
      startMs: 4800,
      endMs: 8300,
      isFinal: true
    })
    restarted.close()
  })

  it('allows arbitrary non-empty DashScope realtime ASR model names, persists them, and rejects blank names', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const asrProvider = new FakeAsrProvider()
    const clock = new FakeClock('2026-12-05T15:00:00.000Z')

    const core = createApplicationCore({ dbPath, ports: { desktopHost, asrProvider, clock } })

    const updated = core.updateAsrConfig({
      provider: 'dashscope',
      dashscope: {
        model: '  paraformer-realtime-8k-v2  ',
        apiKey: 'sk-dash-custom-model'
      }
    })
    expect(updated.dashscope.model).toBe('paraformer-realtime-8k-v2')

    const testRes = await core.testAsrConnection()
    expect(testRes.ok).toBe(true)
    expect(asrProvider.testRequests[0].dashscope.model).toBe('paraformer-realtime-8k-v2')

    expect(() =>
      core.updateAsrConfig({
        dashscope: { model: '   ' }
      })
    ).toThrow(/模型名称/)

    core.close()

    const restarted = createApplicationCore({ dbPath, ports: { desktopHost, asrProvider, clock } })
    expect(restarted.getAsrConfig().dashscope.model).toBe('paraformer-realtime-8k-v2')
    restarted.close()
  })

  it('merges global, session, resume, and mounted KB hotwords into both ASR openStream and LLM system prompt', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const asrProvider = new FakeAsrProvider()
    const llmClient = new FakeLlmClient()
    const clock = new FakeClock('2026-12-05T15:00:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, asrProvider, llmClient, clock }
    })
    core.updateLlmConfig({
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-4o-mini',
      apiKey: 'sk-merged-hotwords'
    })
    core.updateAsrConfig({
      provider: 'dashscope',
      dashscope: { model: 'paraformer-realtime-v2', apiKey: 'sk-dash-merged' },
      hotwords: ['Kubernetes', 'Redis']
    })

    const resume = core.createResume({
      title: '架构师简历',
      content: '主导 gRPC 与 Redis 集群升级',
      hotwords: ['gRPC', 'redis']
    })
    const doc = core.createKnowledgeDocument({
      title: '中间件知识库',
      content: 'Kafka 与 ClickHouse 架构实践',
      hotwords: ['Kafka', 'ClickHouse']
    })
    const session = core.createSession({
      title: '基础架构面',
      jd: '熟悉 Kafka 和 Redis',
      resumeId: resume.id,
      mountedKbIds: [doc.id],
      hotwords: ['TiDB', 'GRPC']
    })

    await core.startAudioCapture(session.id)
    expect(asrProvider.openedStreams).toHaveLength(1)
    expect(asrProvider.openedStreams[0].config.hotwords).toEqual([
      'Redis',
      'Kafka',
      'Kubernetes',
      'TiDB',
      'GRPC',
      'ClickHouse'
    ])

    await core.askQuestion({
      sessionId: session.id,
      questionText: '聊聊你们服务网格的演进'
    })
    const systemPrompt = String(llmClient.streamRequests[0].messages[0].content)
    expect(systemPrompt).toContain('本场面试专业热词表')
    for (const term of ['Kubernetes', 'Redis', 'TiDB', 'GRPC', 'Kafka', 'ClickHouse']) {
      expect(systemPrompt).toContain(term)
    }

    await core.stopAudioCapture()
    core.close()
  })

  it('auto-reconnects with exponential backoff on unexpected ASR disconnect and resumes transcripts', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const asrProvider = new FakeAsrProvider()
    const clock = new FakeClock('2026-12-05T15:00:00.000Z')

    const core = createApplicationCore({ dbPath, ports: { desktopHost, asrProvider, clock } })
    core.updateAsrConfig({
      provider: 'tencent',
      tencent: {
        appId: '1250000123',
        secretId: 'AKID_RECONNECT',
        secretKey: 'SECRET_RECONNECT',
        engineModelType: '16k_zh'
      }
    })

    const session = core.createSession({ title: '断线重连测试', captureMode: 'dual' })
    const events: TranscriptStreamEvent[] = []
    const unsubscribe = core.onTranscriptStreamEvent((e) => events.push(e))

    await core.startAudioCapture(session.id)
    expect(asrProvider.openedStreams).toHaveLength(1)
    expect(core.getAudioCaptureStatus().connectedChannels).toEqual(['system'])
    expect(core.getAudioCaptureStatus().reconnectingChannels).toEqual([])

    // First reconnect attempt fails, second succeeds
    asrProvider.openStreamErrors.push(new Error('network blip'))
    asrProvider.simulateUnexpectedClose('system', 'code=1006')

    expect(core.getAudioCaptureStatus().connectedChannels).toEqual([])
    expect(core.getAudioCaptureStatus().reconnectingChannels).toEqual(['system'])
    expect(
      events.some(
        (e) =>
          e.type === 'reconnecting' &&
          e.channel === 'system' &&
          e.attempt === 1 &&
          e.maxAttempts === 5
      )
    ).toBe(true)

    // Pushing PCM while reconnecting drops safely without throwing
    expect(() => core.pushAudioPcm('system', makePcmMs(100, 12))).not.toThrow()

    // Before 1000ms backoff, no reconnect attempt yet
    clock.advanceMs(999)
    await Promise.resolve()
    expect(asrProvider.openedStreams).toHaveLength(1)

    // At 1000ms, attempt 1 fires and fails => schedules attempt 2 (2000ms backoff)
    clock.advanceMs(1)
    await new Promise((r) => setTimeout(r, 10))
    expect(asrProvider.openedStreams).toHaveLength(1)
    expect(
      events.some(
        (e) =>
          e.type === 'reconnecting' &&
          e.channel === 'system' &&
          e.attempt === 2 &&
          e.maxAttempts === 5
      )
    ).toBe(true)

    // Before 2000ms backoff, still reconnecting
    clock.advanceMs(1999)
    await Promise.resolve()
    expect(asrProvider.openedStreams).toHaveLength(1)

    // At 2000ms, attempt 2 succeeds
    clock.advanceMs(1)
    await new Promise((r) => setTimeout(r, 10))
    expect(asrProvider.openedStreams).toHaveLength(2)
    expect(core.getAudioCaptureStatus().connectedChannels).toEqual(['system'])
    expect(core.getAudioCaptureStatus().reconnectingChannels).toEqual([])
    expect(events.some((e) => e.type === 'reconnected' && e.channel === 'system')).toBe(true)

    // Transcripts flow normally on the reconnected stream
    asrProvider.emitTranscript('system', {
      text: '重连后继续回答微服务限流问题',
      startMs: 100,
      endMs: 2200,
      isFinal: true
    })
    expect(core.getSessionDetail(session.id)?.transcriptSegments).toHaveLength(1)
    expect(core.getSessionDetail(session.id)?.transcriptSegments[0].text).toBe(
      '重连后继续回答微服务限流问题'
    )

    unsubscribe()
    await core.stopAudioCapture()
    core.close()
  })

  it('cancels pending reconnect timers on stopAudioCapture and emits error when max reconnect retries are exhausted', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const asrProvider = new FakeAsrProvider()
    const clock = new FakeClock('2026-12-05T15:00:00.000Z')

    const core = createApplicationCore({ dbPath, ports: { desktopHost, asrProvider, clock } })
    core.updateAsrConfig({
      provider: 'tencent',
      tencent: {
        appId: '1250000123',
        secretId: 'AKID_STOP',
        secretKey: 'SECRET_STOP',
        engineModelType: '16k_zh'
      }
    })

    const session = core.createSession({ title: '重连取消与耗尽测试', captureMode: 'dual' })
    const events: TranscriptStreamEvent[] = []
    const unsubscribe = core.onTranscriptStreamEvent((e) => events.push(e))

    // Part A: stopAudioCapture cancels pending reconnect timer
    await core.startAudioCapture(session.id)
    asrProvider.simulateUnexpectedClose('system', 'code=1006')
    expect(core.getAudioCaptureStatus().reconnectingChannels).toEqual(['system'])

    await core.stopAudioCapture()
    expect(core.getAudioCaptureStatus().active).toBe(false)
    expect(core.getAudioCaptureStatus().reconnectingChannels).toEqual([])

    const streamCountAfterStop = asrProvider.openedStreams.length
    clock.advanceMs(30_000)
    await new Promise((r) => setTimeout(r, 10))
    expect(asrProvider.openedStreams.length).toBe(streamCountAfterStop)

    // Part B: exhausting all 5 backoff retries emits clear error event
    events.length = 0
    await core.startAudioCapture(session.id)
    for (let i = 0; i < 5; i += 1) {
      asrProvider.openStreamErrors.push(new Error(`fail-${i + 1}`))
    }
    asrProvider.simulateUnexpectedClose('system', 'code=1006')

    for (const backoffMs of [1000, 2000, 4000, 8000, 15000]) {
      clock.advanceMs(backoffMs)
      await new Promise((r) => setTimeout(r, 10))
    }

    const reconnectingAttempts = events
      .filter((e): e is Extract<TranscriptStreamEvent, { type: 'reconnecting' }> => e.type === 'reconnecting')
      .map((e) => e.attempt)
    expect(reconnectingAttempts).toEqual([1, 2, 3, 4, 5])
    expect(core.getAudioCaptureStatus().reconnectingChannels).toEqual([])
    expect(
      events.some(
        (e) =>
          e.type === 'error' &&
          e.channel === 'system' &&
          e.message === '语音识别连接已断开，自动重连失败，请重新开始监听'
      )
    ).toBe(true)

    unsubscribe()
    await core.stopAudioCapture()
    core.close()
  })

  it('clears phantom interim transcripts on empty final and after stale timeout', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const asrProvider = new FakeAsrProvider()
    const clock = new FakeClock('2026-12-05T16:00:00.000Z')

    const core = createApplicationCore({ dbPath, ports: { desktopHost, asrProvider, clock } })
    core.updateAsrConfig({
      provider: 'dashscope',
      dashscope: { model: 'fun-asr-realtime', apiKey: 'sk-dash-valid' }
    })

    const session = core.createSession({ title: '残留识别中清理测试', captureMode: 'dual' })
    const events: TranscriptStreamEvent[] = []
    const unsubscribe = core.onTranscriptStreamEvent((e) => events.push(e))

    await core.startAudioCapture(session.id)

    // 1. Short noise interim ("L") followed by empty final -> clears interim without persisting empty segment
    asrProvider.emitTranscript('system', {
      text: 'L',
      startMs: 31000,
      endMs: 31200,
      isFinal: false
    })
    asrProvider.emitTranscript('system', {
      text: '',
      startMs: 31000,
      endMs: 31500,
      isFinal: true
    })

    expect(
      events.filter((e) => e.type === 'interimCleared' && e.channel === 'system')
    ).toHaveLength(1)
    expect(core.getSessionDetail(session.id)?.transcriptSegments).toHaveLength(0)

    // 2. Orphaned interim with no follow-up final -> auto-cleared after 6000ms stale timeout
    asrProvider.emitTranscript('system', {
      text: 'L',
      startMs: 35000,
      endMs: 35100,
      isFinal: false
    })
    clock.advanceMs(5999)
    expect(
      events.filter((e) => e.type === 'interimCleared' && e.channel === 'system')
    ).toHaveLength(1)

    clock.advanceMs(1)
    expect(
      events.filter((e) => e.type === 'interimCleared' && e.channel === 'system')
    ).toHaveLength(2)

    unsubscribe()
    await core.stopAudioCapture()
    core.close()
  })
})
