import { describe, expect, it } from 'vitest'
import { createApplicationCore } from '../../src/main/core/app-core'
import type { QaStreamEvent } from '../../src/shared/domain'
import { FakeAsrProvider } from '../fakes/fake-asr-provider'
import { FakeClock, FakeDesktopHost } from '../fakes/fake-desktop-host'
import { FakeLlmClient } from '../fakes/fake-llm-client'

async function flushAsync(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve))
  await new Promise<void>((resolve) => setImmediate(resolve))
}

describe('连续追问合并、语义中断与四入口统一取消', () => {
  it('在途自动问答期间，面试官短间隔连续多条追问自动合并为单次排队请求', async () => {
    const clock = new FakeClock('2026-01-01T00:00:00.000Z')
    const asrProvider = new FakeAsrProvider()
    const llmClient = new FakeLlmClient()
    const core = createApplicationCore({
      dbPath: ':memory:',
      ports: { desktopHost: new FakeDesktopHost(), asrProvider, llmClient, clock }
    })

    core.updateLlmConfig({ model: 'gpt-4o-mini', apiKey: 'test-key' })
    core.updateAsrConfig({ provider: 'dashscope', dashscope: { model: 'fun-asr-realtime', apiKey: 'test' } })
    core.updateSettings({ silenceTriggerEnabled: true, silenceTimeoutMs: 500 })

    const session = core.createSession({ title: '追问合并', captureMode: 'dual' })
    await core.startAudioCapture(session.id)

    let releaseFirst!: () => void
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    const originalStream = llmClient.streamChat.bind(llmClient)
    let callCount = 0
    llmClient.streamChat = async (req, onDelta) => {
      callCount += 1
      if (callCount === 1) {
        onDelta('## 简略回答\n第一题回答中')
        await firstGate
        return '## 简略回答\n第一题回答完成\n## 详细回答\n第一题详细内容'
      }
      return originalStream(req, onDelta)
    }

    // Question 1 starts in-flight
    asrProvider.emitTranscript('system', { text: '你怎么建的索引？', startMs: 0, endMs: 1000, isFinal: true })
    clock.advanceMs(500)
    await flushAsync()
    expect(callCount).toBe(1)

    // Interviewer asks two consecutive followups while Q1 is still in-flight
    clock.advanceMs(600)
    asrProvider.emitTranscript('system', { text: '这三个字段的顺序也讲一下。', startMs: 1600, endMs: 2600, isFinal: true })
    clock.advanceMs(500)
    await flushAsync()

    clock.advanceMs(600)
    asrProvider.emitTranscript('system', { text: '最左前缀原则在这里怎么生效？', startMs: 3700, endMs: 4800, isFinal: true })
    clock.advanceMs(500)
    await flushAsync()

    // Release Q1 -> should dispatch ONE merged request containing both followups
    releaseFirst()
    await flushAsync()
    await flushAsync()

    expect(callCount).toBe(2)
    const records = core.getSessionDetail(session.id)!.qaRecords
    expect(records).toHaveLength(2)
    expect(records[1].questionText).toContain('这三个字段的顺序也讲一下。')
    expect(records[1].questionText).toContain('最左前缀原则在这里怎么生效？')

    await core.stopAudioCapture()
    core.close()
  })

  it('语义中断保留已生成部分正文并标注 interrupted，旧流迟到数据不写脏视图与数据库', async () => {
    const clock = new FakeClock('2026-01-01T00:00:00.000Z')
    const asrProvider = new FakeAsrProvider()
    const llmClient = new FakeLlmClient()
    const core = createApplicationCore({
      dbPath: ':memory:',
      ports: { desktopHost: new FakeDesktopHost(), asrProvider, llmClient, clock }
    })

    core.updateLlmConfig({ model: 'gpt-4o-mini', apiKey: 'test-key' })
    const session = core.createSession({ title: '语义中断', captureMode: 'dual' })
    const qaEvents: QaStreamEvent[] = []
    core.onQaStreamEvent((e) => qaEvents.push(e))

    let pushOldDelta!: (chunk: string) => void
    let resolveOld!: (text: string) => void
    let releaseNew!: () => void
    const newGate = new Promise<void>((resolve) => {
      releaseNew = resolve
    })

    let calls = 0
    llmClient.streamChat = async (_req, onDelta) => {
      calls += 1
      if (calls === 1) {
        pushOldDelta = onDelta
        onDelta('旧回答前半段')
        onDelta('以及节流缓冲中的尾部')
        return await new Promise<string>((resolve) => {
          resolveOld = resolve
        })
      }
      await newGate
      onDelta('新回答正文')
      return '新回答正文'
    }

    // Start Q1
    const q1Promise = core.askQuestion({ sessionId: session.id, questionText: '第一题' })
    await flushAsync()

    // Interrupt with Q2 while Q1 still has buffered delta
    const q2Promise = core.askQuestion({ sessionId: session.id, questionText: '第二题' })
    await flushAsync()

    // While Q2 has no visible body yet, getActiveQaStream exposes Q1's partial text marked interrupted
    const snapshot = core.getActiveQaStream()
    expect(snapshot?.interrupted).toBe(true)
    expect(snapshot?.questionText).toBe('第一题')
    expect(snapshot?.briefAnswer).toContain('旧回答前半段')
    expect(snapshot?.briefAnswer).toContain('以及节流缓冲中的尾部')

    // Old stream emits stale delta and resolves late -> must NOT pollute view or DB
    pushOldDelta('旧流迟到脏数据')
    resolveOld('旧流迟到完成脏数据')
    await q1Promise.catch(() => null)
    await flushAsync()

    expect(core.getSessionDetail(session.id)!.qaRecords).toHaveLength(0)
    expect(core.getActiveQaStream()?.briefAnswer).not.toContain('脏数据')

    // Complete Q2
    releaseNew()
    await q2Promise
    await flushAsync()

    const records = core.getSessionDetail(session.id)!.qaRecords
    expect(records).toHaveLength(1)
    expect(records[0].questionText).toBe('第二题')
    expect(records[0].briefAnswer).toBe('新回答正文')
    expect(qaEvents.some((e) => e.type === 'aborted')).toBe(true)

    core.close()
  })

  it('触发词触发会清空残余排队自动题，截屏触发在异步截屏期间不与自动停顿冲突', async () => {
    const clock = new FakeClock('2026-01-01T00:00:00.000Z')
    const asrProvider = new FakeAsrProvider()
    const llmClient = new FakeLlmClient()
    const desktopHost = new FakeDesktopHost()

    let releaseCapture!: () => void
    const captureGate = new Promise<void>((resolve) => {
      releaseCapture = resolve
    })
    const tinyPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII='
    desktopHost.captureScreen = async () => {
      await captureGate
      return { dataUrl: tinyPng, width: 1, height: 1, mimeType: 'image/png' }
    }

    const core = createApplicationCore({
      dbPath: ':memory:',
      ports: { desktopHost, asrProvider, llmClient, clock }
    })

    core.updateLlmConfig({ model: 'gpt-4o-mini', apiKey: 'test-key' })
    core.updateAsrConfig({ provider: 'dashscope', dashscope: { model: 'fun-asr-realtime', apiKey: 'test' } })
    core.updateSettings({
      silenceTriggerEnabled: true,
      silenceTimeoutMs: 500,
      keywordTriggerEnabled: true,
      triggerPhrases: ['我想想']
    })

    const session = core.createSession({ title: '四入口统一', captureMode: 'dual' })
    await core.startAudioCapture(session.id)

    let releaseFirst!: () => void
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    const originalStream = llmClient.streamChat.bind(llmClient)
    let callCount = 0
    llmClient.streamChat = async (req, onDelta) => {
      callCount += 1
      if (callCount === 1) {
        await firstGate
        return '## 简略回答\n第一题\n## 详细回答\n详情'
      }
      return originalStream(req, onDelta)
    }

    // Q1 in-flight, Q2 queued
    asrProvider.emitTranscript('system', { text: '第一个问题是什么？', startMs: 0, endMs: 1000, isFinal: true })
    clock.advanceMs(500)
    await flushAsync()

    asrProvider.emitTranscript('system', { text: '排队中的第二个问题？', startMs: 1200, endMs: 2200, isFinal: true })
    clock.advanceMs(500)
    await flushAsync()

    // Keyword trigger fires -> should cancel Q1, consume Q2, and leave no stale queued turn
    asrProvider.emitTranscript('mic', { text: '我想想', startMs: 2300, endMs: 2800, isFinal: true })
    releaseFirst()
    await flushAsync()
    await flushAsync()

    expect(callCount).toBe(2)

    // Screenshot QA starts -> cancels pending silence trigger even if captureScreen is async
    const screenshotPromise = core.triggerScreenshotQa(session.id)
    asrProvider.emitTranscript('system', { text: '截屏期间到达的问题？', startMs: 3000, endMs: 4000, isFinal: true })
    clock.advanceMs(500)
    await flushAsync()
    releaseCapture()
    const screenshotRecord = await screenshotPromise
    await flushAsync()

    expect(screenshotRecord?.triggerType).toBe('screenshot')
    // No extra silence QA ran during screenshot capture
    expect(callCount).toBe(3)

    await core.stopAudioCapture()
    core.close()
  })

  it('四入口连续切换且旧流乱序返回时，仅最终活动任务落库且零旧流误写', async () => {
    const clock = new FakeClock('2026-01-01T00:00:00.000Z')
    const asrProvider = new FakeAsrProvider()
    const llmClient = new FakeLlmClient()
    const desktopHost = new FakeDesktopHost()
    const tinyPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII='
    desktopHost.captureScreen = async () => ({
      dataUrl: tinyPng,
      width: 1,
      height: 1,
      mimeType: 'image/png'
    })

    const core = createApplicationCore({
      dbPath: ':memory:',
      ports: { desktopHost, asrProvider, llmClient, clock }
    })

    core.updateLlmConfig({ model: 'gpt-4o-mini', apiKey: 'test-key' })
    core.updateAsrConfig({ provider: 'dashscope', dashscope: { model: 'fun-asr-realtime', apiKey: 'test' } })
    core.updateSettings({
      silenceTriggerEnabled: true,
      silenceTimeoutMs: 500,
      keywordTriggerEnabled: true,
      triggerPhrases: ['我想想']
    })

    const session = core.createSession({ title: '四入口连续切换', captureMode: 'dual' })
    await core.startAudioCapture(session.id)

    const resolvers: Array<(text: string) => void> = []
    llmClient.streamChat = async (_req, onDelta) => {
      const idx = resolvers.length
      onDelta(`流-${idx}-片段`)
      return await new Promise<string>((resolve) => {
        resolvers.push(resolve)
      })
    }

    // 1. Silence trigger
    asrProvider.emitTranscript('system', { text: '停顿触发的问题？', startMs: 0, endMs: 1000, isFinal: true })
    clock.advanceMs(500)
    await flushAsync()

    // 2. Keyword trigger interrupts silence
    asrProvider.emitTranscript('system', { text: '触发词对应的问题？', startMs: 1200, endMs: 2000, isFinal: true })
    asrProvider.emitTranscript('mic', { text: '我想想', startMs: 2100, endMs: 2400, isFinal: true })
    await flushAsync()

    // 3. Pure text interrupts keyword
    const textPromise = core.askQuestion({ sessionId: session.id, questionText: '纯文本追问' })
    await flushAsync()

    // 4. Screenshot interrupts pure text
    const screenshotPromise = core.triggerScreenshotQa(session.id)
    await flushAsync()

    expect(resolvers).toHaveLength(4)

    // Resolve all 4 streams out of order: 1, 0, 2, then finally 3 (the active screenshot task)
    resolvers[1]('旧流1迟到')
    resolvers[0]('旧流0迟到')
    resolvers[2]('旧流2迟到')
    await textPromise.catch(() => null)
    await flushAsync()
    expect(core.getSessionDetail(session.id)!.qaRecords).toHaveLength(0)

    resolvers[3]('最终截屏答案')
    const finalRecord = await screenshotPromise
    await flushAsync()

    const records = core.getSessionDetail(session.id)!.qaRecords
    expect(records).toHaveLength(1)
    expect(records[0].id).toBe(finalRecord?.id)
    expect(records[0].triggerType).toBe('screenshot')
    expect(records[0].briefAnswer).toBe('流-3-片段')

    await core.stopAudioCapture()
    core.close()
  })
})
