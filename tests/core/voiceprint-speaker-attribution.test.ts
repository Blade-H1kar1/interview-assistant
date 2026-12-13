import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { TranscriptStreamEvent } from '@shared/domain'
import { createApplicationCore } from '../../src/main/core/app-core'
import { openDatabase } from '../../src/main/core/db'
import { computePcmRms } from '../../src/main/core/echo-gate'
import { extractActiveSpeechPcm, hasActiveSpeech } from '../../src/main/core/pcm-vad'
import { SKIP_GATE_TOKEN } from '../../src/main/core/prompt-builder'
import { conditionRealAudioSamples } from '../../src/main/adapters/voiceprint-conditioning'
import { FakeAsrProvider } from '../fakes/fake-asr-provider'
import { FakeClock, FakeDesktopHost } from '../fakes/fake-desktop-host'
import { FakeLlmClient } from '../fakes/fake-llm-client'
import { FakeVoiceprintMatcher } from '../fakes/fake-voiceprint-matcher'

const tempDirs: string[] = []

function createTempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'interview-assist-vp-'))
  tempDirs.push(dir)
  return join(dir, 'interview-assist.db')
}

function makePcmMs(durationMs: number, sampleValue: number): Buffer {
  const samples = Math.floor(durationMs * 16)
  const buf = Buffer.allocUnsafe(samples * 2)
  for (let i = 0; i < samples; i += 1) {
    buf.writeInt16LE(sampleValue, i * 2)
  }
  return buf
}

function makeSinePcmMs(durationMs: number, amplitude: number): Buffer {
  const samples = Math.floor(durationMs * 16)
  const buf = Buffer.allocUnsafe(samples * 2)
  for (let i = 0; i < samples; i += 1) {
    const val = Math.round(Math.sin((2 * Math.PI * 440 * i) / 16_000) * amplitude)
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, val)), i * 2)
  }
  return buf
}

async function flushAsync(ms = 20): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms))
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('ApplicationCore — Single-Mic Attribution, Dual-Mode Anti-Echo & AI Transcript Polish', () => {
  it('enrolls, persists across restarts, calibrates similarity, updates threshold, and deletes voiceprint profile', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const voiceprintMatcher = new FakeVoiceprintMatcher()
    const clock = new FakeClock('2026-12-06T12:00:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, voiceprintMatcher, clock }
    })

    const initial = core.getVoiceprintProfile()
    expect(initial.enrolled).toBe(false)
    expect(initial.modelStatus).toBe('ready')
    expect(initial.threshold).toBe(0.55)

    await expect(core.enrollVoiceprint(makePcmMs(2000, 2000))).rejects.toThrow(/3/)

    const enrolled = await core.enrollVoiceprint(makePcmMs(4000, 2000), { name: '办公室麦克风' })
    expect(enrolled.enrolled).toBe(true)
    expect(enrolled.name).toBe('办公室麦克风')
    expect(enrolled.profiles).toHaveLength(1)
    expect(enrolled.embeddingDim).toBe(4)

    expect((await core.verifyVoiceprint(makePcmMs(1500, 2000))).matched).toBe(true)
    expect((await core.verifyVoiceprint(makePcmMs(1500, 500))).matched).toBe(true)
    expect((await core.verifyVoiceprint(makePcmMs(1500, -2000))).matched).toBe(false)

    const updated = core.updateVoiceprintThreshold(0.7)
    expect(updated.threshold).toBe(0.7)
    expect((await core.verifyVoiceprint(makePcmMs(1500, 500))).matched).toBe(false)
    core.close()

    const restarted = createApplicationCore({
      dbPath,
      ports: { desktopHost, voiceprintMatcher, clock }
    })
    expect(restarted.getVoiceprintProfile().threshold).toBe(0.7)
    expect((await restarted.verifyVoiceprint(makePcmMs(1500, 2000))).matched).toBe(true)

    const deleted = restarted.deleteVoiceprint()
    expect(deleted.enrolled).toBe(false)
    restarted.close()
  })

  it('supports multiple named voiceprint profiles, active switching, model deletion and progress download', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const voiceprintMatcher = new FakeVoiceprintMatcher()
    const clock = new FakeClock('2026-12-06T12:50:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, voiceprintMatcher, clock }
    })

    const first = await core.enrollVoiceprint(makePcmMs(4000, 2000), { name: '笔记本麦克风' })
    const firstId = first.activeProfileId!
    clock.advanceMs(1000)
    const second = await core.enrollVoiceprint(makePcmMs(5000, -2000), { name: '导入录音样本' })
    const secondId = second.activeProfileId!

    expect(second.profiles).toHaveLength(2)
    expect(second.activeProfileId).toBe(secondId)
    expect((await core.verifyVoiceprint(makePcmMs(1500, -2000))).matched).toBe(true)

    const switched = core.selectVoiceprint(firstId)
    expect(switched.activeProfileId).toBe(firstId)
    expect((await core.verifyVoiceprint(makePcmMs(1500, 2000))).matched).toBe(true)

    const afterDelete = core.deleteVoiceprint(firstId)
    expect(afterDelete.profiles).toHaveLength(1)
    expect(afterDelete.activeProfileId).toBe(secondId)

    const deletedModel = core.deleteVoiceprintModel()
    expect(deletedModel.modelStatus).toBe('missing')

    const progressEvents: number[] = []
    const downloaded = await core.downloadVoiceprintModel((p) => {
      if (p.percent !== null) progressEvents.push(p.percent)
    })
    expect(downloaded.modelStatus).toBe('ready')
    expect(progressEvents).toEqual([50, 100, 100])
    core.close()
  })

  it('trims silence with PCM energy VAD and conditions real audio samples', () => {
    const padded = Buffer.concat([makePcmMs(600, 0), makePcmMs(1000, 2000), makePcmMs(600, 0)])
    const trimmed = extractActiveSpeechPcm(padded)
    expect(trimmed.totalMs).toBe(2200)
    expect(trimmed.activeMs).toBe(1040)
    expect(hasActiveSpeech(padded, 600)).toBe(true)

    const silence = makePcmMs(1000, 0)
    const fallback = extractActiveSpeechPcm(silence)
    expect(fallback.pcm.length).toBe(silence.length)
    expect(fallback.activeMs).toBe(0)
    expect(hasActiveSpeech(silence, 200)).toBe(false)

    const biased = new Float32Array(320)
    for (let i = 0; i < biased.length; i += 1) {
      biased[i] = 0.2 + 0.02 * Math.sin((2 * Math.PI * 200 * i) / 16_000)
    }
    const conditioned = conditionRealAudioSamples(biased)
    let mean = 0
    for (let i = 0; i < conditioned.length; i += 1) mean += conditioned[i]
    mean /= conditioned.length
    expect(Math.abs(mean)).toBeLessThan(0.01)
  })

  it('keeps single-mic PCM ring buffer aligned across keepalive silence frames and reconnects with zero drift', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const asrProvider = new FakeAsrProvider()
    const llmClient = new FakeLlmClient()
    const voiceprintMatcher = new FakeVoiceprintMatcher()
    const clock = new FakeClock('2026-12-06T13:00:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, asrProvider, llmClient, voiceprintMatcher, clock }
    })
    core.updateAsrConfig({
      provider: 'dashscope',
      dashscope: { model: 'fun-asr-realtime', apiKey: 'sk-dash-valid' }
    })
    core.updateLlmConfig({ baseUrl: 'https://api.example.com/v1', model: 'gpt-test', apiKey: 'sk-test' })
    await core.enrollVoiceprint(makePcmMs(4000, 2000)) // "me" = +2000

    const session = core.createSession({ title: '时间轴零漂移测试', captureMode: 'mic' })
    await core.startAudioCapture(session.id)

    // 1. Initial 2000ms of interviewer (-2000)
    core.pushAudioPcm('mic', makePcmMs(2000, -2000))
    asrProvider.emitTranscript('mic', {
      text: '第一句面试官提问',
      startMs: 0,
      endMs: 2000,
      isFinal: true
    })
    await core.drainVoiceprint()

    // 2. Idle keepalive frames sent to cloud (5 * 160ms = 800ms NOT in local ring buffer)
    for (let i = 0; i < 5; i += 1) {
      asrProvider.simulateKeepaliveSent('mic', 160)
    }

    // 3. Candidate speaks 2000ms (+2000) -> ring buffer has [2000..4000], cloud reports [2800..4800]
    core.pushAudioPcm('mic', makePcmMs(2000, 2000))
    asrProvider.emitTranscript('mic', {
      text: '保活之后的我的回答',
      startMs: 2800,
      endMs: 4800,
      isFinal: true
    })
    await core.drainVoiceprint()

    // 4. Unexpected disconnect + reconnect -> cloud clock resets to 0, ring buffer is at 4000ms
    asrProvider.simulateUnexpectedClose('mic', 'code=1006')
    clock.advanceMs(1000)
    await flushAsync()
    expect(asrProvider.getActiveStream('mic')).toBeDefined()

    // Keepalive on new stream (320ms), then interviewer speaks 2000ms (-2000) -> ring buffer [4000..6000]
    asrProvider.simulateKeepaliveSent('mic', 160)
    asrProvider.simulateKeepaliveSent('mic', 160)
    core.pushAudioPcm('mic', makePcmMs(2000, -2000))
    asrProvider.emitTranscript('mic', {
      text: '重连之后的面试官追问',
      startMs: 320,
      endMs: 2320,
      isFinal: true
    })
    await core.drainVoiceprint()

    // High-confidence static voiceprint matched all 3 with 0 LLM calls
    expect(llmClient.completeRequests).toHaveLength(0)
    const detail = core.getSessionDetail(session.id)!
    expect(detail.transcriptSegments.map((s) => s.speaker)).toEqual(['interviewer', 'me', 'interviewer'])

    await core.stopAudioCapture()
    core.close()
  })

  it('uses static anchor voiceprint without centroid pollution and routes gray-zone/short/unenrolled segments to lightweight AI without blocking streaming QA', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const asrProvider = new FakeAsrProvider()
    const llmClient = new FakeLlmClient()
    const voiceprintMatcher = new FakeVoiceprintMatcher()
    const clock = new FakeClock('2026-12-06T13:10:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, asrProvider, llmClient, voiceprintMatcher, clock }
    })
    core.updateAsrConfig({
      provider: 'dashscope',
      dashscope: { model: 'fun-asr-realtime', apiKey: 'sk-dash-valid' }
    })
    core.updateLlmConfig({ baseUrl: 'https://api.example.com/v1', model: 'gpt-test', apiKey: 'sk-test' })
    const resume = core.createResume({ title: '资深后端简历', content: '秘密简历内容_不应出现在轻量认人请求中' })
    await core.enrollVoiceprint(makePcmMs(4000, 2000)) // threshold 0.55

    const session = core.createSession({
      title: '单麦轻量 AI 判别测试',
      captureMode: 'mic',
      resumeId: resume.id
    })
    const events: TranscriptStreamEvent[] = []
    core.onTranscriptStreamEvent((e) => events.push(e))
    await core.startAudioCapture(session.id)

    // Start an in-flight streaming Q&A answer
    const qaStreamPromise = llmClient.enqueueControlledStream()
    const askPromise = core.askQuestion({
      sessionId: session.id,
      questionText: '介绍一下你们系统的微服务治理方案'
    })
    const qaCtrl = await qaStreamPromise
    qaCtrl.emitChunk('### 核心要点\n- 服务注册与熔断\n')

    // 1. High-confidence interviewer -> 0 latency, 0 completeChat calls
    core.pushAudioPcm('mic', makePcmMs(2000, -2000))
    asrProvider.emitTranscript('mic', {
      text: '你刚刚提到的熔断降级具体是怎么配置的？',
      startMs: 0,
      endMs: 2000,
      isFinal: true
    })
    await core.drainVoiceprint()
    expect(llmClient.completeRequests).toHaveLength(0)

    // 2. Gray-zone voiceprint (+500 => sim 0.60, within [0.43, 0.65] uncertain band) -> immediate unknown, then async lightweight AI -> 'me'
    llmClient.nextCompleteResponses.push('ME')
    core.pushAudioPcm('mic', makePcmMs(2000, 500))
    asrProvider.emitTranscript('mic', {
      text: '我们按接口 P99 延迟和错误率设了动态阈值。',
      startMs: 2000,
      endMs: 4000,
      isFinal: true
    })
    await core.drainVoiceprint()

    expect(events.some(e => e.type === 'final' && e.segment.startMs === 2000 && e.segment.speaker === 'unknown')).toBe(true)

    await flushAsync()

    // In-flight main Q&A MUST NOT be aborted by background lightweight speaker attribution
    expect(qaCtrl.aborted).toBe(false)
    qaCtrl.finish()
    await askPromise

    expect(llmClient.completeRequests).toHaveLength(1)
    const promptText = llmClient.completeRequests[0].messages.map((m) => String(m.content)).join('\n')
    core.updateSettings({ singleMicAiSpeakerEnabled: false })
    core.pushAudioPcm('mic', makePcmMs(2000, 500))
    asrProvider.emitTranscript('mic', {
      text: '熔断阈值怎么选择？', startMs: 4000, endMs: 6000, isFinal: true
    })
    await core.drainVoiceprint()
    await flushAsync()
    expect(core.getSessionDetail(session.id)!.transcriptSegments.at(-1)?.speaker).toBe('unknown')
    expect(llmClient.completeRequests).toHaveLength(1)
    expect(promptText).toContain('0.60') // voiceprint similarity hint
    expect(promptText).not.toContain('秘密简历内容') // lightweight: no resume

    const detail = core.getSessionDetail(session.id)!
    expect(detail.transcriptSegments[1].speaker).toBe('me')
    expect(
      events.some(
        (e) =>
          e.type === 'segmentUpdated' &&
          e.segmentId === detail.transcriptSegments[1].id &&
          e.speaker === 'me'
      )
    ).toBe(true)

    await core.stopAudioCapture()
    core.close()
  })

  it('coordinates single-mic silence trigger with pending AI attribution and supports manual speaker override', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const asrProvider = new FakeAsrProvider()
    const llmClient = new FakeLlmClient()
    const voiceprintMatcher = new FakeVoiceprintMatcher()
    const clock = new FakeClock('2026-12-06T13:20:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, asrProvider, llmClient, voiceprintMatcher, clock }
    })
    core.updateAsrConfig({
      provider: 'dashscope',
      dashscope: { model: 'fun-asr-realtime', apiKey: 'sk-dash-valid' }
    })
    core.updateLlmConfig({ baseUrl: 'https://api.example.com/v1', model: 'gpt-test', apiKey: 'sk-test' })
    core.updateSettings({
      silenceTriggerEnabled: true,
      silenceTimeoutMs: 600,
      minTriggerCharCount: 6,
      singleMicAiSpeakerEnabled: true
    })

    const session = core.createSession({ title: '停顿协调与手动纠偏测试', captureMode: 'mic' })
    await core.startAudioCapture(session.id)

    // 1. Short/unenrolled segment triggers immediately without blocking on AI attribution;
    //    unified [SKIP] gate lets the main LLM skip candidate self-speech while background AI still updates speaker label
    let resolveFirstAi!: (val: string) => void
    llmClient.nextCompleteHandlers.push(
      () => new Promise<string>((resolve) => { resolveFirstAi = resolve })
    )
    llmClient.nextChunks = ['[SKIP]']
    asrProvider.emitTranscript('mic', {
      text: '你是说怎么排查内存泄漏吗，我先说一下思路。',
      startMs: 0,
      endMs: 1500,
      isFinal: true
    })

    // Advance past silence timeout while AI attribution is still in flight -> main QA does NOT block
    clock.advanceMs(700)
    await flushAsync()
    expect(llmClient.streamRequests).toHaveLength(1)
    expect(core.getSessionDetail(session.id)!.qaRecords).toHaveLength(0)

    // Background AI attribution still resolves speaker to 'me' asynchronously
    resolveFirstAi('ME')
    await flushAsync()
    expect(core.getSessionDetail(session.id)!.transcriptSegments[0].speaker).toBe('me')

    // 2. Manual speaker override: switch seg[0] from 'me' to 'interviewer' -> persists and feeds next AI context
    const seg0Id = core.getSessionDetail(session.id)!.transcriptSegments[0].id
    const overridden = core.updateTranscriptSegmentSpeaker(session.id, seg0Id, 'interviewer')
    expect(overridden.speaker).toBe('interviewer')

    // 3. Next segment resolved by AI as INTERVIEWER -> silence trigger fires Q&A with unified [SKIP] gate
    clock.advanceMs(3000)
    llmClient.nextCompleteResponses.push('INTERVIEWER')
    llmClient.nextChunks = ['### 核心要点\n- 用 heapdump 定位引用链\n### 展开详述\n通过堆快照对比定位泄漏对象。']
    asrProvider.emitTranscript('mic', {
      text: '那线上 Node 服务出现内存泄漏怎么排查？',
      startMs: 3000,
      endMs: 5000,
      isFinal: true
    })
    clock.advanceMs(700)
    await flushAsync(40)

    // Second completeChat context should include the manually corrected speaker ('面试官') for seg0
    const secondPrompt = llmClient.completeRequests[1].messages.map((m) => String(m.content)).join('\n')
    expect(secondPrompt).toContain('面试官：你是说怎么排查内存泄漏吗')

    // Silence trigger fired Q&A with unified [SKIP] (no [SKIP:ME] or [SKIP:INTERVIEWER])
    expect(llmClient.streamRequests).toHaveLength(2)
    expect(core.getSessionDetail(session.id)!.qaRecords).toHaveLength(1)
    const qaUserMsg = String(
      llmClient.streamRequests[1].messages[llmClient.streamRequests[1].messages.length - 1].content
    )
    expect(qaUserMsg).toContain(`单个字符 ${SKIP_GATE_TOKEN}`)
    expect(qaUserMsg).not.toContain('[SKIP:ME]')
    expect(qaUserMsg).not.toContain('[SKIP:INTERVIEWER]')

    await core.stopAudioCapture()
    core.close()
  })

  it('migrates legacy 4-mode singleMicSpeakerMode setting cleanly on startup', () => {
    const dbPath = createTempDbPath()
    const rawDb = openDatabase(dbPath)
    rawDb
      .prepare('INSERT INTO app_settings (key, value_json) VALUES (?, ?)')
      .run('app', JSON.stringify({ singleMicSpeakerMode: 'voiceprint_only' }))
    rawDb.close()

    const desktopHost = new FakeDesktopHost()
    const core1 = createApplicationCore({ dbPath, ports: { desktopHost } })
    expect(core1.getSettings().singleMicAiSpeakerEnabled).toBe(false)
    expect(core1.getSettings().transcriptPolishLevel).toBe('off')
    core1.close()

    const rawDb2 = openDatabase(dbPath)
    rawDb2
      .prepare('UPDATE app_settings SET value_json = ? WHERE key = ?')
      .run(JSON.stringify({ singleMicSpeakerMode: 'voiceprint_first' }), 'app')
    rawDb2.close()

    const core2 = createApplicationCore({ dbPath, ports: { desktopHost } })
    expect(core2.getSettings().singleMicAiSpeakerEnabled).toBe(true)
    core2.close()
  })

  it.each(['耳机', '拖尾结束'])('双路%s允许识别中复用相同词句', async mode => {
    const asrProvider = new FakeAsrProvider()
    const clock = new FakeClock()
    const core = createApplicationCore({
      dbPath: ':memory:', ports: { desktopHost: new FakeDesktopHost(), asrProvider, clock }
    })
    core.updateAsrConfig({ provider: 'dashscope', dashscope: { model: 'fun-asr-realtime', apiKey: 'test' } })
    core.updateSettings({ transcribeMyVoice: true })
    const session = core.createSession({ title: '双路', captureMode: 'dual' })
    const events: TranscriptStreamEvent[] = []
    core.onTranscriptStreamEvent(e => events.push(e))
    await core.startAudioCapture(session.id)
    for (let i = 0; i < 12; i++) {
      clock.advanceMs(40)
      core.pushAudioPcm('system', makeSinePcmMs(40, 12000))
      core.pushAudioPcm('mic', makePcmMs(40, mode === '耳机' ? 0 : 3000))
    }
    const interim = { text: '分布式事务的实现方式', startMs: 0, endMs: 480, isFinal: false }
    asrProvider.emitTranscript('system', interim)
    if (mode === '拖尾结束') clock.advanceMs(201)
    asrProvider.emitTranscript('mic', interim)
    expect(events).toContainEqual(expect.objectContaining({ type: 'interim', channel: 'mic', text: interim.text }))
    core.close()
  })

  it('suppresses dual-mode speaker echo via audio gate, interim dedup, and bidirectional retraction with voiceprint protection', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const asrProvider = new FakeAsrProvider()
    const voiceprintMatcher = new FakeVoiceprintMatcher()
    const clock = new FakeClock('2026-12-06T14:00:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, asrProvider, voiceprintMatcher, clock }
    })
    core.updateAsrConfig({
      provider: 'dashscope',
      dashscope: { model: 'fun-asr-realtime', apiKey: 'sk-dash-valid' }
    })
    core.updateSettings({ transcribeMyVoice: true })
    await core.enrollVoiceprint(makePcmMs(4000, 2000)) // "me" = +2000

    const session = core.createSession({ title: '双路外放防重测试', captureMode: 'dual' })
    const events: TranscriptStreamEvent[] = []
    core.onTranscriptStreamEvent((e) => events.push(e))
    await core.startAudioCapture(session.id)

    // 1. Audio gate softly attenuates speaker echo on mic channel while system audio is active
    core.pushAudioPcm('system', makeSinePcmMs(40, 12_000))
    core.pushAudioPcm('mic', makeSinePcmMs(40, 3_000))
    const micStream = asrProvider.getActiveStream('mic')!
    expect(computePcmRms(micStream.receivedChunks[0])).toBeLessThan(0.002)

    // 2. Interim suppression: mic interim matching system interim is NOT emitted
    asrProvider.emitTranscript('system', {
      text: '请讲一下你对分布式事务的理解',
      startMs: 1000,
      endMs: 2200,
      isFinal: false
    })
    asrProvider.emitTranscript('mic', {
      text: '你对分布式事务的理解',
      startMs: 1100,
      endMs: 2200,
      isFinal: false
    })
    await core.drainVoiceprint()
    const micInterims = events.filter((e) => e.type === 'interim' && e.channel === 'mic')
    expect(micInterims).toHaveLength(0)

    // 2b. Distorted early mic interim that initially passed MUST be cleared via interimCleared when final echo is dropped
    asrProvider.emitTranscript('mic', {
      text: '水库的交易你是',
      startMs: 1200,
      endMs: 1800,
      isFinal: false
    })
    await core.drainVoiceprint()
    asrProvider.emitTranscript('system', {
      text: '数据库的校验你是怎么验证的？',
      startMs: 1000,
      endMs: 2800,
      isFinal: true
    })
    asrProvider.emitTranscript('mic', {
      text: '数据库的校验你是怎么验证的',
      startMs: 1200,
      endMs: 2850,
      isFinal: true
    })
    await core.drainVoiceprint()
    expect(events.some((e) => e.type === 'interimCleared' && e.channel === 'mic')).toBe(true)

    // 3. Bidirectional retraction: mic finalizes 400ms BEFORE system finalizes a fresh sentence (non-me echo audio)
    clock.advanceMs(9000)
    core.pushAudioPcm('system', makeSinePcmMs(40, 0)) // system quiet
    core.pushAudioPcm('mic', makePcmMs(2000, -2000)) // interviewer voiceprint in ring buffer
    asrProvider.emitTranscript('mic', {
      text: '请讲一下微服务链路追踪怎么落地',
      startMs: 0,
      endMs: 2000,
      isFinal: true
    })
    await core.drainVoiceprint()
    const echoSegId = core.getSessionDetail(session.id)!.transcriptSegments.at(-1)!.id

    clock.advanceMs(400)
    asrProvider.emitTranscript('system', {
      text: '请讲一下微服务链路追踪怎么落地以及采样策略？',
      startMs: 10_000,
      endMs: 12_200,
      isFinal: true
    })

    expect(core.getSessionDetail(session.id)!.transcriptSegments.some(s => s.id === echoSegId)).toBe(true)
    asrProvider.emitTranscript('system', {
      text: '请讲一下微服务链路追踪怎么落地以及采样策略？',
      startMs: 100, endMs: 2200, isFinal: true
    })

    // Earlier mic echo segment must be retracted from DB and broadcast as segmentRemoved
    const afterRetract = core.getSessionDetail(session.id)!
    expect(afterRetract.transcriptSegments.some((s) => s.id === echoSegId)).toBe(false)
    expect(afterRetract.transcriptSegments.every((s) => s.speaker === 'interviewer')).toBe(true)
    expect(events.some((e) => e.type === 'segmentRemoved' && e.segmentId === echoSegId)).toBe(true)

    // 4. High-confidence "me" voiceprint protects genuine candidate repetition from retraction
    clock.advanceMs(6000)
    core.pushAudioPcm('mic', makePcmMs(2000, 2000)) // high-confidence "me" (+2000)
    asrProvider.emitTranscript('mic', {
      text: '分布式锁怎么实现自动续期',
      startMs: 2040,
      endMs: 4040,
      isFinal: true
    })
    await core.drainVoiceprint()
    clock.advanceMs(300)
    asrProvider.emitTranscript('system', {
      text: '分布式锁怎么实现自动续期？',
      startMs: 2040,
      endMs: 4040,
      isFinal: true
    })
    const protectedSegments = core.getSessionDetail(session.id)!.transcriptSegments
    expect(protectedSegments.some((s) => s.speaker === 'me' && s.text.includes('分布式锁'))).toBe(true)

    await core.stopAudioCapture()
    core.close()
  })

  it('supports 3-tier AI transcript polish in both dual and single-mic modes, merges speaker+polish into 1 call, and discards polish for retracted echo', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const asrProvider = new FakeAsrProvider()
    const llmClient = new FakeLlmClient()
    const voiceprintMatcher = new FakeVoiceprintMatcher()
    const clock = new FakeClock('2026-12-06T15:00:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, asrProvider, llmClient, voiceprintMatcher, clock }
    })
    core.updateAsrConfig({
      provider: 'dashscope',
      dashscope: { model: 'fun-asr-realtime', apiKey: 'sk-dash-valid' },
      hotwords: ['Kubernetes', 'Redis']
    })
    core.updateLlmConfig({ baseUrl: 'https://api.example.com/v1', model: 'gpt-test', apiKey: 'sk-test' })

    // 1. Dual mode with polish = 'standard' polishes both interviewer and me, includes hotwords
    core.updateSettings({
      transcribeMyVoice: true,
      keywordTriggerEnabled: true,
      triggerPhrases: ['我想想'],
      transcriptPolishLevel: 'standard'
    })
    const dualSession = core.createSession({
      title: '双路精修测试',
      captureMode: 'dual',
      hotwords: ['Envoy']
    })
    const events: TranscriptStreamEvent[] = []
    core.onTranscriptStreamEvent((e) => events.push(e))
    await core.startAudioCapture(dualSession.id)

    llmClient.nextCompleteResponses.push('请介绍一下 Kubernetes 中 Envoy 的流量治理机制？')
    asrProvider.emitTranscript('system', {
      text: '呃，那个请介绍一下库伯内特斯中安沃伊的流量治理机制',
      startMs: 0,
      endMs: 2500,
      isFinal: true
    })
    // Immediate raw display before async polish finishes
    expect(core.getSessionDetail(dualSession.id)!.transcriptSegments[0].text).toContain('库伯内特斯')

    await flushAsync()
    const dualDetail = core.getSessionDetail(dualSession.id)!
    expect(dualDetail.transcriptSegments[0].rawText).toContain('库伯内特斯')
    expect(dualDetail.transcriptSegments[0].text).toBe('请介绍一下 Kubernetes 中 Envoy 的流量治理机制？')
    const polishPrompt = llmClient.completeRequests[0].messages.map((m) => String(m.content)).join('\n')
    expect(polishPrompt).toContain('标准')
    expect(polishPrompt).toContain('Kubernetes')
    expect(polishPrompt).toContain('Envoy')

    // Keyword trigger still works immediately even with polish enabled
    llmClient.nextCompleteResponses.push('我想想，这个问题可以从三层回答。')
    asrProvider.emitTranscript('mic', {
      text: '嗯我想想这个问题可以从三层回答',
      startMs: 3000,
      endMs: 4500,
      isFinal: true
    })
    await flushAsync()
    expect(llmClient.streamRequests).toHaveLength(1)

    // Retracted mic echo discards late polish result
    expect(core.getSessionDetail(dualSession.id)!.qaRecords[0].questionText).toContain('库伯内特斯')
    clock.advanceMs(6000)
    let resolveLatePolish!: (val: string) => void
    llmClient.nextCompleteHandlers.push(
      () => new Promise<string>((resolve) => { resolveLatePolish = resolve })
    )
    asrProvider.emitTranscript('mic', {
      text: '请介绍一下 Redis 集群槽位分配机制',
      startMs: 9000,
      endMs: 11000,
      isFinal: true
    })
    const echoId = core.getSessionDetail(dualSession.id)!.transcriptSegments.at(-1)!.id
    // Let post-processor dequeue and enter completeChat before system audio retracts the echo
    await flushAsync(10)
    // System audio retracts that echo while polish is in-flight
    llmClient.nextCompleteResponses.push('请介绍一下 Redis 集群的槽位分配机制。')
    asrProvider.emitTranscript('system', {
      text: '请介绍一下 Redis 集群槽位分配机制？',
      startMs: 9100,
      endMs: 11200,
      isFinal: true
    })
    resolveLatePolish('精修后的已撤回回声')
    await flushAsync()
    expect(core.getSessionDetail(dualSession.id)!.transcriptSegments.some((s) => s.id === echoId)).toBe(false)

    await core.stopAudioCapture()

    // 2. Single-mic mode with polish = 'advanced' + AI speaker enabled -> merged into 1 completeChat call
    core.updateSettings({
      singleMicAiSpeakerEnabled: true,
      transcriptPolishLevel: 'advanced'
    })
    const micSession = core.createSession({ title: '单麦合并请求测试', captureMode: 'mic' })
    await core.startAudioCapture(micSession.id)

    const beforeCount = llmClient.completeRequests.length
    llmClient.nextCompleteResponses.push(
      JSON.stringify({ speaker: 'ME', text: '我们在网关层通过限流和熔断保障了核心链路稳定性。' })
    )
    asrProvider.emitTranscript('mic', {
      text: '就是说我们其实在网关层那边做了限流还有熔断来保证核心链路稳定',
      startMs: 0,
      endMs: 2500,
      isFinal: true
    })
    await flushAsync()

    expect(llmClient.completeRequests.length - beforeCount).toBe(1)
    const mergedReqPrompt = llmClient.completeRequests
      .at(-1)!
      .messages.map((m) => String(m.content))
      .join('\n')
    expect(mergedReqPrompt).toContain('高级')

    const micSeg = core.getSessionDetail(micSession.id)!.transcriptSegments[0]
    expect(micSeg.speaker).toBe('me')
    expect(micSeg.text).toBe('我们在网关层通过限流和熔断保障了核心链路稳定性。')

    await core.stopAudioCapture()
    core.close()
  })
})

it('同文定稿按到达次序写入，故障降级且停止采集后丢弃迟到评分', async () => {
  const matcher = new FakeVoiceprintMatcher()
  const asrProvider = new FakeAsrProvider()
  const core = createApplicationCore({
    dbPath: ':memory:', ports: { desktopHost: new FakeDesktopHost(), asrProvider, voiceprintMatcher: matcher }
  })
  core.updateAsrConfig({ provider: 'dashscope', dashscope: { model: 'fun-asr-realtime', apiKey: 'lab' } })
  await core.enrollVoiceprint(makePcmMs(4000, 2000))
  const { id } = core.createSession({ title: '异步声纹', captureMode: 'mic' })
  await core.startAudioCapture(id)
  const score = matcher.score.bind(matcher)
  let release!: () => void
  matcher.score = async (...args) => {
    await new Promise<void>(resolve => { release = resolve })
    return score(...args)
  }
  const emit = (startMs: number, value: number) => {
    core.pushAudioPcm('mic', makePcmMs(1500, value))
    asrProvider.emitTranscript('mic', { startMs, endMs: startMs + 1500, isFinal: true, text: '怎么优化？' })
  }
  emit(0, 2000)
  const first = release
  matcher.score = async () => { throw new Error('声纹推理超时') }
  emit(1500, -2000)
  matcher.score = score
  emit(3000, -2000)
  first()
  await core.drainVoiceprint()
  const speakers = () => core.getSessionDetail(id)!.transcriptSegments.map(s => s.speaker)
  expect(speakers()).toEqual(['me', 'unknown', 'interviewer'])
  matcher.score = async (...args) => {
    await new Promise<void>(resolve => { release = resolve })
    return score(...args)
  }
  emit(4500, 2000)
  await core.stopAudioCapture()
  await core.startAudioCapture(id)
  release()
  await flushAsync()
  expect(speakers()).toHaveLength(3)
  core.close()
})
