import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { TranscriptStreamEvent } from '@shared/domain'
import { createApplicationCore } from '../../src/main/core/app-core'
import { LiveSpeakerTracker } from '../../src/main/core/live-speaker-tracker'
import { extractActiveSpeechPcm, hasActiveSpeech } from '../../src/main/core/pcm-vad'
import { conditionRealAudioSamples } from '../../src/main/adapters/sherpa-voiceprint-matcher'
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

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('ApplicationCore — Local Voiceprint Profile & Single-Mic Speaker Attribution', () => {
  it('enrolls, persists across restarts, calibrates similarity, updates threshold, and deletes voiceprint profile', () => {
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

    // Reject enrollment audio shorter than 3 seconds
    expect(() => core.enrollVoiceprint(makePcmMs(2000, 2000))).toThrow(/3/)

    // Enroll 4s of "me" audio (flexible user-controlled duration)
    const enrolled = core.enrollVoiceprint(makePcmMs(4000, 2000), { name: '办公室麦克风' })
    expect(enrolled.enrolled).toBe(true)
    expect(enrolled.name).toBe('办公室麦克风')
    expect(enrolled.profiles).toHaveLength(1)
    expect(enrolled.embeddingDim).toBe(4)
    expect(enrolled.updatedAt).toBe('2026-12-06T12:00:00.000Z')

    // Verify similarity against "me", blended (0.6), and "interviewer" (0.0)
    const meResult = core.verifyVoiceprint(makePcmMs(1500, 2000))
    expect(meResult.similarity).toBeCloseTo(1, 3)
    expect(meResult.matched).toBe(true)

    const blendedResult = core.verifyVoiceprint(makePcmMs(1500, 500))
    expect(blendedResult.similarity).toBeCloseTo(0.6, 3)
    expect(blendedResult.matched).toBe(true) // 0.6 >= 0.55

    const interviewerResult = core.verifyVoiceprint(makePcmMs(1500, -2000))
    expect(interviewerResult.similarity).toBeCloseTo(0, 3)
    expect(interviewerResult.matched).toBe(false)

    // Raise threshold to 0.70 -> blended (0.60) no longer matches
    const updated = core.updateVoiceprintThreshold(0.7)
    expect(updated.threshold).toBe(0.7)
    expect(core.verifyVoiceprint(makePcmMs(1500, 500)).matched).toBe(false)
    core.close()

    // Restart and confirm SQLite persistence of embedding + threshold
    const restarted = createApplicationCore({
      dbPath,
      ports: { desktopHost, voiceprintMatcher, clock }
    })
    const reloaded = restarted.getVoiceprintProfile()
    expect(reloaded.enrolled).toBe(true)
    expect(reloaded.embeddingDim).toBe(4)
    expect(reloaded.threshold).toBe(0.7)
    expect(restarted.verifyVoiceprint(makePcmMs(1500, 2000)).matched).toBe(true)

    // Delete profile
    const deleted = restarted.deleteVoiceprint()
    expect(deleted.enrolled).toBe(false)
    expect(deleted.embeddingDim).toBe(0)
    restarted.close()
  })

  it('attributes single-mic final transcripts as me or interviewer using ring-buffer timestamp slices and cosine threshold', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const asrProvider = new FakeAsrProvider()
    const voiceprintMatcher = new FakeVoiceprintMatcher()
    const clock = new FakeClock('2026-12-06T12:10:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, asrProvider, voiceprintMatcher, clock }
    })
    core.updateAsrConfig({
      provider: 'dashscope',
      dashscope: { model: 'fun-asr-realtime', apiKey: 'sk-dash-valid' }
    })
    core.enrollVoiceprint(makePcmMs(8500, 2000)) // "me" = +2000

    const session = core.createSession({ title: '单麦声纹面试', captureMode: 'mic' })
    const events: TranscriptStreamEvent[] = []
    core.onTranscriptStreamEvent((e) => events.push(e))

    await core.startAudioCapture(session.id)

    // Push 2000ms of interviewer audio (-2000), then 2000ms of "me" audio (+2000)
    core.pushAudioPcm('mic', makePcmMs(2000, -2000))
    core.pushAudioPcm('mic', makePcmMs(2000, 2000))

    asrProvider.emitTranscript('mic', {
      text: '请介绍一下你做过的分布式缓存架构设计？',
      startMs: 0,
      endMs: 2000,
      isFinal: true
    })
    asrProvider.emitTranscript('mic', {
      text: '我在上个项目里负责设计了多级缓存架构并落地。',
      startMs: 2000,
      endMs: 4000,
      isFinal: true
    })

    const detail = core.getSessionDetail(session.id)!
    expect(detail.transcriptSegments).toHaveLength(2)
    expect(detail.transcriptSegments[0].speaker).toBe('interviewer')
    expect(detail.transcriptSegments[1].speaker).toBe('me')

    const finalEvents = events.filter((e) => e.type === 'final')
    expect(finalEvents[0].segment.speaker).toBe('interviewer')
    expect(finalEvents[1].segment.speaker).toBe('me')

    await core.stopAudioCapture()
    core.close()
  })

  it('gracefully degrades to unknown for < 1.2s segments, out-of-bounds timestamps, and unenrolled profiles', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const asrProvider = new FakeAsrProvider()
    const voiceprintMatcher = new FakeVoiceprintMatcher()
    const clock = new FakeClock('2026-12-06T12:20:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, asrProvider, voiceprintMatcher, clock }
    })
    core.updateAsrConfig({
      provider: 'dashscope',
      dashscope: { model: 'fun-asr-realtime', apiKey: 'sk-dash-valid' }
    })

    const session = core.createSession({ title: '降级测试', captureMode: 'mic' })
    await core.startAudioCapture(session.id)

    // 1. Unenrolled profile -> unknown
    core.pushAudioPcm('mic', makePcmMs(2000, 2000))
    asrProvider.emitTranscript('mic', {
      text: '未录入声纹时的单麦转写片段',
      startMs: 0,
      endMs: 2000,
      isFinal: true
    })

    // Now enroll profile
    core.enrollVoiceprint(makePcmMs(8500, 2000))

    // 2. Short segment (< 1200ms) -> unknown
    core.pushAudioPcm('mic', makePcmMs(1000, 2000))
    asrProvider.emitTranscript('mic', {
      text: '好的明白',
      startMs: 2000,
      endMs: 3000,
      isFinal: true
    })

    // 3. Push 32s more audio so [0..2000] is evicted from 30s ring buffer -> out-of-bounds -> unknown
    core.pushAudioPcm('mic', makePcmMs(32_000, -2000))
    asrProvider.emitTranscript('mic', {
      text: '这是一句时间戳已经越界滑出环形缓冲的旧话',
      startMs: 0,
      endMs: 2000,
      isFinal: true
    })

    // 4. Partially evicted timestamp (buffer covers [5000..35000], segment [3500..7000] overlaps 2s > 1.2s) -> still out-of-bounds -> unknown
    asrProvider.emitTranscript('mic', {
      text: '这是一句前半段已滑出环形缓冲的部分越界话',
      startMs: 3500,
      endMs: 7000,
      isFinal: true
    })

    // 5. Future out-of-bounds timestamp -> unknown
    asrProvider.emitTranscript('mic', {
      text: '这是一句时间戳超过当前缓冲末尾的话',
      startMs: 50_000,
      endMs: 52_000,
      isFinal: true
    })

    const detail = core.getSessionDetail(session.id)!
    expect(detail.transcriptSegments.map((s) => s.speaker)).toEqual([
      'unknown',
      'unknown',
      'unknown',
      'unknown',
      'unknown'
    ])

    await core.stopAudioCapture()
    core.close()
  })

  it('prevents silence auto-trigger on me-attributed segments in single-mic mode while keeping keyword trigger and [SKIP] gate', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const asrProvider = new FakeAsrProvider()
    const llmClient = new FakeLlmClient()
    const voiceprintMatcher = new FakeVoiceprintMatcher()
    const clock = new FakeClock('2026-12-06T12:30:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, asrProvider, llmClient, voiceprintMatcher, clock }
    })
    core.updateLlmConfig({ baseUrl: 'https://api.example.com/v1', model: 'gpt-test', apiKey: 'sk-test' })
    core.updateAsrConfig({
      provider: 'dashscope',
      dashscope: { model: 'fun-asr-realtime', apiKey: 'sk-dash-valid' }
    })
    core.updateSettings({
      silenceTriggerEnabled: true,
      keywordTriggerEnabled: true,
      silenceTimeoutMs: 1200,
      minTriggerCharCount: 6
    })
    core.enrollVoiceprint(makePcmMs(8500, 2000)) // "me" = +2000

    const session = core.createSession({ title: '单麦防误触', captureMode: 'mic' })
    await core.startAudioCapture(session.id)

    // Candidate ("me") speaks a question-like sentence -> attributed as "me" -> silence MUST NOT trigger
    core.pushAudioPcm('mic', makePcmMs(2000, 2000))
    asrProvider.emitTranscript('mic', {
      text: '你是说分布式锁怎么实现续期吗，我来回答一下。',
      startMs: 0,
      endMs: 2000,
      isFinal: true
    })
    clock.advanceMs(2000)
    await Promise.resolve()
    expect(llmClient.streamRequests).toHaveLength(0)

    // Interviewer speaks a question -> attributed as "interviewer" -> silence triggers with [SKIP] gate intact
    llmClient.nextChunks = ['## 精简要点\n- 使用 Watchdog 自动续期\n## 详细展开\n在 Redisson 中通过看门狗机制实现。']
    core.pushAudioPcm('mic', makePcmMs(2000, -2000))
    asrProvider.emitTranscript('mic', {
      text: '请讲一下 Redis 分布式锁怎么实现自动续期？',
      startMs: 2000,
      endMs: 4000,
      isFinal: true
    })
    clock.advanceMs(1500)
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(llmClient.streamRequests).toHaveLength(1)
    const messages = llmClient.streamRequests[0].messages
    const userPrompt = String(messages[messages.length - 1].content)
    expect(userPrompt).toContain('[SKIP]')

    const detail = core.getSessionDetail(session.id)!
    expect(detail.qaRecords).toHaveLength(1)
    expect(detail.qaRecords[0].questionText).toContain('Redis 分布式锁')

    // Keyword trigger still works even when voiceprint attributes segments
    clock.advanceMs(3000)
    llmClient.nextChunks = ['## 精简要点\n- 基于跳表实现\n## 详细展开\nZSet 底层采用压缩列表或跳表。']
    core.pushAudioPcm('mic', makePcmMs(2000, -2000))
    asrProvider.emitTranscript('mic', {
      text: 'ZSet 的底层数据结构是什么',
      startMs: 4000,
      endMs: 6000,
      isFinal: true
    })
    core.pushAudioPcm('mic', makePcmMs(1500, 2000))
    asrProvider.emitTranscript('mic', {
      text: '我想想',
      startMs: 6000,
      endMs: 7500,
      isFinal: true
    })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(llmClient.streamRequests).toHaveLength(2)

    await core.stopAudioCapture()
    core.close()
  })

  it('preserves threshold on re-enrollment and degrades to unknown when extractor throws', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const asrProvider = new FakeAsrProvider()
    const voiceprintMatcher = new FakeVoiceprintMatcher()
    const clock = new FakeClock('2026-12-06T12:40:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, asrProvider, voiceprintMatcher, clock }
    })
    core.updateAsrConfig({
      provider: 'dashscope',
      dashscope: { model: 'fun-asr-realtime', apiKey: 'sk-dash-valid' }
    })

    const enrolled = core.enrollVoiceprint(makePcmMs(8500, 2000))
    core.updateVoiceprintThreshold(0.68)
    const reEnrolled = core.enrollVoiceprint(makePcmMs(9000, 2000), {
      profileId: enrolled.activeProfileId!
    })
    expect(reEnrolled.threshold).toBe(0.68)

    const session = core.createSession({ title: '异常处理测试', captureMode: 'mic' })
    await core.startAudioCapture(session.id)

    voiceprintMatcher.customExtractor = () => {
      throw new Error('simulated ONNX inference failure')
    }
    core.pushAudioPcm('mic', makePcmMs(2000, 2000))
    asrProvider.emitTranscript('mic', {
      text: '推理报错时应该降级为未区分而不是中断会话',
      startMs: 0,
      endMs: 2000,
      isFinal: true
    })

    const detail = core.getSessionDetail(session.id)!
    expect(detail.transcriptSegments).toHaveLength(1)
    expect(detail.transcriptSegments[0].speaker).toBe('unknown')

    await core.stopAudioCapture()
    core.close()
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

    // Create two profiles (e.g. mic recording + imported audio file)
    const first = core.enrollVoiceprint(makePcmMs(4000, 2000), { name: '笔记本麦克风' })
    const firstId = first.activeProfileId!
    clock.advanceMs(1000)
    const second = core.enrollVoiceprint(makePcmMs(5000, -2000), { name: '导入录音样本' })
    const secondId = second.activeProfileId!

    expect(second.profiles).toHaveLength(2)
    expect(second.activeProfileId).toBe(secondId)
    expect(core.verifyVoiceprint(makePcmMs(1500, -2000)).matched).toBe(true)
    expect(core.verifyVoiceprint(makePcmMs(1500, 2000)).matched).toBe(false)

    // Switch back to first profile
    const switched = core.selectVoiceprint(firstId)
    expect(switched.activeProfileId).toBe(firstId)
    expect(switched.name).toBe('笔记本麦克风')
    expect(core.verifyVoiceprint(makePcmMs(1500, 2000)).matched).toBe(true)

    // Deleting active profile falls back to remaining profile
    const afterDelete = core.deleteVoiceprint(firstId)
    expect(afterDelete.profiles).toHaveLength(1)
    expect(afterDelete.activeProfileId).toBe(secondId)

    // Delete model & re-download with progress
    const deletedModel = core.deleteVoiceprintModel()
    expect(deletedModel.modelStatus).toBe('missing')
    expect(deletedModel.modelSizeBytes).toBeNull()

    const progressEvents: number[] = []
    const downloaded = await core.downloadVoiceprintModel((p) => {
      if (p.percent !== null) progressEvents.push(p.percent)
    })
    expect(downloaded.modelStatus).toBe('ready')
    expect(progressEvents).toEqual([50, 100, 100])

    core.close()
  })

  it('trims silence with PCM energy VAD while preserving constant active speech and quiet fallback', () => {
    // 1. Trims leading/trailing silence with 20ms hangover on each side
    const padded = Buffer.concat([makePcmMs(600, 0), makePcmMs(1000, 2000), makePcmMs(600, 0)])
    const trimmed = extractActiveSpeechPcm(padded)
    expect(trimmed.totalMs).toBe(2200)
    expect(trimmed.activeMs).toBe(1040)
    expect(trimmed.pcm.length).toBe(1040 * 32)
    expect(hasActiveSpeech(padded, 600)).toBe(true)

    // 2. Constant-amplitude active speech is preserved untouched (adaptive gate must not drop it)
    const constantLoud = makePcmMs(2000, 2000)
    expect(extractActiveSpeechPcm(constantLoud).pcm.length).toBe(constantLoud.length)
    const constantMid = makePcmMs(1500, 500)
    expect(extractActiveSpeechPcm(constantMid).pcm.length).toBe(constantMid.length)

    // 3. Adaptive noise gate trims low background noise when clip has dynamic speech range
    const noisySpeech = Buffer.concat([
      makePcmMs(600, 300), // low noise floor (~0.009 > 0.006)
      makePcmMs(1000, 4000), // loud speech (~0.122)
      makePcmMs(600, 300)
    ])
    const denoised = extractActiveSpeechPcm(noisySpeech)
    expect(denoised.activeMs).toBe(1040)

    // 4. Pure silence falls back to original buffer in extractActiveSpeechPcm but fails hasActiveSpeech
    const silence = makePcmMs(1000, 0)
    const fallback = extractActiveSpeechPcm(silence)
    expect(fallback.pcm.length).toBe(silence.length)
    expect(fallback.activeMs).toBe(1000)
    expect(hasActiveSpeech(silence, 200)).toBe(false)
  })

  it('adapts to interviewer voiceprint in-session for ambiguous samples and resets on restart', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const asrProvider = new FakeAsrProvider()
    const voiceprintMatcher = new FakeVoiceprintMatcher()
    const clock = new FakeClock('2026-12-06T13:00:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, asrProvider, voiceprintMatcher, clock }
    })
    core.updateAsrConfig({
      provider: 'dashscope',
      dashscope: { model: 'fun-asr-realtime', apiKey: 'sk-dash-valid' }
    })
    core.enrollVoiceprint(makePcmMs(4000, 2000)) // "me" = [1, 0, 0, 0], threshold = 0.55

    const session = core.createSession({ title: '双参考自适应测试', captureMode: 'mic' })
    await core.startAudioCapture(session.id)

    // Before learning interviewer centroid, ambiguous sample (+500 -> [0.6, 0.8, 0, 0], meSim=0.60 >= 0.55) -> me
    core.pushAudioPcm('mic', makePcmMs(1500, 500))
    asrProvider.emitTranscript('mic', {
      text: '自适应前的模糊片段',
      startMs: 0,
      endMs: 1500,
      isFinal: true
    })

    // High-confidence interviewer sample (-2000 -> [0, 1, 0, 0], meSim=0.0 <= 0.47) teaches centroid
    core.pushAudioPcm('mic', makePcmMs(1500, -2000))
    asrProvider.emitTranscript('mic', {
      text: '请你讲讲分布式事务的两阶段提交原理',
      startMs: 1500,
      endMs: 3000,
      isFinal: true
    })

    // Same ambiguous sample (+500 -> [0.6, 0.8, 0, 0]): intSim=0.80 > meSim+0.03 (0.63) -> interviewer
    core.pushAudioPcm('mic', makePcmMs(1500, 500))
    asrProvider.emitTranscript('mic', {
      text: '自适应后的模糊片段',
      startMs: 3000,
      endMs: 4500,
      isFinal: true
    })

    let detail = core.getSessionDetail(session.id)!
    expect(detail.transcriptSegments.map((s) => s.speaker)).toEqual(['me', 'interviewer', 'interviewer'])

    // Restarting capture resets session adaptation -> ambiguous sample reverts to me
    await core.stopAudioCapture()
    clock.advanceMs(5000)
    await core.startAudioCapture(session.id)

    core.pushAudioPcm('mic', makePcmMs(1500, 500))
    asrProvider.emitTranscript('mic', {
      text: '重启会话后的模糊片段',
      startMs: 0,
      endMs: 1500,
      isFinal: true
    })

    detail = core.getSessionDetail(session.id)!
    const afterRestart = detail.transcriptSegments.find((s) => s.text === '重启会话后的模糊片段')
    expect(afterRestart?.speaker).toBe('me')

    await core.stopAudioCapture()
    core.close()
  })

  it('attributes live interim transcripts and splits mid-utterance speaker flips with word-timing and prefix tail reconciliation', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const asrProvider = new FakeAsrProvider()
    const voiceprintMatcher = new FakeVoiceprintMatcher()
    const clock = new FakeClock('2026-12-06T13:10:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, asrProvider, voiceprintMatcher, clock }
    })
    core.updateAsrConfig({
      provider: 'dashscope',
      dashscope: { model: 'fun-asr-realtime', apiKey: 'sk-dash-valid' }
    })
    core.enrollVoiceprint(makePcmMs(4000, 2000)) // "me" = +2000

    const session = core.createSession({ title: '实时流式切分测试', captureMode: 'mic' })
    const events: TranscriptStreamEvent[] = []
    core.onTranscriptStreamEvent((e) => events.push(e))
    await core.startAudioCapture(session.id)

    // Part 1: Mid-utterance flip with DashScope word-timing tail reconciliation
    // Interim arrives before 1100ms lock -> unknown, then audio reaches 1100ms -> live lock re-emits interim as interviewer
    core.pushAudioPcm('mic', makePcmMs(600, -2000))
    asrProvider.emitTranscript('mic', {
      text: '请介绍一下',
      startMs: 0,
      endMs: 600,
      isFinal: false
    })
    core.pushAudioPcm('mic', makePcmMs(600, -2000)) // total 1200ms -> locks as interviewer
    asrProvider.emitTranscript('mic', {
      text: '请介绍一下Redis持久化机制',
      startMs: 0,
      endMs: 1800,
      isFinal: false
    })
    core.pushAudioPcm('mic', makePcmMs(600, -2000)) // total 1800ms -> still interviewer

    const interviewerInterims = events.filter(
      (e): e is Extract<TranscriptStreamEvent, { type: 'interim' }> =>
        e.type === 'interim' && e.speaker === 'interviewer'
    )
    expect(interviewerInterims.length).toBeGreaterThanOrEqual(2)

    // Candidate ("me") immediately takes over without pause -> 350ms hops detect & confirm flip
    for (let i = 0; i < 6; i += 1) {
      core.pushAudioPcm('mic', makePcmMs(350, 2000))
    }

    // Subsequent interim after flip strips committed interviewer prefix and tags as "me"
    asrProvider.emitTranscript('mic', {
      text: '请介绍一下Redis持久化机制，好的我来回答RDB和AOF',
      startMs: 0,
      endMs: 3900,
      isFinal: false
    })
    const meInterims = events.filter(
      (e): e is Extract<TranscriptStreamEvent, { type: 'interim' }> =>
        e.type === 'interim' && e.speaker === 'me'
    )
    expect(meInterims.length).toBeGreaterThanOrEqual(1)
    expect(meInterims[meInterims.length - 1].text).toBe('好的我来回答RDB和AOF')

    // Final arrives with DashScope word timings -> reconciles tail cleanly
    asrProvider.emitTranscript('mic', {
      text: '请介绍一下Redis持久化机制，好的我来回答RDB和AOF的区别。',
      startMs: 0,
      endMs: 3900,
      isFinal: true,
      words: [
        { text: '请介绍一下', startMs: 0, endMs: 800 },
        { text: 'Redis持久化机制，', startMs: 800, endMs: 1800 },
        { text: '好的我来回答', startMs: 2200, endMs: 3100 },
        { text: 'RDB和AOF的区别。', startMs: 3100, endMs: 3900 }
      ]
    })

    // Part 2: Mid-utterance flip WITHOUT word timings (prefix fallback)
    const offsetMs = 3900
    for (let i = 0; i < 6; i += 1) {
      core.pushAudioPcm('mic', makePcmMs(350, -2000))
    }
    asrProvider.emitTranscript('mic', {
      text: '那AOF重写怎么触发？',
      startMs: offsetMs,
      endMs: offsetMs + 2100,
      isFinal: false
    })
    for (let i = 0; i < 6; i += 1) {
      core.pushAudioPcm('mic', makePcmMs(350, 2000))
    }
    asrProvider.emitTranscript('mic', {
      text: '那AOF重写怎么触发？通过BGREWRITEAOF触发后台子进程重写。',
      startMs: offsetMs,
      endMs: offsetMs + 4200,
      isFinal: true
    })

    const detail = core.getSessionDetail(session.id)!
    expect(detail.transcriptSegments.map((s) => ({ speaker: s.speaker, text: s.text }))).toEqual([
      { speaker: 'interviewer', text: '请介绍一下Redis持久化机制' },
      { speaker: 'me', text: '好的我来回答RDB和AOF的区别。' },
      { speaker: 'interviewer', text: '那AOF重写怎么触发？' },
      { speaker: 'me', text: '通过BGREWRITEAOF触发后台子进程重写。' }
    ])

    await core.stopAudioCapture()
    core.close()
  })

  it('rejects high-ZCR broadband hiss and clicks in PCM VAD while retaining normal speech', () => {
    const makeAlternatingHissMs = (durationMs: number, amplitude: number): Buffer => {
      const samples = Math.floor(durationMs * 16)
      const buf = Buffer.allocUnsafe(samples * 2)
      for (let i = 0; i < samples; i += 1) {
        buf.writeInt16LE(i % 2 === 0 ? amplitude : -amplitude, i * 2)
      }
      return buf
    }
    const makeSinePcmMs = (durationMs: number, freqHz: number, amplitude: number): Buffer => {
      const samples = Math.floor(durationMs * 16)
      const buf = Buffer.allocUnsafe(samples * 2)
      for (let i = 0; i < samples; i += 1) {
        const val = Math.round(amplitude * Math.sin((2 * Math.PI * freqHz * i) / 16000))
        buf.writeInt16LE(val, i * 2)
      }
      return buf
    }

    // Pure high-ZCR hiss (zcr = 1.0 > 0.45) is rejected by hasActiveSpeech
    const pureHiss = makeAlternatingHissMs(1000, 4000)
    expect(hasActiveSpeech(pureHiss, 200)).toBe(false)

    // Speech (220Hz sine, zcr ~ 0.027) surrounded by loud broadband hiss keeps speech and drops hiss
    const mixed = Buffer.concat([
      makeAlternatingHissMs(600, 6000),
      makeSinePcmMs(1000, 220, 3000),
      makeAlternatingHissMs(600, 6000)
    ])
    const extracted = extractActiveSpeechPcm(mixed)
    expect(extracted.totalMs).toBe(2200)
    expect(extracted.activeMs).toBe(1040)
    expect(hasActiveSpeech(mixed, 600)).toBe(true)
  })

  it('conditions real audio samples by removing DC offset and normalizing RMS loudness', () => {
    const sampleRate = 16000
    const len = sampleRate // 1 second
    const quietWithDc = new Float32Array(len)
    for (let i = 0; i < len; i += 1) {
      quietWithDc[i] = 0.35 + 0.02 * Math.sin((2 * Math.PI * 220 * i) / sampleRate)
    }

    const conditioned = conditionRealAudioSamples(quietWithDc)
    let mean = 0
    let sumSq = 0
    for (let i = 0; i < conditioned.length; i += 1) {
      mean += conditioned[i]
      sumSq += conditioned[i] * conditioned[i]
      expect(conditioned[i]).toBeGreaterThanOrEqual(-1)
      expect(conditioned[i]).toBeLessThanOrEqual(1)
    }
    mean /= conditioned.length
    const rms = Math.sqrt(sumSq / conditioned.length)
    expect(Math.abs(mean)).toBeLessThan(0.01)
    expect(rms).toBeCloseTo(0.1, 2)
  })

  it('trims outlier contaminant bursts during multi-window voiceprint enrollment', () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const voiceprintMatcher = new FakeVoiceprintMatcher()
    const clock = new FakeClock('2026-12-06T13:20:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, voiceprintMatcher, clock }
    })

    // 5s clip: 4s of "me" (+2000) + 1s contaminant burst (-2000)
    const contaminatedEnroll = Buffer.concat([makePcmMs(4000, 2000), makePcmMs(1000, -2000)])
    core.enrollVoiceprint(contaminatedEnroll, { name: '抗干扰声纹' })

    const meVerify = core.verifyVoiceprint(makePcmMs(1500, 2000))
    expect(meVerify.similarity).toBeGreaterThan(0.95)
    expect(meVerify.matched).toBe(true)

    const interviewerVerify = core.verifyVoiceprint(makePcmMs(1500, -2000))
    expect(interviewerVerify.matched).toBe(false)

    core.close()
  })

  it('learns interviewer cluster even when close to threshold and separates subsequent ambiguous windows', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const asrProvider = new FakeAsrProvider()
    const voiceprintMatcher = new FakeVoiceprintMatcher()
    const clock = new FakeClock('2026-12-06T13:30:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, asrProvider, voiceprintMatcher, clock }
    })
    core.updateAsrConfig({
      provider: 'dashscope',
      dashscope: { model: 'fun-asr-realtime', apiKey: 'sk-dash-valid' }
    })
    core.enrollVoiceprint(makePcmMs(4000, 2000)) // "me" = [1, 0, 0, 0]
    core.updateVoiceprintThreshold(0.65)

    // Custom extractor mapping sample value bands to close-score vectors:
    // +2000 -> [1, 0, 0, 0] ("me")
    // +500  -> [0.60, 0.80, 0, 0] (meSim = 0.60, within 0.05 below threshold 0.65)
    // +700  -> [0.68, 0.7332, 0, 0] (meSim = 0.68 > 0.65, but very close to interviewer [0.60, 0.80] with sim ~ 0.995)
    voiceprintMatcher.customExtractor = (pcm: Buffer) => {
      const sampleCount = Math.floor(pcm.length / 2)
      let sum = 0
      for (let i = 0; i < sampleCount; i += 1) {
        sum += pcm.readInt16LE(i * 2)
      }
      const mean = sum / sampleCount
      if (mean >= 1500) return new Float32Array([1, 0, 0, 0])
      if (mean >= 600) return new Float32Array([0.68, Math.sqrt(1 - 0.68 * 0.68), 0, 0])
      return new Float32Array([0.6, 0.8, 0, 0])
    }

    const session = core.createSession({ title: '同性别近阈值自适应', captureMode: 'mic' })
    await core.startAudioCapture(session.id)

    // Interviewer speaks with meSim=0.60 (<= 0.65 - 0.04 = 0.61) -> learns interviewer centroid
    core.pushAudioPcm('mic', makePcmMs(1500, 500))
    asrProvider.emitTranscript('mic', {
      text: '你对并发编程里的内存屏障怎么理解？',
      startMs: 0,
      endMs: 1500,
      isFinal: true
    })

    // Ambiguous interviewer window with meSim=0.68 (> threshold 0.65) -> dual-cluster margin resolves to interviewer
    core.pushAudioPcm('mic', makePcmMs(1500, 700))
    asrProvider.emitTranscript('mic', {
      text: '能再展开说说可见性和有序性吗？',
      startMs: 1500,
      endMs: 3000,
      isFinal: true
    })

    // Candidate speaks clearly -> still attributed as me
    core.pushAudioPcm('mic', makePcmMs(1500, 2000))
    asrProvider.emitTranscript('mic', {
      text: '内存屏障通过禁止指令重排和刷新缓存来保证可见性。',
      startMs: 3000,
      endMs: 4500,
      isFinal: true
    })

    const detail = core.getSessionDetail(session.id)!
    expect(detail.transcriptSegments.map((s) => s.speaker)).toEqual([
      'interviewer',
      'interviewer',
      'me'
    ])

    await core.stopAudioCapture()
    core.close()
  })

  it('uses multi-window consensus on long segments so a brief contaminant burst does not flip attribution', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const asrProvider = new FakeAsrProvider()
    const voiceprintMatcher = new FakeVoiceprintMatcher()
    const clock = new FakeClock('2026-12-06T13:40:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, asrProvider, voiceprintMatcher, clock }
    })
    core.updateAsrConfig({
      provider: 'dashscope',
      dashscope: { model: 'fun-asr-realtime', apiKey: 'sk-dash-valid' }
    })
    core.enrollVoiceprint(makePcmMs(4000, 2000)) // "me" = +2000

    const session = core.createSession({ title: '长片段多窗共识', captureMode: 'mic' })
    await core.startAudioCapture(session.id)

    // 3000ms segment: 2500ms of "me" (+2000) + 500ms contaminant burst (-2000)
    const longSegmentPcm = Buffer.concat([makePcmMs(2500, 2000), makePcmMs(500, -2000)])
    core.pushAudioPcm('mic', longSegmentPcm)
    asrProvider.emitTranscript('mic', {
      text: '我在这个高并发项目里主要负责核心链路性能优化和压测兜底。',
      startMs: 0,
      endMs: 3000,
      isFinal: true
    })

    const detail = core.getSessionDetail(session.id)!
    expect(detail.transcriptSegments).toHaveLength(1)
    expect(detail.transcriptSegments[0].speaker).toBe('me')

    await core.stopAudioCapture()
    core.close()
  })

  it('requires an extra confirmation hop for low-confidence flips in LiveSpeakerTracker while keeping strong flips fast', () => {
    const responses: Array<{ speaker: 'me' | 'interviewer'; confidence: 'high' | 'medium' | 'low' }> = [
      { speaker: 'me', confidence: 'high' }, // lock at 1100ms
      { speaker: 'interviewer', confidence: 'low' }, // pendingFlip 1/3 at 1450ms
      { speaker: 'interviewer', confidence: 'low' }, // pendingFlip 2/3 at 1800ms (must NOT flip yet)
      { speaker: 'interviewer', confidence: 'low' }, // flipped at 2150ms (3rd consecutive low hop)
      { speaker: 'me', confidence: 'low' }, // pendingFlip 1/3 at 2500ms
      { speaker: 'me', confidence: 'medium' } // flipped at 2850ms (medium upgrades to normal 2 hops)
    ]
    let idx = 0
    const tracker = new LiveSpeakerTracker({
      classifyWindow: () => {
        const next = responses[idx]
        idx += 1
        return {
          speaker: next.speaker,
          meSimilarity: next.speaker === 'me' ? 0.7 : 0.4,
          interviewerSimilarity: null,
          confidence: next.confidence
        }
      },
      windowMs: 1100,
      hopMs: 350,
      confirmHops: 2,
      minSpeechMs: 200
    })

    const slice = () => makePcmMs(1100, 2000)
    expect(tracker.evaluate(1100, slice)).toEqual({ type: 'locked', speaker: 'me', atMs: 1100 })
    expect(tracker.evaluate(1450, slice)).toBeNull()
    expect(tracker.evaluate(1800, slice)).toBeNull()
    expect(tracker.getCurrentSpeaker()).toBe('me')

    const lowFlip = tracker.evaluate(2150, slice)
    expect(lowFlip?.type).toBe('flipped')
    if (lowFlip?.type === 'flipped') {
      expect(lowFlip.from).toBe('me')
      expect(lowFlip.to).toBe('interviewer')
    }

    expect(tracker.evaluate(2500, slice)).toBeNull()
    const strongFlip = tracker.evaluate(2850, slice)
    expect(strongFlip?.type).toBe('flipped')
    if (strongFlip?.type === 'flipped') {
      expect(strongFlip.from).toBe('interviewer')
      expect(strongFlip.to).toBe('me')
    }
  })

  it('prevents text bleed on live mid-utterance flips using historical interim snapshots and re-emits suffix as new speaker interim', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const asrProvider = new FakeAsrProvider()
    const voiceprintMatcher = new FakeVoiceprintMatcher()
    const clock = new FakeClock('2026-12-06T14:20:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, asrProvider, voiceprintMatcher, clock }
    })
    core.updateAsrConfig({
      provider: 'dashscope',
      dashscope: { model: 'fun-asr-realtime', apiKey: 'sk-dash-valid' }
    })
    core.enrollVoiceprint(makePcmMs(4000, 2000)) // "me" = +2000

    const session = core.createSession({ title: '零串字切分测试', captureMode: 'mic' })
    const events: TranscriptStreamEvent[] = []
    core.onTranscriptStreamEvent((e) => events.push(e))
    await core.startAudioCapture(session.id)

    // Interviewer speaks [0..2000ms]
    core.pushAudioPcm('mic', makePcmMs(1200, -2000))
    asrProvider.emitTranscript('mic', {
      text: '请介绍一下Redis持久化机制',
      startMs: 0,
      endMs: 1800,
      isFinal: false
    })
    core.pushAudioPcm('mic', makePcmMs(800, -2000)) // total 2000ms

    // Candidate starts immediately at 2000ms; before flip confirms, ASR interim ALREADY includes candidate's opening words
    core.pushAudioPcm('mic', makePcmMs(350, 2000))
    core.pushAudioPcm('mic', makePcmMs(350, 2000)) // total 2700ms
    asrProvider.emitTranscript('mic', {
      text: '请介绍一下Redis持久化机制，好的我来回答',
      startMs: 0,
      endMs: 2700,
      isFinal: false
    })

    // Next hops confirm the flip -> committed interviewer segment must NOT contain "好的我来回答",
    // and "好的我来回答" must be immediately re-emitted as "me" interim
    core.pushAudioPcm('mic', makePcmMs(350, 2000))
    core.pushAudioPcm('mic', makePcmMs(350, 2000))
    core.pushAudioPcm('mic', makePcmMs(350, 2000))

    const detailBeforeFinal = core.getSessionDetail(session.id)!
    expect(detailBeforeFinal.transcriptSegments).toHaveLength(1)
    expect(detailBeforeFinal.transcriptSegments[0].speaker).toBe('interviewer')
    expect(detailBeforeFinal.transcriptSegments[0].text).toBe('请介绍一下Redis持久化机制')

    const reEmittedMeInterim = events.find(
      (e): e is Extract<TranscriptStreamEvent, { type: 'interim' }> =>
        e.type === 'interim' && e.speaker === 'me' && e.text === '好的我来回答'
    )
    expect(reEmittedMeInterim).toBeDefined()

    // Final arrives with full text -> tail segment contains candidate's full answer
    asrProvider.emitTranscript('mic', {
      text: '请介绍一下Redis持久化机制，好的我来回答RDB和AOF的区别。',
      startMs: 0,
      endMs: 3750,
      isFinal: true
    })

    const detail = core.getSessionDetail(session.id)!
    expect(detail.transcriptSegments.map((s) => ({ speaker: s.speaker, text: s.text }))).toEqual([
      { speaker: 'interviewer', text: '请介绍一下Redis持久化机制' },
      { speaker: 'me', text: '好的我来回答RDB和AOF的区别。' }
    ])

    await core.stopAudioCapture()
    core.close()
  })

  it('refines flip splitAtMs onto a brief inter-speaker energy valley', () => {
    const audio = Buffer.concat([
      makePcmMs(1600, -2000), // interviewer [0..1600]
      makePcmMs(120, 0), // 120ms micro-pause valley centered at 1660ms
      makePcmMs(2000, 2000) // me [1720..3720]
    ])
    const matcher = new FakeVoiceprintMatcher()
    const tracker = new LiveSpeakerTracker({
      classifyWindow: (pcm) => {
        const emb = matcher.extractEmbedding(pcm)
        if (!emb) return null
        const speaker = emb[0] >= 0.5 ? 'me' : 'interviewer'
        return { speaker, meSimilarity: emb[0], interviewerSimilarity: emb[1], confidence: 'high' }
      },
      windowMs: 1100,
      hopMs: 350,
      confirmHops: 2,
      minSpeechMs: 600
    })

    const sliceByMs = (startMs: number, endMs: number): Buffer =>
      audio.subarray(Math.max(0, startMs * 32), Math.min(audio.length, endMs * 32))

    let flipSplitMs: number | null = null
    for (let t = 1100; t <= 3720; t += 350) {
      const ev = tracker.evaluate(t, sliceByMs)
      if (ev?.type === 'flipped') {
        flipSplitMs = ev.splitAtMs
        break
      }
    }

    expect(flipSplitMs).not.toBeNull()
    expect(Math.abs(flipSplitMs! - 1660)).toBeLessThanOrEqual(80)
  })

  it('splits multi-turn (A -> B -> A) merged final segments with words and supports punctuation fallback without words', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const asrProvider = new FakeAsrProvider()
    const voiceprintMatcher = new FakeVoiceprintMatcher()
    const clock = new FakeClock('2026-12-06T14:30:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, asrProvider, voiceprintMatcher, clock }
    })
    core.updateAsrConfig({
      provider: 'dashscope',
      dashscope: { model: 'fun-asr-realtime', apiKey: 'sk-dash-valid' }
    })
    core.enrollVoiceprint(makePcmMs(4000, 2000)) // "me" = +2000

    const session = core.createSession({ title: '多轮切分与无词级兜底', captureMode: 'mic' })
    await core.startAudioCapture(session.id)

    // 1. Multi-turn A -> B -> A merged into a single final with words:
    // [0..2000] interviewer, [2000..4400] me, [4400..6800] interviewer
    core.pushAudioPcm('mic', makePcmMs(2000, -2000))
    core.pushAudioPcm('mic', makePcmMs(2400, 2000))
    core.pushAudioPcm('mic', makePcmMs(2400, -2000))

    asrProvider.emitTranscript('mic', {
      text: '先讲一下索引失效场景，主要有函数计算和隐式转换，那联合索引呢？',
      startMs: 0,
      endMs: 6800,
      isFinal: true,
      words: [
        { text: '先讲一下', startMs: 0, endMs: 900 },
        { text: '索引失效场景，', startMs: 900, endMs: 1900 },
        { text: '主要有函数计算', startMs: 2200, endMs: 3200 },
        { text: '和隐式转换，', startMs: 3200, endMs: 4200 },
        { text: '那联合索引呢？', startMs: 4800, endMs: 6700 }
      ]
    })

    // 2. Merged final WITHOUT words -> proportional split snaps cleanly to "？"
    core.pushAudioPcm('mic', makePcmMs(2000, -2000))
    core.pushAudioPcm('mic', makePcmMs(2400, 2000))
    asrProvider.emitTranscript('mic', {
      text: '最左前缀原则是什么？就是联合索引按定义顺序匹配。',
      startMs: 6800,
      endMs: 11200,
      isFinal: true
    })

    const detail = core.getSessionDetail(session.id)!
    expect(detail.transcriptSegments.map((s) => ({ speaker: s.speaker, text: s.text }))).toEqual([
      { speaker: 'interviewer', text: '先讲一下索引失效场景，' },
      { speaker: 'me', text: '主要有函数计算和隐式转换，' },
      { speaker: 'interviewer', text: '那联合索引呢？' },
      { speaker: 'interviewer', text: '最左前缀原则是什么？' },
      { speaker: 'me', text: '就是联合索引按定义顺序匹配。' }
    ])

    await core.stopAudioCapture()
    core.close()
  })

  it('supports all 4 single-mic speaker modes (voiceprint_only, ai_only, voiceprint_first, ai_first) with [SKIP:ME] and [SKIP:INTERVIEWER]', async () => {
    const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20))

    // --- Mode 1: voiceprint_only ---
    {
      const dbPath = createTempDbPath()
      const desktopHost = new FakeDesktopHost()
      const asrProvider = new FakeAsrProvider()
      const llmClient = new FakeLlmClient()
      const voiceprintMatcher = new FakeVoiceprintMatcher()
      const clock = new FakeClock('2026-12-07T09:00:00.000Z')

      const core = createApplicationCore({
        dbPath,
        ports: { desktopHost, asrProvider, llmClient, voiceprintMatcher, clock }
      })
      core.updateLlmConfig({ baseUrl: 'https://api.example.com/v1', model: 'gpt-4o-mini', apiKey: 'sk-test' })
      core.updateAsrConfig({
        provider: 'dashscope',
        dashscope: { model: 'fun-asr-realtime', apiKey: 'sk-dash-valid' }
      })
      core.updateSettings({
        singleMicSpeakerMode: 'voiceprint_only',
        silenceTriggerEnabled: true,
        silenceTimeoutMs: 600,
        minTriggerCharCount: 6
      })
      core.enrollVoiceprint(makePcmMs(4000, 2000)) // me = +2000

      const session = core.createSession({ title: '仅声纹模式', captureMode: 'mic' })
      const speakerUpdates: Array<Extract<TranscriptStreamEvent, { type: 'speakerUpdated' }>> = []
      core.onTranscriptStreamEvent((e) => {
        if (e.type === 'speakerUpdated') speakerUpdates.push(e)
      })
      await core.startAudioCapture(session.id)

      llmClient.nextChunks = ['[SKIP:ME]']
      core.pushAudioPcm('mic', makePcmMs(2000, -2000))
      asrProvider.emitTranscript('mic', {
        text: '为什么这个接口要加幂等校验呢？',
        startMs: 0,
        endMs: 2000,
        isFinal: true
      })
      clock.advanceMs(700)
      await flush()

      const detail = core.getSessionDetail(session.id)!
      expect(detail.transcriptSegments[0].speaker).toBe('interviewer')
      expect(speakerUpdates).toHaveLength(0)
      expect(detail.qaRecords).toHaveLength(0)

      await core.stopAudioCapture()
      core.close()
    }

    // --- Mode 2: ai_only (no voiceprint matcher / profile at all) ---
    {
      const dbPath = createTempDbPath()
      const desktopHost = new FakeDesktopHost()
      const asrProvider = new FakeAsrProvider()
      const llmClient = new FakeLlmClient()
      const clock = new FakeClock('2026-12-07T09:10:00.000Z')

      const core = createApplicationCore({
        dbPath,
        ports: { desktopHost, asrProvider, llmClient, clock }
      })
      core.updateLlmConfig({ baseUrl: 'https://api.example.com/v1', model: 'gpt-4o-mini', apiKey: 'sk-test' })
      core.updateAsrConfig({
        provider: 'dashscope',
        dashscope: { model: 'fun-asr-realtime', apiKey: 'sk-dash-valid' }
      })
      core.updateSettings({
        singleMicSpeakerMode: 'ai_only',
        silenceTriggerEnabled: true,
        silenceTimeoutMs: 600,
        minTriggerCharCount: 6
      })

      const session = core.createSession({ title: '仅AI模式', captureMode: 'mic' })
      const speakerUpdates: Array<Extract<TranscriptStreamEvent, { type: 'speakerUpdated' }>> = []
      core.onTranscriptStreamEvent((e) => {
        if (e.type === 'speakerUpdated') speakerUpdates.push(e)
      })
      await core.startAudioCapture(session.id)

      // 2a. Declarative candidate statement -> [SKIP:ME] updates DB & emits speakerUpdated('me')
      llmClient.nextChunks = ['[SKIP:', 'ME]']
      asrProvider.emitTranscript('mic', {
        text: '我在上家公司负责高并发订单系统和分布式事务落地',
        startMs: 0,
        endMs: 2500,
        isFinal: true
      })
      expect(core.getSessionDetail(session.id)!.transcriptSegments[0].speaker).toBe('unknown')
      clock.advanceMs(700)
      await flush()

      let detail = core.getSessionDetail(session.id)!
      expect(detail.transcriptSegments[0].speaker).toBe('me')
      expect(detail.qaRecords).toHaveLength(0)
      expect(speakerUpdates).toHaveLength(1)
      expect(speakerUpdates[0]).toMatchObject({
        sessionId: session.id,
        segmentIds: [detail.transcriptSegments[0].id],
        speaker: 'me'
      })

      // 2b. Declarative interviewer intro -> [SKIP:INTERVIEWER] updates DB & emits speakerUpdated('interviewer')
      clock.advanceMs(3000)
      llmClient.nextChunks = ['[SKIP:INTER', 'VIEWER]']
      asrProvider.emitTranscript('mic', {
        text: '我们团队目前主要做核心交易链路和稳定性保障',
        startMs: 4000,
        endMs: 6500,
        isFinal: true
      })
      clock.advanceMs(700)
      await flush()

      detail = core.getSessionDetail(session.id)!
      expect(detail.transcriptSegments[1].speaker).toBe('interviewer')
      expect(detail.qaRecords).toHaveLength(0)
      expect(speakerUpdates).toHaveLength(2)
      expect(speakerUpdates[1].speaker).toBe('interviewer')

      // 2c. Genuine interviewer question -> normal answer updates DB to 'interviewer' AND recent transcript log shows '我'
      clock.advanceMs(3000)
      llmClient.nextChunks = ['### 核心要点\n通过本地消息表或 RocketMQ 事务消息保证最终一致。']
      asrProvider.emitTranscript('mic', {
        text: '那你们分布式事务具体是怎么保证一致性的？',
        startMs: 9000,
        endMs: 11500,
        isFinal: true
      })
      clock.advanceMs(700)
      await flush()

      detail = core.getSessionDetail(session.id)!
      expect(detail.transcriptSegments[2].speaker).toBe('interviewer')
      expect(detail.qaRecords).toHaveLength(1)
      expect(speakerUpdates).toHaveLength(3)
      expect(speakerUpdates[2].speaker).toBe('interviewer')

      const lastReqMessages = llmClient.streamRequests[llmClient.streamRequests.length - 1].messages
      const lastUserPrompt = String(lastReqMessages[lastReqMessages.length - 1].content)
      expect(lastUserPrompt).toContain('我：我在上家公司负责高并发订单系统和分布式事务落地')
      expect(lastUserPrompt).toContain('面试官：我们团队目前主要做核心交易链路和稳定性保障')

      // 2d. When silenceTriggerEnabled is false, ai_only still tags speakers without auto-answering
      core.updateSettings({ silenceTriggerEnabled: false })
      clock.advanceMs(3000)
      llmClient.nextChunks = ['[SKIP:ME]']
      asrProvider.emitTranscript('mic', {
        text: '我补充一下我们压测时单机峰值达到一万二 QPS',
        startMs: 14000,
        endMs: 16500,
        isFinal: true
      })
      clock.advanceMs(700)
      await flush()

      detail = core.getSessionDetail(session.id)!
      expect(detail.transcriptSegments[3].speaker).toBe('me')
      expect(detail.qaRecords).toHaveLength(1) // still 1, never auto-answered

      await core.stopAudioCapture()
      core.close()
    }

    // --- Mode 3: voiceprint_first ---
    {
      const dbPath = createTempDbPath()
      const desktopHost = new FakeDesktopHost()
      const asrProvider = new FakeAsrProvider()
      const llmClient = new FakeLlmClient()
      const voiceprintMatcher = new FakeVoiceprintMatcher()
      const clock = new FakeClock('2026-12-07T09:20:00.000Z')

      const core = createApplicationCore({
        dbPath,
        ports: { desktopHost, asrProvider, llmClient, voiceprintMatcher, clock }
      })
      core.updateLlmConfig({ baseUrl: 'https://api.example.com/v1', model: 'gpt-4o-mini', apiKey: 'sk-test' })
      core.updateAsrConfig({
        provider: 'dashscope',
        dashscope: { model: 'fun-asr-realtime', apiKey: 'sk-dash-valid' }
      })
      core.updateSettings({
        singleMicSpeakerMode: 'voiceprint_first',
        silenceTriggerEnabled: true,
        silenceTimeoutMs: 600,
        minTriggerCharCount: 6
      })
      core.enrollVoiceprint(makePcmMs(4000, 2000)) // me = +2000

      const session = core.createSession({ title: '声纹优先模式', captureMode: 'mic' })
      const speakerUpdates: Array<Extract<TranscriptStreamEvent, { type: 'speakerUpdated' }>> = []
      core.onTranscriptStreamEvent((e) => {
        if (e.type === 'speakerUpdated') speakerUpdates.push(e)
      })
      await core.startAudioCapture(session.id)

      // Segment 1: short (< 1.2s) -> voiceprint yields 'unknown'; Segment 2: 2s interviewer -> voiceprint yields 'interviewer'
      core.pushAudioPcm('mic', makePcmMs(900, 2000))
      asrProvider.emitTranscript('mic', {
        text: '我先简单补充一句',
        startMs: 0,
        endMs: 900,
        isFinal: true
      })
      core.pushAudioPcm('mic', makePcmMs(2000, -2000))
      asrProvider.emitTranscript('mic', {
        text: '请讲一下 MySQL 聚簇索引和非聚簇索引的区别？',
        startMs: 900,
        endMs: 2900,
        isFinal: true
      })

      let detail = core.getSessionDetail(session.id)!
      expect(detail.transcriptSegments[0].speaker).toBe('unknown')
      expect(detail.transcriptSegments[1].speaker).toBe('interviewer')

      // AI says [SKIP:ME] -> only 'unknown' segment is backfilled to 'me'; voiceprint-matched 'interviewer' is preserved!
      llmClient.nextChunks = ['[SKIP:ME]']
      clock.advanceMs(700)
      await flush()

      detail = core.getSessionDetail(session.id)!
      expect(detail.transcriptSegments[0].speaker).toBe('me')
      expect(detail.transcriptSegments[1].speaker).toBe('interviewer')
      expect(speakerUpdates).toHaveLength(1)
      expect(speakerUpdates[0]).toMatchObject({
        segmentIds: [detail.transcriptSegments[0].id],
        speaker: 'me'
      })

      await core.stopAudioCapture()
      core.close()
    }

    // --- Mode 4: ai_first ---
    {
      const dbPath = createTempDbPath()
      const desktopHost = new FakeDesktopHost()
      const asrProvider = new FakeAsrProvider()
      const llmClient = new FakeLlmClient()
      const voiceprintMatcher = new FakeVoiceprintMatcher()
      const clock = new FakeClock('2026-12-07T09:30:00.000Z')

      const core = createApplicationCore({
        dbPath,
        ports: { desktopHost, asrProvider, llmClient, voiceprintMatcher, clock }
      })
      core.updateLlmConfig({ baseUrl: 'https://api.example.com/v1', model: 'gpt-4o-mini', apiKey: 'sk-test' })
      core.updateAsrConfig({
        provider: 'dashscope',
        dashscope: { model: 'fun-asr-realtime', apiKey: 'sk-dash-valid' }
      })
      core.updateSettings({
        singleMicSpeakerMode: 'ai_first',
        silenceTriggerEnabled: true,
        silenceTimeoutMs: 600,
        minTriggerCharCount: 6
      })
      core.enrollVoiceprint(makePcmMs(4000, 2000)) // me = +2000

      const session = core.createSession({ title: 'AI优先模式', captureMode: 'mic' })
      const speakerUpdates: Array<Extract<TranscriptStreamEvent, { type: 'speakerUpdated' }>> = []
      core.onTranscriptStreamEvent((e) => {
        if (e.type === 'speakerUpdated') speakerUpdates.push(e)
      })
      await core.startAudioCapture(session.id)

      // Voiceprint initially labels declarative statement as 'me'
      core.pushAudioPcm('mic', makePcmMs(2000, 2000))
      asrProvider.emitTranscript('mic', {
        text: '我们团队目前主要做底层存储引擎和分布式调度',
        startMs: 0,
        endMs: 2000,
        isFinal: true
      })
      let detail = core.getSessionDetail(session.id)!
      expect(detail.transcriptSegments[0].speaker).toBe('me')

      // AI pause gate overwrites 'me' -> 'interviewer' and broadcasts speakerUpdated
      llmClient.nextChunks = ['[SKIP:INTERVIEWER]']
      clock.advanceMs(700)
      await flush()

      detail = core.getSessionDetail(session.id)!
      expect(detail.transcriptSegments[0].speaker).toBe('interviewer')
      expect(speakerUpdates).toHaveLength(1)
      expect(speakerUpdates[0]).toMatchObject({
        sessionId: session.id,
        segmentIds: [detail.transcriptSegments[0].id],
        speaker: 'interviewer'
      })

      await core.stopAudioCapture()
      core.close()
    }
  })
})
