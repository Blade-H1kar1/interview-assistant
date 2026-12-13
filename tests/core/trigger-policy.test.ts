import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_TRIGGER_PHRASES, type QaStreamEvent } from '@shared/domain'
import { createApplicationCore, type ApplicationCore } from '../../src/main/core/app-core'
import { SKIP_GATE_TOKEN } from '../../src/main/core/prompt-builder'
import { FakeAsrProvider } from '../fakes/fake-asr-provider'
import { FakeClock, FakeDesktopHost } from '../fakes/fake-desktop-host'
import { FakeLlmClient } from '../fakes/fake-llm-client'
import { FakeVoiceprintMatcher } from '../fakes/fake-voiceprint-matcher'

const tempDirs: string[] = []
const openCores: ApplicationCore[] = []

function createTempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'interview-assist-trigger-'))
  tempDirs.push(dir)
  return join(dir, 'interview-assist.db')
}

async function flushMicrotasks(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 10))
}

function setupCore(initialIso = '2026-12-05T18:00:00.000Z'): {
  dbPath: string
  core: ApplicationCore
  desktopHost: FakeDesktopHost
  asrProvider: FakeAsrProvider
  llmClient: FakeLlmClient
  clock: FakeClock
} {
  const dbPath = createTempDbPath()
  const desktopHost = new FakeDesktopHost()
  const asrProvider = new FakeAsrProvider()
  const llmClient = new FakeLlmClient()
  const clock = new FakeClock(initialIso)

  const core = createApplicationCore({
    dbPath,
    ports: { desktopHost, asrProvider, llmClient, clock }
  })
  openCores.push(core)

  core.updateLlmConfig({
    baseUrl: 'https://api.example.com/v1',
    model: 'gpt-4o-mini',
    apiKey: 'sk-test-trigger-key'
  })
  core.updateAsrConfig({
    provider: 'dashscope',
    dashscope: { model: 'paraformer-realtime-v2', apiKey: 'sk-dash-valid' }
  })

  return { dbPath, core, desktopHost, asrProvider, llmClient, clock }
}

afterEach(() => {
  while (openCores.length > 0) {
    try {
      openCores.pop()!.close()
    } catch {
      // already closed
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('ApplicationCore — Trigger Policy Engine & Anti-False-Trigger', () => {
  describe('question turns', () => {
    async function setupTurns(captureMode: 'mic' | 'dual' = 'mic') {
      const env = setupCore()
      const { core, clock, asrProvider } = env
      core.updateSettings({
        singleMicAiSpeakerEnabled: false,
        silenceTriggerEnabled: true,
        silenceTimeoutMs: 600
      })
      const { id } = core.createSession({ title: '连续提问', captureMode })
      await core.startAudioCapture(id)
      const final = (text: string, channel: 'mic' | 'system' = captureMode === 'mic' ? 'mic' : 'system') => {
        const startMs = clock.now().getTime() % 100_000
        asrProvider.emitTranscript(channel, { text, startMs, endMs: startMs + 200, isFinal: true })
      }
      const questions = () => core.getSessionDetail(id)!.qaRecords.map((qa) => qa.questionText)
      return { ...env, id, final, questions }
    }

    it.each([true, false])('ignores a timed-out speaker correction with interim %s', async (interim) => {
      const { core, clock, asrProvider, llmClient, final, questions } = await setupTurns()
      core.updateSettings({ singleMicAiSpeakerEnabled: true })
      vi.useFakeTimers()
      try {
        let resolveLate!: (speaker: string) => void
        llmClient.nextCompleteHandlers.push(() => new Promise(resolve => { resolveLate = resolve }))
        final('用过')
        await vi.advanceTimersByTimeAsync(0)
        clock.advanceMs(900)
        if (interim) {
          asrProvider.emitTranscript('mic', {
            text: '消息队列怎么', startMs: clock.now().getTime() % 100000 + 1400,
            endMs: clock.now().getTime() % 100000 + 1500, isFinal: false
          })
        }
        clock.advanceMs(1400)
        const question = '消息队列怎么保证消息不丢失和顺序消费？'
        final(question)
        clock.advanceMs(600)
        await vi.advanceTimersByTimeAsync(5001)
        expect(llmClient.completeRequests[0].signal?.aborted).toBe(true)
        resolveLate('ME')
        await vi.advanceTimersByTimeAsync(0)
        expect(llmClient.streamRequests).toHaveLength(1)
        expect(questions()).toEqual([question])
      } finally {
        vi.useRealTimers()
      }
    })

    it('keeps the pending question when the next interim disappears', async () => {
      const { clock, asrProvider, final, questions } = await setupTurns('dual')
      final('为什么？')
      asrProvider.emitTranscript('system', { text: '嗯', startMs: 500, endMs: 700, isFinal: false })
      asrProvider.emitTranscript('system', { text: '', startMs: 500, endMs: 700, isFinal: true })
      clock.advanceMs(1200)
      await flushMicrotasks()
      expect(questions()).toEqual(['为什么？'])
    })

    it('reserves the selected segment before the manual model call finishes', async () => {
      const { core, id, clock, llmClient, final, questions } = await setupTurns()
      const questionText = '怎么排查内存泄漏？'
      final(questionText)
      const segmentId = core.getSessionDetail(id)!.transcriptSegments[0].id
      const ready = llmClient.enqueueControlledStream()
      const request = core.askQuestion({ sessionId: id, segmentId, questionText, triggerType: 'manual' })
      const stream = await ready
      clock.advanceMs(700)
      stream.finish('检查堆快照。')
      await request
      await flushMicrotasks()
      expect(questions()).toEqual([questionText])
      expect(llmClient.streamRequests).toHaveLength(1)
    })

    it('keeps a topic and its immediate follow-up separate', async () => {
      const { final, clock, questions } = await setupTurns()
      final('高并发下的库存超卖。')
      clock.advanceMs(100)
      final('为什么？')
      clock.advanceMs(600)
      await flushMicrotasks()
      expect(questions()).toEqual(['高并发下的库存超卖。', '为什么？'])
    })

    it('can retry a failed manual answer without automatically submitting it again', async () => {
      const { core, id, final, llmClient, questions } = await setupTurns()
      final('为什么？')
      llmClient.nextError = new Error('offline')
      await expect(core.quickAnswer(id)).rejects.toThrow('offline')
      llmClient.nextError = null
      await core.quickAnswer(id)
      expect(questions()).toEqual(['为什么？'])
    })

    it('preserves full review and export while limiting model context under backlog', async () => {
      const { core, id, clock, desktopHost, llmClient, final, questions } = await setupTurns('dual')
      core.updateSettings({ silenceTriggerEnabled: false })
      for (let i = 0; i < 120; i++) {
        final('历史转写片段编号' + i)
        clock.advanceMs(10000)
      }
      let release!: (value: string) => void
      core.updateSettings({ transcriptPolishLevel: 'standard' })
      llmClient.nextCompleteHandlers.push(() => new Promise(resolve => { release = resolve }))
      for (let i = 0; i < 15; i++) {
        final('排队中的转写编号' + i)
        clock.advanceMs(100)
      }
      await flushMicrotasks()
      expect(llmClient.completeRequests).toHaveLength(1)
      expect(JSON.stringify(llmClient.completeRequests[0].messages)).not.toContain('排队中的转写编号1')
      core.updateSettings({ silenceTriggerEnabled: true })
      final('没有使用一万个连接时，怎么配置限流？')
      clock.advanceMs(600)
      await flushMicrotasks()
      expect(questions()).toEqual(['没有使用一万个连接时，怎么配置限流？'])
      expect(JSON.stringify(llmClient.streamRequests[0].messages)).not.toContain('历史转写片段编号0')
      release('精修后的转写')
      await flushMicrotasks()
      expect(llmClient.completeRequests).toHaveLength(8)
      expect(core.getSessionDetail(id)!.transcriptSegments).toHaveLength(136)
      await core.exportSessionMarkdown({ sessionId: id, includeTranscripts: true })
      const output = desktopHost.savedMarkdownFiles[0].content
      expect(output).toContain('历史转写片段编号0')
      expect(output).toContain('精修后的转写')
      expect(output).toContain('排队中的转写编号14')
    })

    it('waits one extra pause for a setup and keeps independent questions behind a running answer', async () => {
      const { clock, llmClient, final, questions } = await setupTurns()
      const setup = '假设秒杀并发量一万，库存只有十件。'
      const request = '如何保证不超卖？'
      const followUp = '如果 Redis 宕机了呢？'
      const ready = llmClient.enqueueControlledStream()
      final(setup)
      clock.advanceMs(900)
      expect(llmClient.streamRequests).toHaveLength(0)
      final(request)
      clock.advanceMs(600)
      const first = await ready
      final(followUp)
      clock.advanceMs(600)
      expect(first.aborted).toBe(false)
      first.finish('使用原子扣减。')
      await flushMicrotasks()
      expect(questions()).toEqual([setup + ' ' + request, followUp])
      final('为什么？')
      clock.advanceMs(600)
      await flushMicrotasks()
      expect(questions()).toEqual([setup + ' ' + request, followUp, '为什么？'])
    })

    it.each([true, false])('only takes over a stalled answer without visible text (visible=%s)', async (visible) => {
      const { clock, llmClient, final, questions } = await setupTurns('dual')
      const ready = llmClient.enqueueControlledStream()
      final('为什么要使用缓存？')
      clock.advanceMs(600)
      const first = await ready
      final('如何避免缓存击穿？')
      clock.advanceMs(600)
      if (visible) first.emitChunk('降低延迟')
      clock.advanceMs(10_000)
      await flushMicrotasks()
      expect(first.aborted).toBe(!visible)
      if (visible) first.finish()
      await flushMicrotasks()
      expect(questions().at(-1)).toBe('如何避免缓存击穿？')
    })

    it('expires queued questions from finalization while the candidate speaks', async () => {
      const { clock, llmClient, final, questions, core } = await setupTurns('dual')
      const ready = llmClient.enqueueControlledStream()
      final('为什么要使用缓存？')
      clock.advanceMs(600)
      const first = await ready
      final('如何避免缓存击穿？')
      clock.advanceMs(600)
      for (let i = 0; i < 3; i++) core.pushAudioPcm('mic', Buffer.alloc(1280, 16))
      clock.advanceMs(2401)
      first.finish('降低延迟')
      await flushMicrotasks()
      expect(questions()).toEqual(['为什么要使用缓存？'])
    })

    it('dispatches a delayed interviewer final during the speaking phase hold', async () => {
      const { core, clock, final, questions } = await setupTurns('dual')
      for (let i = 0; i < 3; i++) core.pushAudioPcm('mic', Buffer.alloc(1280, 16))
      clock.advanceMs(55)
      final('这三个字段的顺序也讲一下。')
      clock.advanceMs(40)
      core.pushAudioPcm('mic', Buffer.alloc(1280, 16))
      await flushMicrotasks()
      expect(questions()).toEqual(['这三个字段的顺序也讲一下。'])
    })

    it('holds each dual speech phase for 300 ms without losing the latest transition', async () => {
      const { core, clock, asrProvider } = await setupTurns('dual')
      const phases: string[] = []
      core.onDesktopEvent(event => {
        if (event.type === 'turnPhase') phases.push(event.phase)
      })
      const speak = () => {
        for (let i = 0; i < 3; i++) core.pushAudioPcm('mic', Buffer.alloc(1280, 16))
      }
      speak()
      clock.advanceMs(100)
      asrProvider.emitTranscript('system', {
        text: '如何处理', startMs: 100, endMs: 200, isFinal: false
      })
      clock.advanceMs(199)
      expect(phases).toEqual(['user_speaking'])
      clock.advanceMs(1)
      speak()
      clock.advanceMs(299)
      expect(phases).toEqual(['user_speaking', 'listening'])
      clock.advanceMs(1)
      expect(phases).toEqual(['user_speaking', 'listening', 'user_speaking'])
    })

    it('gives an isolated setup one skip-gated opportunity after two pauses', async () => {
      const { clock, llmClient, final, questions } = await setupTurns('dual')
      llmClient.nextChunks = [SKIP_GATE_TOKEN]
      final('假设系统需要每秒处理一万次请求，')
      clock.advanceMs(1199)
      expect(llmClient.streamRequests).toHaveLength(0)
      clock.advanceMs(1)
      await flushMicrotasks()
      expect(llmClient.streamRequests).toHaveLength(1)
      expect(questions()).toEqual([])
    })

    it('keeps a newer countdown when manually correcting an earlier segment', async () => {
      const { core, id, clock, final, questions } = await setupTurns()
      final('用过')
      const previous = core.getSessionDetail(id)!.transcriptSegments[0]
      clock.advanceMs(100)
      final('然后呢？')
      clock.advanceMs(500)
      core.updateTranscriptSegmentSpeaker(id, previous.id, 'me')
      clock.advanceMs(100)
      await flushMicrotasks()
      expect(questions()).toEqual(['然后呢？'])
    })

    it('extracts only the nearest unanswered question when a trigger phrase is spoken', async () => {
      const { core, clock, final, questions } = await setupTurns()
      core.updateSettings({ silenceTriggerEnabled: false, keywordTriggerEnabled: true, triggerPhrases: ['我想想'] })
      final('之前做过哪些项目？')
      clock.advanceMs(3000)
      final('我在做支付系统。')
      clock.advanceMs(3000)
      final('如何防止重复扣款？')
      clock.advanceMs(300)
      final('我想想')
      await flushMicrotasks()
      expect(questions()).toEqual(['如何防止重复扣款？'])
    })
  })

  describe.each(['mic', 'dual'] as const)('%s silence recall', (captureMode) => {
    it('ignores greetings, blanks and a replayed final without swallowing a new occurrence', async () => {
      const { core, asrProvider, llmClient, clock } = setupCore()
      core.updateSettings({ singleMicAiSpeakerEnabled: false, silenceTimeoutMs: 600 })
      const session = core.createSession({ title: '重复定稿', captureMode })
      await core.startAudioCapture(session.id)
      const channel = captureMode === 'dual' ? 'system' : 'mic'
      const final = (text: string, startMs: number): void => {
        asrProvider.emitTranscript(channel, { text, startMs, endMs: startMs + 300, isFinal: true })
      }
      final('然后呢？', 0)
      clock.advanceMs(3000)
      await flushMicrotasks()
      expect(llmClient.streamRequests).toHaveLength(0)
      await core.quickAnswer(session.id)
      core.updateSettings({ silenceTriggerEnabled: true })
      clock.advanceMs(3000)
      final('好的。', 6000)
      final('   ', 6400)
      clock.advanceMs(3000)
      await flushMicrotasks()
      expect(llmClient.streamRequests).toHaveLength(1)
      for (const startMs of [9000, 9000, 15000]) {
        final('为什么？', startMs)
        clock.advanceMs(3000)
        await flushMicrotasks()
      }
      expect(llmClient.streamRequests).toHaveLength(3)
      expect(core.getSessionDetail(session.id)?.qaRecords.map((qa) => qa.questionText)).toEqual([
        '然后呢？', '为什么？', '为什么？'
      ])
    })

    it.each(['为什么？', '然后呢？', '举个例子。', '高并发下的库存超卖。', '为什么', '然后呢', '换一种方案', '死锁'])(
      'sends "%s" once with the previous turn as context at the default character limit',
      async (text) => {
        const { core, asrProvider, llmClient, clock } = setupCore()
        core.updateSettings({
          silenceTriggerEnabled: true,
          silenceTimeoutMs: 600,
          singleMicAiSpeakerEnabled: false
        })
        const session = core.createSession({ title: '独立提问', captureMode })
        await core.startAudioCapture(session.id)
        const previous = '怎么避免重复扣减库存？'
        await core.askQuestion({ sessionId: session.id, questionText: previous, triggerType: 'text' })
        clock.advanceMs(3000)
        const channel = captureMode === 'dual' ? 'system' : 'mic'
        const segment = { text, startMs: 3000, endMs: 3900, isFinal: true }
        asrProvider.emitTranscript(channel, segment)
        clock.advanceMs(600)
        await flushMicrotasks()
        expect(llmClient.streamRequests).toHaveLength(2)
        expect(JSON.stringify(llmClient.streamRequests[1].messages)).toContain(previous)
        expect(llmClient.completeRequests).toHaveLength(0)
        const detail = core.getSessionDetail(session.id)!
        expect(detail.transcriptSegments[0].speaker).toBe(captureMode === 'mic' ? 'unknown' : 'interviewer')
        expect(detail.qaRecords.map((record) => record.questionText)).toEqual([previous, text])
      }
    )
  })

  it.each([true, false])('keeps a short reply in context only (interim %s)', async (interim) => {
    const { core, asrProvider, llmClient, clock } = setupCore()
    core.updateSettings({ singleMicAiSpeakerEnabled: false, silenceTriggerEnabled: true, silenceTimeoutMs: 600 })
    const session = core.createSession({ title: '短答与追问', captureMode: 'mic' })
    await core.startAudioCapture(session.id)
    asrProvider.emitTranscript('mic', { text: '用过', startMs: 0, endMs: 500, isFinal: true })
    clock.advanceMs(100)
    if (interim) {
      asrProvider.emitTranscript('mic', { text: '消息队列怎么', startMs: 600, endMs: 1200, isFinal: false })
      clock.advanceMs(1000)
    }
    const question = '消息队列怎么保证消息不丢失和顺序消费？'
    asrProvider.emitTranscript('mic', { text: question, startMs: 600, endMs: 2800, isFinal: true })
    clock.advanceMs(600)
    await flushMicrotasks()
    expect(core.getSessionDetail(session.id)?.qaRecords.map((qa) => qa.questionText)).toEqual([question])
    expect(JSON.stringify(llmClient.streamRequests[0].messages)).toContain('用过')
  })

  it('persists trigger policy settings and automatically enables mic ASR channel in dual mode when keyword trigger is turned on', async () => {
    const { dbPath, core, desktopHost, asrProvider, llmClient, clock } = setupCore()

    const initial = core.getSettings()
    expect(initial.keywordTriggerEnabled).toBe(false)
    expect(initial.silenceTriggerEnabled).toBe(false)
    expect(initial.triggerPhrases).toEqual(DEFAULT_TRIGGER_PHRASES)
    expect(initial.silenceTimeoutMs).toBe(500)
    expect(initial.minTriggerCharCount).toBe(6)

    const session = core.createSession({ title: '触发策略测试', captureMode: 'dual' })
    const statusBefore = await core.startAudioCapture(session.id)
    expect(statusBefore.connectedChannels).toEqual(['system'])
    expect(asrProvider.getActiveStream('mic')).toBeUndefined()

    // Enabling keyword trigger should auto-open mic ASR channel in dual mode
    expect(() => core.updateSettings({ silenceTimeoutMs: -100 })).toThrow()
    expect(() => core.updateSettings({ silenceTimeoutMs: 1100 })).toThrow()

    const updated = core.updateSettings({
      keywordTriggerEnabled: true,
      silenceTriggerEnabled: true,
      silenceTimeoutMs: 0,
      minTriggerCharCount: 8,
      triggerPhrases: ['我想想', 'Let me think', '我再想想', 'let me think', '  ']
    })
    await flushMicrotasks()

    expect(updated.keywordTriggerEnabled).toBe(true)
    expect(updated.silenceTriggerEnabled).toBe(true)
    expect(updated.silenceTimeoutMs).toBe(0)
    expect(updated.minTriggerCharCount).toBe(8)
    expect(updated.triggerPhrases).toEqual(['我想想', 'Let me think', '我再想想'])
    expect(core.getAudioCaptureStatus().connectedChannels).toEqual(['system', 'mic'])
    expect(core.getAudioCaptureStatus().transcribeMyVoice).toBe(true)
    expect(asrProvider.getActiveStream('mic')).toBeDefined()

    // Turning keyword trigger back off (with transcribeMyVoice still false) closes mic channel
    core.updateSettings({ keywordTriggerEnabled: false })
    await flushMicrotasks()
    expect(core.getAudioCaptureStatus().connectedChannels).toEqual(['system'])
    expect(core.getAudioCaptureStatus().transcribeMyVoice).toBe(false)
    expect(asrProvider.getActiveStream('mic')).toBeUndefined()

    core.close()

    const restarted = createApplicationCore({
      dbPath,
      ports: { desktopHost, asrProvider, llmClient, clock }
    })
    expect(restarted.getSettings()).toMatchObject({
      keywordTriggerEnabled: false,
      silenceTriggerEnabled: true,
      silenceTimeoutMs: 0,
      minTriggerCharCount: 8,
      triggerPhrases: ['我想想', 'Let me think', '我再想想']
    })
    restarted.close()
  })

  it('triggers Q&A on custom Chinese/English keyword in dual mode by grabbing unconsumed interviewer transcript', async () => {
    const { core, asrProvider, llmClient, clock } = setupCore()
    core.updateSettings({
      keywordTriggerEnabled: true,
      silenceTriggerEnabled: false,
      triggerPhrases: ['我想想', 'Let me think']
    })

    const session = core.createSession({ title: '双路触发词测试', captureMode: 'dual' })
    await core.startAudioCapture(session.id)

    asrProvider.emitTranscript('system', {
      text: '请讲一下浏览器的事件循环机制',
      startMs: 1000,
      endMs: 3200,
      isFinal: true
    })
    asrProvider.emitTranscript('system', {
      text: '特别是微任务和宏任务的执行顺序',
      startMs: 3300,
      endMs: 5500,
      isFinal: true
    })

    // Candidate speaks without trigger phrase => no trigger
    asrProvider.emitTranscript('mic', {
      text: '好的收到这个问题',
      startMs: 5600,
      endMs: 6200,
      isFinal: true
    })
    await flushMicrotasks()
    expect(llmClient.streamRequests).toHaveLength(0)

    // Candidate speaks Chinese trigger phrase => triggers keyword Q&A with unconsumed interviewer text
    asrProvider.emitTranscript('mic', {
      text: '嗯，我想想怎么组织语言',
      startMs: 6500,
      endMs: 7400,
      isFinal: true
    })
    await flushMicrotasks()

    expect(llmClient.streamRequests).toHaveLength(1)
    let detail = core.getSessionDetail(session.id)
    expect(detail?.qaRecords).toHaveLength(1)
    expect(detail?.qaRecords[0]).toMatchObject({
      triggerType: 'keyword',
      questionText: '请讲一下浏览器的事件循环机制 特别是微任务和宏任务的执行顺序'
    })

    // Next interviewer question + case-insensitive English trigger phrase
    clock.advanceMs(5000)
    asrProvider.emitTranscript('system', {
      text: 'React Fiber 架构解决了什么核心问题？',
      startMs: 12000,
      endMs: 14500,
      isFinal: true
    })
    asrProvider.emitTranscript('mic', {
      text: 'um let me think about this',
      startMs: 15000,
      endMs: 16200,
      isFinal: false
    })
    await flushMicrotasks()

    expect(llmClient.streamRequests).toHaveLength(2)
    detail = core.getSessionDetail(session.id)
    expect(detail?.qaRecords).toHaveLength(2)
    expect(detail?.qaRecords[1]).toMatchObject({
      triggerType: 'keyword',
      questionText: 'React Fiber 架构解决了什么核心问题？'
    })
  })

  it('strips trigger phrase in mic mode and extracts preceding continuous transcript across same or multiple segments', async () => {
    const { core, asrProvider, llmClient, clock } = setupCore()
    core.updateSettings({
      keywordTriggerEnabled: true,
      silenceTriggerEnabled: false,
      triggerPhrases: ['我想想', 'Let me think']
    })

    const session = core.createSession({ title: '单麦触发词测试', captureMode: 'mic' })
    await core.startAudioCapture(session.id)

    // Same-segment question + trigger phrase
    asrProvider.emitTranscript('mic', {
      text: '请讲一下 Redis RDB 和 AOF 持久化有什么区别，我想想',
      startMs: 1000,
      endMs: 5000,
      isFinal: true
    })
    await flushMicrotasks()

    expect(llmClient.streamRequests).toHaveLength(1)
    let detail = core.getSessionDetail(session.id)
    expect(detail?.qaRecords).toHaveLength(1)
    expect(detail?.qaRecords[0]).toMatchObject({
      triggerType: 'keyword',
      questionText: '请讲一下 Redis RDB 和 AOF 持久化有什么区别'
    })

    // Cross-segment question + trigger phrase
    clock.advanceMs(5000)
    asrProvider.emitTranscript('mic', {
      text: 'TCP 三次握手为什么不能是两次握手？',
      startMs: 10000,
      endMs: 13000,
      isFinal: true
    })
    asrProvider.emitTranscript('mic', {
      text: 'Let me think',
      startMs: 13500,
      endMs: 14500,
      isFinal: true
    })
    await flushMicrotasks()

    expect(llmClient.streamRequests).toHaveLength(2)
    detail = core.getSessionDetail(session.id)
    expect(detail?.qaRecords).toHaveLength(2)
    expect(detail?.qaRecords[1]).toMatchObject({
      triggerType: 'keyword',
      questionText: 'TCP 三次握手为什么不能是两次握手？'
    })
  })

  it('triggers on interviewer silence in dual mode with configurable timeout, min char count, small-talk filter, and strict candidate isolation', async () => {
    const { core, asrProvider, llmClient, clock } = setupCore()
    core.updateSettings({
      keywordTriggerEnabled: false,
      silenceTriggerEnabled: true,
      transcribeMyVoice: true,
      silenceTimeoutMs: 900,
      minTriggerCharCount: 6
    })

    const session = core.createSession({ title: '双路停顿触发测试', captureMode: 'dual' })
    await core.startAudioCapture(session.id)

    // 1. Short utterance (< 6 effective chars) should NOT trigger
    asrProvider.emitTranscript('system', {
      text: '你好，继续',
      startMs: 0,
      endMs: 800,
      isFinal: true
    })
    clock.advanceMs(2500)
    await flushMicrotasks()
    expect(llmClient.streamRequests).toHaveLength(0)

    // 2. Pure small-talk even with >= 6 chars should NOT trigger
    asrProvider.emitTranscript('system', {
      text: '嗯好的好的明白请继续说吧',
      startMs: 3000,
      endMs: 4500,
      isFinal: true
    })
    clock.advanceMs(2500)
    await flushMicrotasks()
    expect(llmClient.streamRequests).toHaveLength(0)

    // 3. Candidate speaking on mic channel and pausing MUST NEVER trigger in dual mode
    asrProvider.emitTranscript('mic', {
      text: '为什么我要用微前端架构呢？主要是因为多团队独立发布的需求',
      startMs: 7000,
      endMs: 10000,
      isFinal: true
    })
    clock.advanceMs(3000)
    await flushMicrotasks()
    expect(llmClient.streamRequests).toHaveLength(0)

    // 4. Real interviewer question triggers ONLY after configured 900ms silence
    asrProvider.emitTranscript('system', {
      text: '请讲一下 HTTPS 的 TLS 握手过程',
      startMs: 13000,
      endMs: 16000,
      isFinal: true
    })
    clock.advanceMs(800)
    await flushMicrotasks()
    expect(llmClient.streamRequests).toHaveLength(0)

    clock.advanceMs(100)
    await flushMicrotasks()
    expect(llmClient.streamRequests).toHaveLength(1)
    const detail = core.getSessionDetail(session.id)
    expect(detail?.qaRecords).toHaveLength(1)
    expect(detail?.qaRecords[0]).toMatchObject({
      triggerType: 'silence',
      questionText: '请讲一下 HTTPS 的 TLS 握手过程'
    })
  })

  it('shares consumed segment cursor and cooldown across keyword, silence, and manual quick-answer triggers', async () => {
    const { core, asrProvider, llmClient, clock } = setupCore()
    core.updateSettings({
      keywordTriggerEnabled: true,
      silenceTriggerEnabled: true,
      silenceTimeoutMs: 1000,
      triggerPhrases: ['我想想']
    })

    const session = core.createSession({ title: '防重复冷却测试', captureMode: 'dual' })
    await core.startAudioCapture(session.id)

    // Case A: Keyword fires before silence timeout => silence must NOT double-trigger
    asrProvider.emitTranscript('system', {
      text: '请说明一下浏览器跨域的常见解决方案',
      startMs: 1000,
      endMs: 3000,
      isFinal: true
    })
    clock.advanceMs(500)
    asrProvider.emitTranscript('mic', {
      text: '我想想',
      startMs: 3500,
      endMs: 4000,
      isFinal: true
    })
    await flushMicrotasks()
    expect(llmClient.streamRequests).toHaveLength(1)

    clock.advanceMs(2000)
    await flushMicrotasks()
    expect(llmClient.streamRequests).toHaveLength(1)

    // Case B: Silence fires first => keyword within cooldown must NOT double-trigger
    clock.advanceMs(2000)
    asrProvider.emitTranscript('system', {
      text: 'JavaScript 的闭包和垃圾回收机制有什么关系？',
      startMs: 8000,
      endMs: 11000,
      isFinal: true
    })
    clock.advanceMs(1500)
    await flushMicrotasks()
    expect(llmClient.streamRequests).toHaveLength(2)

    clock.advanceMs(500)
    asrProvider.emitTranscript('mic', {
      text: '我想想',
      startMs: 13000,
      endMs: 13500,
      isFinal: true
    })
    await flushMicrotasks()
    expect(llmClient.streamRequests).toHaveLength(2)

    // Case C: Manual quickAnswer consumes pending question => silence must NOT double-trigger
    clock.advanceMs(3000)
    asrProvider.emitTranscript('system', {
      text: 'SQL 索引失效的常见场景有哪些？',
      startMs: 16000,
      endMs: 18500,
      isFinal: true
    })
    clock.advanceMs(500)
    const manualRecord = await core.quickAnswer(session.id)
    expect(manualRecord).not.toBeNull()
    expect(manualRecord?.triggerType).toBe('manual')
    expect(manualRecord?.questionText).toBe('SQL 索引失效的常见场景有哪些？')
    expect(llmClient.streamRequests).toHaveLength(3)

    clock.advanceMs(2000)
    await flushMicrotasks()
    expect(llmClient.streamRequests).toHaveLength(3)
  })

  it('filters non-questions locally and applies silent [SKIP] gate in mic mode without overwriting previous Q&A', async () => {
    const { core, asrProvider, llmClient, clock } = setupCore()
    core.updateSettings({
      keywordTriggerEnabled: false,
      silenceTriggerEnabled: true,
      silenceTimeoutMs: 1000,
      minTriggerCharCount: 6
    })

    const session = core.createSession({ title: '单麦防误触测试', captureMode: 'mic' })
    await core.startAudioCapture(session.id)

    // Seed an initial Q&A on screen
    await core.askQuestion({
      sessionId: session.id,
      questionText: '请做一下自我介绍',
      triggerType: 'text'
    })
    expect(core.getSessionDetail(session.id)?.qaRecords).toHaveLength(1)

    const qaEvents: QaStreamEvent[] = []
    const unsubscribe = core.onQaStreamEvent((ev) => qaEvents.push(ev))

    // 1. Candidate statement with NO question feature => filtered locally, LLM not called
    clock.advanceMs(4000)
    asrProvider.emitTranscript('mic', {
      text: '我在上一家公司主要负责前端工程化建设和微前端落地',
      startMs: 5000,
      endMs: 9000,
      isFinal: true
    })
    clock.advanceMs(1600)
    await flushMicrotasks()
    expect(llmClient.streamRequests).toHaveLength(1)
    expect(qaEvents).toHaveLength(0)

    // 2. Question-like self-talk => reaches LLM with [SKIP] prompt, LLM streams split '[SK' + 'IP]' => silently aborted
    clock.advanceMs(4000)
    llmClient.nextChunks = ['[SK', 'IP]', '不应继续输出']
    asrProvider.emitTranscript('mic', {
      text: '为什么当时要这样优化呢，因为首屏加载时间超过了三秒',
      startMs: 14000,
      endMs: 18000,
      isFinal: true
    })
    clock.advanceMs(1600)
    await flushMicrotasks()

    expect(llmClient.streamRequests).toHaveLength(2)
    const gatedMessages = llmClient.streamRequests[1].messages
    expect(gatedMessages[gatedMessages.length - 1].content).toContain(`单个字符 ${SKIP_GATE_TOKEN}`)
    expect(qaEvents.map((e) => e.type)).toEqual(['checking', 'skipped'])
    expect(core.getActiveQaStream()).toBeNull()
    expect(core.getSessionDetail(session.id)?.qaRecords).toHaveLength(1)

    // 3. Genuine interviewer question in mic mode => passes gate, streams & persists normally
    qaEvents.length = 0
    clock.advanceMs(4000)
    llmClient.nextChunks = [
      '### 核心要点\n- MVCC 通过 ReadView 与 Undo Log 版本链实现非阻塞读。\n\n',
      '### 展开详述\n在 InnoDB 中，每行记录隐藏事务 ID 与回滚指针。'
    ]
    asrProvider.emitTranscript('mic', {
      text: '你能讲一下 MySQL MVCC 的底层实现原理吗？',
      startMs: 24000,
      endMs: 27500,
      isFinal: true
    })
    clock.advanceMs(1600)
    await flushMicrotasks()

    expect(llmClient.streamRequests).toHaveLength(3)
    expect(qaEvents.map((e) => e.type)).toEqual(['checking', 'start', 'delta', 'delta', 'done'])
    const detail = core.getSessionDetail(session.id)
    expect(detail?.qaRecords).toHaveLength(2)
    expect(detail?.qaRecords[1]).toMatchObject({
      sequenceNo: 2,
      triggerType: 'silence',
      questionText: '你能讲一下 MySQL MVCC 的底层实现原理吗？'
    })

    // 4. [SKIP]-aborted silence trigger must NOT start cooldown or pollute a subsequent keyword trigger
    core.updateSettings({ keywordTriggerEnabled: true, triggerPhrases: ['我想想'] })
    clock.advanceMs(4000)
    llmClient.nextChunks = ['[SKIP]']
    asrProvider.emitTranscript('mic', {
      text: '为什么这个指标波动呢，我先继续补充刚才的项目细节',
      startMs: 32000,
      endMs: 35000,
      isFinal: true
    })
    clock.advanceMs(1600)
    await flushMicrotasks()
    expect(core.getSessionDetail(session.id)?.qaRecords).toHaveLength(2)

    // Immediately (only 300ms later, well inside 2500ms cooldown) a genuine question + keyword arrives
    clock.advanceMs(300)
    llmClient.nextChunks = ['### 核心要点\n- 通过一致性哈希降低节点扩缩容迁移量。']
    asrProvider.emitTranscript('mic', {
      text: '分布式缓存如何处理热点 Key 问题，我想想',
      startMs: 37000,
      endMs: 40000,
      isFinal: true
    })
    await flushMicrotasks()

    const afterKeyword = core.getSessionDetail(session.id)
    expect(afterKeyword?.qaRecords).toHaveLength(3)
    expect(afterKeyword?.qaRecords[2]).toMatchObject({
      sequenceNo: 3,
      triggerType: 'keyword',
      questionText: '分布式缓存如何处理热点 Key 问题'
    })

    unsubscribe()
  })

  it('prevents quickAnswer from re-answering consumed final segments or unchanged interim text', async () => {
    const { core, asrProvider, llmClient } = setupCore()

    const session = core.createSession({ title: '防重复快答测试', captureMode: 'dual' })
    await core.startAudioCapture(session.id)

    // 1. Final segment answered once -> second quickAnswer returns null without calling LLM
    asrProvider.emitTranscript('system', {
      text: '请解释一下 HTTP/2 多路复用的原理',
      startMs: 1000,
      endMs: 3000,
      isFinal: true
    })
    const first = await core.quickAnswer(session.id)
    expect(first).not.toBeNull()
    expect(first?.questionText).toBe('请解释一下 HTTP/2 多路复用的原理')
    expect(llmClient.streamRequests).toHaveLength(1)

    const duplicateFinal = await core.quickAnswer(session.id)
    expect(duplicateFinal).toBeNull()
    expect(llmClient.streamRequests).toHaveLength(1)

    // 2. Interim transcript answered once -> repeated quickAnswer on same interim returns null
    asrProvider.emitTranscript('system', {
      text: '那 HTTP/3 为什么改用 QUIC 协议',
      startMs: 4000,
      endMs: 5500,
      isFinal: false
    })
    const interimFirst = await core.quickAnswer(session.id)
    expect(interimFirst).not.toBeNull()
    expect(interimFirst?.questionText).toBe('那 HTTP/3 为什么改用 QUIC 协议')
    expect(llmClient.streamRequests).toHaveLength(2)

    const duplicateInterim = await core.quickAnswer(session.id)
    expect(duplicateInterim).toBeNull()
    expect(llmClient.streamRequests).toHaveLength(2)

    // 3. Updated interim text is treated as new content and can be answered
    asrProvider.emitTranscript('system', {
      text: '那 HTTP/3 为什么改用 QUIC 协议并解决了队头阻塞？',
      startMs: 4000,
      endMs: 6500,
      isFinal: false
    })
    const updatedInterim = await core.quickAnswer(session.id)
    expect(updatedInterim).not.toBeNull()
    expect(updatedInterim?.questionText).toBe('那 HTTP/3 为什么改用 QUIC 协议并解决了队头阻塞？')
    expect(llmClient.streamRequests).toHaveLength(3)

    // 4. When that answered interim finalizes with same startMs, neither quickAnswer nor silence re-triggers
    asrProvider.emitTranscript('system', {
      text: '那 HTTP/3 为什么改用 QUIC 协议并解决了队头阻塞？',
      startMs: 4000,
      endMs: 6800,
      isFinal: true
    })
    const duplicateAfterFinalize = await core.quickAnswer(session.id)
    expect(duplicateAfterFinalize).toBeNull()
    expect(llmClient.streamRequests).toHaveLength(3)
  })

  it('deducts elapsed interim silence on final and never fires prematurely while interim is still unfinalized', async () => {
    const { core, asrProvider, llmClient, clock } = setupCore()
    core.updateSettings({
      keywordTriggerEnabled: false,
      silenceTriggerEnabled: true,
      silenceTimeoutMs: 800,
      minTriggerCharCount: 6
    })

    const session = core.createSession({ title: '消除双重停顿测试', captureMode: 'mic' })
    await core.startAudioCapture(session.id)

    // Case 1: interim stops changing at t=0, duplicate interim arrives at t=300, final arrives at t=600
    // => remaining silence is 200ms (total 800ms from last speech change), NOT 600 + 800 = 1400ms
    asrProvider.emitTranscript('mic', {
      text: '线上慢SQL怎么排查和优化',
      startMs: 1000,
      endMs: 3000,
      isFinal: false
    })
    clock.advanceMs(300)
    // Duplicate unchanged interim must NOT reset the silence countdown
    asrProvider.emitTranscript('mic', {
      text: '线上慢SQL怎么排查和优化',
      startMs: 1000,
      endMs: 3300,
      isFinal: false
    })
    clock.advanceMs(300) // t=600ms since last text change
    asrProvider.emitTranscript('mic', {
      text: '线上慢SQL怎么排查和优化？',
      startMs: 1000,
      endMs: 3600,
      isFinal: true
    })

    clock.advanceMs(150) // t=750ms
    await flushMicrotasks()
    expect(llmClient.streamRequests).toHaveLength(0)

    clock.advanceMs(50) // t=800ms
    await flushMicrotasks()
    expect(llmClient.streamRequests).toHaveLength(1)
    expect(core.getSessionDetail(session.id)?.qaRecords[0]?.questionText).toBe(
      '线上慢SQL怎么排查和优化？'
    )

    // Case 2: ASR pauses interim updates for > silenceTimeoutMs mid-sentence (1500ms > 800ms)
    // => must NOT fire prematurely on half-finished interim without local PCM silence;
    //    triggers immediately (zero post-final buffer) once full final arrives
    clock.advanceMs(4000)
    asrProvider.emitTranscript('mic', {
      text: 'In诺oDB为什么推',
      startMs: 10000,
      endMs: 11200,
      isFinal: false
    })
    clock.advanceMs(1500)
    await flushMicrotasks()
    expect(llmClient.streamRequests).toHaveLength(1)

    asrProvider.emitTranscript('mic', {
      text: 'InnoDB为什么推荐自增整形主键，不推荐UUID？',
      startMs: 10000,
      endMs: 13500,
      isFinal: true
    })
    await flushMicrotasks()
    expect(llmClient.streamRequests).toHaveLength(2)
    expect(core.getSessionDetail(session.id)?.qaRecords[1]?.questionText).toBe(
      'InnoDB为什么推荐自增整形主键，不推荐UUID？'
    )
  })

  it.each(['interim', 'final'])('dispatches the pending single-mic question when the candidate takes over with a %s', async (takeover) => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const asrProvider = new FakeAsrProvider()
    const llmClient = new FakeLlmClient()
    const voiceprintMatcher = new FakeVoiceprintMatcher()
    const clock = new FakeClock('2026-12-06T14:00:00.000Z')

    const makePcmMs = (durationMs: number, sampleValue: number): Buffer => {
      const samples = Math.floor(durationMs * 16)
      const buf = Buffer.allocUnsafe(samples * 2)
      for (let i = 0; i < samples; i += 1) {
        buf.writeInt16LE(sampleValue, i * 2)
      }
      return buf
    }

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, asrProvider, llmClient, voiceprintMatcher, clock }
    })
    openCores.push(core)
    core.updateLlmConfig({ baseUrl: 'https://api.example.com/v1', model: 'gpt-4o-mini', apiKey: 'sk-test' })
    core.updateAsrConfig({
      provider: 'dashscope',
      dashscope: { model: 'fun-asr-realtime', apiKey: 'sk-dash-valid' }
    })
    core.updateSettings({
      keywordTriggerEnabled: false,
      silenceTriggerEnabled: true,
      silenceTimeoutMs: 1000,
      minTriggerCharCount: 6
    })
    await core.enrollVoiceprint(makePcmMs(4000, 2000)) // "me" = +2000

    const session = core.createSession({ title: '单麦抢答触发测试', captureMode: 'mic' })
    await core.startAudioCapture(session.id)

    // 1. Candidate speaks alone first -> must NOT trigger
    for (let i = 0; i < 4; i += 1) {
      core.pushAudioPcm('mic', makePcmMs(400, 2000))
    }
    asrProvider.emitTranscript('mic', {
      text: '为什么我们要拆分微服务呢，我先简单介绍一下背景',
      startMs: 0,
      endMs: 1600,
      isFinal: true
    })
    await core.drainVoiceprint()
    clock.advanceMs(2000)
    await flushMicrotasks()
    expect(llmClient.streamRequests).toHaveLength(0)

    // 2. Interviewer asks a question and candidate immediately takes over (no 1800ms silence wait!)
    llmClient.nextChunks = ['## 精简要点\n- 通过跳表与哈希表组合实现\n## 详细展开\nRedis ZSet 兼顾范围查询与点查。']
    for (let i = 0; i < 5; i += 1) {
      core.pushAudioPcm('mic', makePcmMs(400, -2000))
    }
    asrProvider.emitTranscript('mic', {
      text: '请问 Redis ZSet 底层为什么同时使用跳表和哈希表？',
      startMs: 1600,
      endMs: 3600,
      isFinal: true
    })
    await core.drainVoiceprint()

    if (takeover === 'interim') {
      for (const elapsed of [100, 800, 499]) {
        clock.advanceMs(elapsed)
        asrProvider.emitTranscript('mic', {
          text: '我觉得' + elapsed, startMs: 3600, endMs: 4800, isFinal: false
        })
      }
      expect(llmClient.streamRequests).toHaveLength(0)
      clock.advanceMs(1)
      await flushMicrotasks()
      expect(core.getSessionDetail(session.id)?.qaRecords.map(qa => qa.questionText)).toEqual([
        '请问 Redis ZSet 底层为什么同时使用跳表和哈希表？'
      ])
      return
    }

    clock.advanceMs(100)
    for (let i = 0; i < 6; i += 1) {
      core.pushAudioPcm('mic', makePcmMs(350, 2000))
    }
    asrProvider.emitTranscript('mic', {
      text: '好的，这个问题我从数据结构角度来回答',
      startMs: 3600,
      endMs: 5700,
      isFinal: true
    })
    await core.drainVoiceprint()
    await flushMicrotasks()

    expect(llmClient.streamRequests).toHaveLength(1)
    const firstTurnMessages = llmClient.streamRequests[0].messages
    expect(String(firstTurnMessages[firstTurnMessages.length - 1].content)).toContain(
      `单个字符 ${SKIP_GATE_TOKEN}`
    )
    const detail = core.getSessionDetail(session.id)!
    expect(detail.qaRecords).toHaveLength(1)
    expect(detail.qaRecords[0]).toMatchObject({
      triggerType: 'silence',
      questionText: '请问 Redis ZSet 底层为什么同时使用跳表和哈希表？'
    })

    // Advancing past silenceTimeoutMs after candidate's answer must NOT double-trigger
    clock.advanceMs(2500)
    await flushMicrotasks()
    expect(llmClient.streamRequests).toHaveLength(1)
  })

  it('merges continuation overwrite on silence trigger when interviewer appends follow-up mid-stream', async () => {
    const { core, asrProvider, llmClient, clock } = setupCore()
    core.updateSettings({
      keywordTriggerEnabled: false,
      silenceTriggerEnabled: true,
      silenceTimeoutMs: 600,
      minTriggerCharCount: 6
    })

    const session = core.createSession({ title: '停顿续说合并覆盖测试', captureMode: 'dual' })
    await core.startAudioCapture(session.id)

    const qaEvents: QaStreamEvent[] = []
    const unsubscribe = core.onQaStreamEvent((ev) => qaEvents.push(ev))

    const firstStreamReady = llmClient.enqueueControlledStream()

    // Part 1 of interviewer's question
    asrProvider.emitTranscript('system', {
      text: '请讲一下 Redis 持久化机制',
      startMs: 0,
      endMs: 2000,
      isFinal: true
    })
    clock.advanceMs(700)

    const firstStream = await firstStreamReady
    firstStream.emitChunk('### 核心要点\nRDB 是快照')

    // Shortly after (within 10s), interviewer continues with Part 2 (even without its own question cue)
    clock.advanceMs(1200)
    llmClient.nextChunks = [
      '### 核心要点\nRDB 快照 + AOF 日志，高并发下常用混合持久化。\n### 展开详述\n兼顾恢复速度与数据完整性。'
    ]
    asrProvider.emitTranscript('system', {
      text: '特别是在高并发写入和数据恢复时的权衡',
      startMs: 3200,
      endMs: 5400,
      isFinal: true
    })
    clock.advanceMs(700)
    await flushMicrotasks()

    expect(firstStream.aborted).toBe(true)
    expect(llmClient.streamRequests).toHaveLength(2)
    expect(qaEvents.some((e) => e.type === 'aborted')).toBe(true)
    expect(qaEvents.some((e) => e.type === 'error')).toBe(false)

    const detail = core.getSessionDetail(session.id)!
    expect(detail.qaRecords).toHaveLength(1)
    expect(detail.qaRecords[0]).toMatchObject({
      sequenceNo: 1,
      triggerType: 'silence',
      questionText: '请讲一下 Redis 持久化机制 特别是在高并发写入和数据恢复时的权衡'
    })

    unsubscribe()
  })

  it('applies local non-question filter and LLM [SKIP] gate in dual-channel silence mode without altering speakers', async () => {
    const { core, asrProvider, llmClient, clock } = setupCore()
    core.updateSettings({
      keywordTriggerEnabled: false,
      silenceTriggerEnabled: true,
      silenceTimeoutMs: 600,
      minTriggerCharCount: 6
    })

    const session = core.createSession({ title: '双路静默门控测试', captureMode: 'dual' })
    await core.startAudioCapture(session.id)

    const qaEvents: QaStreamEvent[] = []
    const unsubscribe = core.onQaStreamEvent((ev) => qaEvents.push(ev))

    // 1. Declarative non-question chitchat from interviewer -> filtered locally, LLM not called
    asrProvider.emitTranscript('system', {
      text: '我们这边团队大概有二十个人，主要做电商中台',
      startMs: 0,
      endMs: 3000,
      isFinal: true
    })
    clock.advanceMs(700)
    await flushMicrotasks()
    expect(llmClient.streamRequests).toHaveLength(0)

    // 2. Question-like device check -> reaches LLM with dual [SKIP] gate, LLM returns [SKIP] -> 0 QA records
    clock.advanceMs(3000)
    llmClient.nextChunks = ['[SK', 'IP]']
    asrProvider.emitTranscript('system', {
      text: '你现在那边网络还稳定吗，画面能看到吗？',
      startMs: 5000,
      endMs: 7500,
      isFinal: true
    })
    clock.advanceMs(700)
    await flushMicrotasks()

    expect(llmClient.streamRequests).toHaveLength(1)
    const prompt = String(
      llmClient.streamRequests[0].messages[llmClient.streamRequests[0].messages.length - 1].content
    )
    expect(prompt).toContain(`单个字符 ${SKIP_GATE_TOKEN}`)
    expect(qaEvents.map((e) => e.type)).toEqual(['checking', 'skipped'])

    const detail = core.getSessionDetail(session.id)!
    expect(detail.qaRecords).toHaveLength(0)
    expect(detail.transcriptSegments.every((seg) => seg.speaker === 'interviewer')).toBe(true)

    unsubscribe()
  })

  it('never blocks keyword trigger while another Q&A stream is in flight', async () => {
    const { core, asrProvider, llmClient, clock } = setupCore()
    core.updateSettings({
      keywordTriggerEnabled: true,
      silenceTriggerEnabled: false,
      triggerPhrases: ['我想想']
    })

    const session = core.createSession({ title: '触发词抢占测试', captureMode: 'dual' })
    await core.startAudioCapture(session.id)

    const firstStreamReady = llmClient.enqueueControlledStream()
    const firstPromise = core
      .askQuestion({ sessionId: session.id, questionText: '慢速流式旧问题' })
      .catch(() => null)
    const firstStream = await firstStreamReady
    firstStream.emitChunk('旧回答进行中')

    clock.advanceMs(4000)
    asrProvider.emitTranscript('system', {
      text: '请解释一下 TCP 拥塞控制的四个阶段？',
      startMs: 1000,
      endMs: 3500,
      isFinal: true
    })
    llmClient.nextChunks = ['### 核心要点\n慢启动、拥塞避免、快重传、快恢复。']
    asrProvider.emitTranscript('mic', {
      text: '我想想',
      startMs: 4000,
      endMs: 4600,
      isFinal: true
    })
    await flushMicrotasks()
    await firstPromise

    expect(firstStream.aborted).toBe(true)
    const detail = core.getSessionDetail(session.id)!
    expect(detail.qaRecords).toHaveLength(1)
    expect(detail.qaRecords[0]).toMatchObject({
      triggerType: 'keyword',
      questionText: '请解释一下 TCP 拥塞控制的四个阶段？'
    })
  })

  it('marks pre-existing historical transcript segments as consumed when resuming capture after restart', async () => {
    const { dbPath, core, desktopHost, asrProvider, llmClient, clock } = setupCore()
    core.updateSettings({
      keywordTriggerEnabled: false,
      silenceTriggerEnabled: true,
      silenceTimeoutMs: 400,
      minTriggerCharCount: 6
    })

    const session = core.createSession({ title: '续面历史隔离测试', captureMode: 'mic' })
    await core.startAudioCapture(session.id)

    asrProvider.emitTranscript('mic', {
      text: 'Java的基本类型有哪些？',
      startMs: 1000,
      endMs: 3000,
      isFinal: true
    })
    clock.advanceMs(450)
    await flushMicrotasks()
    expect(llmClient.streamRequests).toHaveLength(1)

    await core.stopAudioCapture()
    core.close()

    // Simulate app restart and resuming capture in the same session
    const restarted = createApplicationCore({
      dbPath,
      ports: { desktopHost, asrProvider, llmClient, clock }
    })
    openCores.push(restarted)
    await restarted.startAudioCapture(session.id)

    clock.advanceMs(5000)
    asrProvider.emitTranscript('mic', {
      text: 'String为什么是不可变的？',
      startMs: 1000,
      endMs: 3200,
      isFinal: true
    })
    clock.advanceMs(450)
    await flushMicrotasks()

    expect(llmClient.streamRequests).toHaveLength(2)
    const detail = restarted.getSessionDetail(session.id)!
    expect(detail.qaRecords).toHaveLength(2)
    expect(detail.qaRecords[1].questionText).toBe('String为什么是不可变的？')
  })

  it('accelerates pending question when candidate starts speaking in dual mode and locks answer until interviewer speaks again', async () => {
    const { core, asrProvider, llmClient, clock } = setupCore()
    core.updateSettings({
      keywordTriggerEnabled: false,
      silenceTriggerEnabled: true,
      transcribeMyVoice: true,
      silenceTimeoutMs: 900,
      minTriggerCharCount: 6
    })

    const session = core.createSession({ title: '双路我开口加速与锁定测试', captureMode: 'dual' })
    await core.startAudioCapture(session.id)

    // Interviewer finishes question, silence timer is 900ms
    asrProvider.emitTranscript('system', {
      text: '请介绍一下 Kafka 如何保证消息不丢失？',
      startMs: 0,
      endMs: 2500,
      isFinal: true
    })
    clock.advanceMs(100)
    await flushMicrotasks()
    expect(llmClient.streamRequests).toHaveLength(0)

    // Candidate starts speaking on mic only 100ms later -> immediately accelerates pending question
    asrProvider.emitTranscript('mic', {
      text: '嗯，这个问题我从生产端、Broker 和消费端三层来说',
      startMs: 2600,
      endMs: 4200,
      isFinal: false
    })
    await flushMicrotasks()
    expect(llmClient.streamRequests).toHaveLength(1)
    expect(core.getSessionDetail(session.id)?.qaRecords[0]?.questionText).toBe(
      '请介绍一下 Kafka 如何保证消息不丢失？'
    )

    // Candidate finishes speaking -> no duplicate trigger
    clock.advanceMs(2000)
    asrProvider.emitTranscript('mic', {
      text: '嗯，这个问题我从生产端、Broker 和消费端三层来说。',
      startMs: 2600,
      endMs: 4600,
      isFinal: true
    })
    await flushMicrotasks()
    expect(llmClient.streamRequests).toHaveLength(1)

    // Interviewer asks a follow-up -> unlocks turn state and triggers normally
    clock.advanceMs(3000)
    asrProvider.emitTranscript('system', {
      text: '那消费端幂等性一般怎么做？',
      startMs: 8000,
      endMs: 9600,
      isFinal: true
    })
    clock.advanceMs(950)
    await flushMicrotasks()
    expect(llmClient.streamRequests).toHaveLength(2)
  })

  it('excludes candidate (me) speech from single-mic keyword extraction and blocks short unknown fragments from interrupting in-flight QA', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const asrProvider = new FakeAsrProvider()
    const llmClient = new FakeLlmClient()
    const voiceprintMatcher = new FakeVoiceprintMatcher()
    const clock = new FakeClock('2026-12-07T12:50:00.000Z')

    const makePcmMs = (durationMs: number, sampleValue: number): Buffer => {
      const samples = Math.floor(durationMs * 16)
      const buf = Buffer.allocUnsafe(samples * 2)
      for (let i = 0; i < samples; i += 1) {
        buf.writeInt16LE(sampleValue, i * 2)
      }
      return buf
    }

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, asrProvider, llmClient, voiceprintMatcher, clock }
    })
    openCores.push(core)
    core.updateLlmConfig({ baseUrl: 'https://api.example.com/v1', model: 'gpt-4o-mini', apiKey: 'sk-test' })
    core.updateAsrConfig({
      provider: 'dashscope',
      dashscope: { model: 'fun-asr-realtime', apiKey: 'sk-dash-valid' }
    })
    core.updateSettings({
      keywordTriggerEnabled: true,
      silenceTriggerEnabled: true,
      triggerPhrases: ['我想想', '嗯'],
      silenceTimeoutMs: 500,
      minTriggerCharCount: 6
    })
    await core.enrollVoiceprint(makePcmMs(4000, 2000)) // "me" = +2000

    const session = core.createSession({ title: '单麦过滤我发言与短句防打断', captureMode: 'mic' })
    await core.startAudioCapture(session.id)

    // 1. Interviewer asks a question -> starts streaming QA
    const firstStreamReady = llmClient.enqueueControlledStream()
    core.pushAudioPcm('mic', makePcmMs(2000, -2000))
    asrProvider.emitTranscript('mic', {
      text: '自动化用例频繁失败可以从哪些方面优化？',
      startMs: 0,
      endMs: 2000,
      isFinal: true
    })
    await core.drainVoiceprint()
    clock.advanceMs(550)
    const firstStream = await firstStreamReady
    firstStream.emitChunk('1. 先分类失败原因。')

    // 2. Short unknown opening fragment ("自动化的话，") arrives mid-stream -> must NOT abort or merge
    clock.advanceMs(1000)
    asrProvider.emitTranscript('mic', {
      text: '自动化的话，',
      startMs: 3000,
      endMs: 3400,
      isFinal: true
    })
    clock.advanceMs(550)
    await flushMicrotasks()
    expect(firstStream.aborted).toBe(false)
    expect(llmClient.streamRequests).toHaveLength(1)

    firstStream.finish()
    await flushMicrotasks()

    // 3. Candidate speaks ("me") containing trigger phrase ("嗯") with no pending interviewer question -> must NOT trigger
    clock.advanceMs(3000)
    core.pushAudioPcm('mic', makePcmMs(2000, 2000))
    asrProvider.emitTranscript('mic', {
      text: '从哪些方面可以进行优化？嗯，首先从分类失败原因入手。',
      startMs: 2000,
      endMs: 4000,
      isFinal: true
    })
    await core.drainVoiceprint()
    await flushMicrotasks()
    expect(llmClient.streamRequests).toHaveLength(1)
  })

  it('aborts unshown checking QA on dual-mode 120ms mic barge-in, resists brief system noise unlock, and rolls back on echo retraction', async () => {
    const { core, asrProvider, llmClient, clock } = setupCore()
    core.updateSettings({
      keywordTriggerEnabled: false,
      silenceTriggerEnabled: true,
      transcribeMyVoice: false,
      silenceTimeoutMs: 400,
      minTriggerCharCount: 6
    })

    const makePcm40Ms = (amplitude: number): Buffer => {
      const buf = Buffer.allocUnsafe(640 * 2)
      for (let i = 0; i < 640; i += 1) {
        buf.writeInt16LE(amplitude, i * 2)
      }
      return buf
    }

    const session = core.createSession({ title: '双路静默让路与防抖测试', captureMode: 'dual' })
    await core.startAudioCapture(session.id)
    expect(asrProvider.getActiveStream('mic')).toBeUndefined()

    const qaEvents: QaStreamEvent[] = []
    const phases: string[] = []
    const unsubQa = core.onQaStreamEvent((ev) => qaEvents.push(ev))
    const unsubDesktop = core.onDesktopEvent((ev) => {
      if (ev.type === 'turnPhase') phases.push(ev.phase)
    })

    // 1. Interviewer speaks a borderline question -> enters `checking` state (unshown)
    const checkingStreamReady = llmClient.enqueueControlledStream()
    asrProvider.emitTranscript('system', {
      text: '你平时用什么编辑器写代码呀？',
      startMs: 0,
      endMs: 2000,
      isFinal: true
    })
    clock.advanceMs(450)
    const checkingStream = await checkingStreamReady
    expect(qaEvents.some((e) => e.type === 'checking')).toBe(true)
    expect(core.getActiveQaStream()).toBeNull()

    // 2. Candidate speaks 3 consecutive active mic PCM frames (120ms) even with transcribeMyVoice=false
    // -> locks user_speaking WITHOUT aborting the in-flight interviewer question
    for (let i = 0; i < 3; i += 1) {
      clock.advanceMs(40)
      core.pushAudioPcm('mic', makePcm40Ms(4000))
    }
    await flushMicrotasks()
    expect(checkingStream.aborted).toBe(false)
    expect(phases[phases.length - 1]).toBe('user_speaking')

    // Let the interviewer's in-flight question finish normally so candidate can read it while speaking
    checkingStream.emitChunk('我平时主要用 VS Code\n---\n1. 插件生态好，调试方便。')
    checkingStream.finish()
    await flushMicrotasks()
    expect(core.getSessionDetail(session.id)?.qaRecords).toHaveLength(1)

    // 3. Single-frame system noise spike (40ms) and brief "嗯" backchannel must NOT unlock user_speaking
    clock.advanceMs(100)
    core.pushAudioPcm('system', makePcm40Ms(1000))
    clock.advanceMs(40)
    core.pushAudioPcm('system', makePcm40Ms(0))
    asrProvider.emitTranscript('system', {
      text: '嗯',
      startMs: 3000,
      endMs: 3200,
      isFinal: true
    })
    expect(phases[phases.length - 1]).toBe('user_speaking')

    // 4. Sustained interviewer speech (7 consecutive 40ms frames = 280ms) unlocks back to listening
    for (let i = 0; i < 7; i += 1) {
      clock.advanceMs(40)
      core.pushAudioPcm('system', makePcm40Ms(3000))
    }
    expect(phases[phases.length - 1]).toBe('listening')

    // 5. Single-char `~` skip token aborts on char 1, while normal single-char first delta passes with 0 buffering
    qaEvents.length = 0
    clock.advanceMs(3000)
    llmClient.nextChunks = ['~']
    asrProvider.emitTranscript('system', {
      text: '好的听得见吗声音可以吗？',
      startMs: 6000,
      endMs: 7500,
      isFinal: true
    })
    clock.advanceMs(450)
    await flushMicrotasks()
    expect(qaEvents.map((e) => e.type)).toEqual(['checking', 'skipped'])

    unsubQa()
    unsubDesktop()
  })

  it.each(['manual', 'AI'])('keeps a clear follow-up after a %s speaker correction to me', async (source) => {
    const { core, asrProvider, llmClient, clock } = setupCore()
    const expectedRequests = source === 'AI' ? 1 : 0
    core.updateSettings({
      keywordTriggerEnabled: false,
      silenceTriggerEnabled: true,
      singleMicAiSpeakerEnabled: source === 'AI',
      silenceTimeoutMs: 600,
      minTriggerCharCount: 6
    })

    const session = core.createSession({ title: '单麦AI纠偏与追问穿透测试', captureMode: 'mic' })
    await core.startAudioCapture(session.id)

    llmClient.nextCompleteResponses.push('ME')
    llmClient.nextChunks = [SKIP_GATE_TOKEN]
    asrProvider.emitTranscript('mic', {
      text: '那我先讲一下为什么当时选了消息队列解耦',
      startMs: 0,
      endMs: 2500,
      isFinal: true
    })
    await flushMicrotasks()
    const first = core.getSessionDetail(session.id)!.transcriptSegments[0]
    if (source === 'manual') core.updateTranscriptSegmentSpeaker(session.id, first.id, 'me')
    expect(core.getSessionDetail(session.id)!.transcriptSegments[0].speaker).toBe('me')
    clock.advanceMs(700)
    await flushMicrotasks()
    expect(llmClient.streamRequests).toHaveLength(expectedRequests)
    expect(core.getSessionDetail(session.id)?.qaRecords).toHaveLength(0)

    llmClient.nextCompleteResponses.push('INTERVIEWER')
    llmClient.nextChunks = ['削峰填谷 → 异步解耦 → 最终一致性\n---\n1. 防止突发流量打垮下游。']
    clock.advanceMs(500)
    asrProvider.emitTranscript('mic', {
      text: '消息队列怎么保证消息不丢失和顺序消费？',
      startMs: 3200,
      endMs: 5600,
      isFinal: true
    })
    clock.advanceMs(650)
    await flushMicrotasks()

    expect(llmClient.streamRequests).toHaveLength(expectedRequests + 1)
    expect(core.getSessionDetail(session.id)?.qaRecords[0]?.questionText).toBe(
      '消息队列怎么保证消息不丢失和顺序消费？'
    )
  })
})
