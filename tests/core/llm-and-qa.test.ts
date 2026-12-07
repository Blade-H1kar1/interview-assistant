import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_APP_SETTINGS, type QaStreamEvent } from '@shared/domain'
import { createApplicationCore } from '../../src/main/core/app-core'
import { flushLlmDebugLogs } from '../../src/main/core/llm-debug-logger'
import { buildQaMessages } from '../../src/main/core/prompt-builder'
import { parseCombinedPostProcessResponse } from '../../src/main/core/transcript-post-processor'
import { FakeAsrProvider } from '../fakes/fake-asr-provider'
import { FakeClock, FakeDesktopHost } from '../fakes/fake-desktop-host'
import { FakeLlmClient } from '../fakes/fake-llm-client'

const tempDirs: string[] = []

function createTempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'interview-assist-qa-'))
  tempDirs.push(dir)
  return join(dir, 'interview-assist.db')
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('ApplicationCore — Secure LLM Config & Streaming Manual Q&A', () => {
  it('encrypts API key via DesktopHostPort, masks it on reads, persists across restarts, and tests connection', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const llmClient = new FakeLlmClient()
    const clock = new FakeClock('2026-12-05T14:00:00.000Z')

    const core = createApplicationCore({ dbPath, ports: { desktopHost, llmClient, clock } })

    expect(core.getLlmConfig()).toEqual({
      baseUrl: 'https://api.openai.com/v1',
      model: '',
      hasApiKey: false,
      apiKeyMask: ''
    })

    const saved = core.updateLlmConfig({
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-secret-1234567890abcd'
    })

    expect(saved.baseUrl).toBe('https://api.deepseek.com/v1')
    expect(saved.model).toBe('deepseek-chat')
    expect(saved.hasApiKey).toBe(true)
    expect(saved.apiKeyMask).not.toContain('1234567890')
    expect(saved.apiKeyMask).toContain('abcd')

    // Updating model without apiKey keeps the encrypted key intact
    const updatedModel = core.updateLlmConfig({ model: 'deepseek-reasoner' })
    expect(updatedModel.hasApiKey).toBe(true)
    expect(updatedModel.model).toBe('deepseek-reasoner')

    const testResult = await core.testLlmConnection()
    expect(testResult.ok).toBe(true)
    expect(llmClient.testRequests).toEqual([
      {
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-reasoner',
        apiKey: 'sk-secret-1234567890abcd'
      }
    ])

    core.close()

    const restarted = createApplicationCore({ dbPath, ports: { desktopHost, llmClient, clock } })
    expect(restarted.getLlmConfig()).toEqual(updatedModel)
    restarted.close()
  })

  it('streams two-section Q&A with job context, ASR typo correction, multi-turn history, and persists records', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const llmClient = new FakeLlmClient()
    const clock = new FakeClock('2026-12-05T14:00:00.000Z')

    const core = createApplicationCore({ dbPath, ports: { desktopHost, llmClient, clock } })
    core.updateLlmConfig({
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-4o-mini',
      apiKey: 'sk-live-key-9999'
    })

    const session = core.createSession({
      title: '前端架构一面',
      position: '高级前端工程师',
      jd: '负责桌面端性能优化与状态管理架构'
    })

    const events: QaStreamEvent[] = []
    const unsubscribe = core.onQaStreamEvent((event) => events.push(event))

    const firstRecord = await core.askQuestion({
      sessionId: session.id,
      questionText: '请聊聊浏览器事件循环和微任务'
    })

    expect(firstRecord.sequenceNo).toBe(1)
    expect(firstRecord.triggerType).toBe('text')
    expect(firstRecord.briefAnswer).toContain('事件循环与微任务队列')
    expect(firstRecord.detailedAnswer).toContain('区分宏任务和微任务')
    expect(events.map((e) => e.type)).toEqual(['start', 'delta', 'delta', 'done'])

    const firstSystemPrompt = llmClient.streamRequests[0].messages[0].content
    expect(firstSystemPrompt).toContain('高级前端工程师')
    expect(firstSystemPrompt).toContain('负责桌面端性能优化与状态管理架构')
    expect(firstSystemPrompt).toContain('同音错别字')
    expect(firstSystemPrompt).toContain('核心要点')
    expect(firstSystemPrompt).toContain('展开详述')

    // Follow-up question carries prior Q&A turn in messages
    clock.advanceMs(15_000)
    llmClient.nextChunks = ['### 核心要点\n- 用 AbortController 取消过期请求。\n\n### 展开详述\n结合状态机避免竞态覆盖。']
    const secondRecord = await core.askQuestion({
      sessionId: session.id,
      questionText: '那如果接口并发竞态怎么处理？'
    })

    expect(secondRecord.sequenceNo).toBe(2)
    const secondMessages = llmClient.streamRequests[1].messages
    expect(
      secondMessages.some(
        (m) => m.role === 'user' && typeof m.content === 'string' && m.content.includes('事件循环')
      )
    ).toBe(true)
    expect(
      secondMessages.some(
        (m) =>
          m.role === 'assistant' &&
          typeof m.content === 'string' &&
          m.content.includes('宏任务和微任务')
      )
    ).toBe(true)

    unsubscribe()
    core.close()

    const restarted = createApplicationCore({ dbPath, ports: { desktopHost, llmClient, clock } })
    const detail = restarted.getSessionDetail(session.id)
    expect(detail?.qaRecords).toHaveLength(2)
    expect(detail?.qaRecords[0].sequenceNo).toBe(1)
    expect(detail?.qaRecords[1].sequenceNo).toBe(2)
    restarted.close()
  })

  it('respects answer preferences including fast mode, custom style prompt, and font size', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const llmClient = new FakeLlmClient()
    const clock = new FakeClock('2026-12-05T14:00:00.000Z')

    const core = createApplicationCore({ dbPath, ports: { desktopHost, llmClient, clock } })
    core.updateLlmConfig({
      baseUrl: 'https://api.example.com/v1',
      model: 'qwen-plus',
      apiKey: 'sk-qwen-8888'
    })
    core.updateSettings({
      answerMode: 'fast',
      answerStyle: 'custom',
      customStylePrompt: '尽量结合 STAR 法则与量化指标作答',
      answerFontSize: 18
    })

    const session = core.createSession()
    llmClient.nextChunks = ['我在上一个项目中把首屏加载从 2.4 秒优化到了 0.8 秒。']
    const record = await core.askQuestion({
      sessionId: session.id,
      questionText: '说说你做过的性能优化'
    })

    expect(record.briefAnswer).toBe('')
    expect(record.detailedAnswer).toBe('我在上一个项目中把首屏加载从 2.4 秒优化到了 0.8 秒。')

    const sysPrompt = llmClient.streamRequests[0].messages[0].content
    expect(sysPrompt).toContain('STAR 法则')
    expect(sysPrompt).toContain('极快极简')
    expect(sysPrompt).not.toContain('### 核心要点')

    core.close()

    const restarted = createApplicationCore({ dbPath, ports: { desktopHost, llmClient, clock } })
    expect(restarted.getSettings().answerMode).toBe('fast')
    expect(restarted.getSettings().answerFontSize).toBe(18)
    expect(restarted.getSettings().customStylePrompt).toBe('尽量结合 STAR 法则与量化指标作答')
    restarted.close()
  })

  it('supports keyless local Ollama endpoints and rejects asking questions on ended sessions', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const llmClient = new FakeLlmClient()
    const clock = new FakeClock('2026-12-05T14:00:00.000Z')

    const core = createApplicationCore({ dbPath, ports: { desktopHost, llmClient, clock } })
    core.updateLlmConfig({
      baseUrl: 'http://localhost:11434/v1',
      model: 'qwen2.5:14b'
    })

    const testResult = await core.testLlmConnection()
    expect(testResult.ok).toBe(true)

    const session = core.createSession({ title: '本地模型测试' })
    llmClient.nextChunks = ['**核心要点**：本地推理零费用。\n**展开详述**：适合离线练习与隐私敏感场景。']
    const record = await core.askQuestion({
      sessionId: session.id,
      questionText: '本地模型有什么优势？'
    })
    expect(record.briefAnswer).toBe('本地推理零费用。')
    expect(record.detailedAnswer).toBe('适合离线练习与隐私敏感场景。')

    // Historically ended sessions remain directly interactive without a read-only lock
    core.endSession(session.id)
    const followUp = await core.askQuestion({
      sessionId: session.id,
      questionText: '结束后还能继续补充提问吗？'
    })
    expect(followUp.sequenceNo).toBe(2)

    core.close()
  })

  it('builds prompt blocks for answerMode × answerStyle without leaking unused custom prompt', () => {
    const baseSession = {
      id: 's1',
      title: '测试会话',
      position: '',
      jd: '',
      resumeId: null,
      mountedKbIds: [],
      hotwords: [],
      status: 'active' as const,
      captureMode: 'dual' as const,
      qaCount: 0,
      createdAt: '2026-12-05T14:00:00.000Z',
      updatedAt: '2026-12-05T14:00:00.000Z'
    }

    const standardMessages = buildQaMessages({
      session: baseSession,
      recentQaRecords: [],
      settings: {
        ...DEFAULT_APP_SETTINGS,
        answerMode: 'standard',
        answerStyle: 'default',
        customStylePrompt: '这段不应在默认风格下注入'
      },
      questionText: '说说 Redis 持久化'
    })
    const standardSystem = standardMessages[0].content as string
    const standardUserTurn = standardMessages[standardMessages.length - 1].content as string

    expect(standardSystem).toContain('核心要点')
    expect(standardSystem).toContain('要点A → 要点B → 要点C')
    expect(standardSystem).toContain('口语要点')
    expect(standardSystem).not.toContain('这段不应在默认风格下注入')
    // First turn omits redundant per-turn directive to minimize tokens
    expect(standardUserTurn).not.toContain('本轮格式')

    const fastMessages = buildQaMessages({
      session: baseSession,
      recentQaRecords: [
        {
          id: 'qa-prev',
          sessionId: baseSession.id,
          sequenceNo: 1,
          questionText: '上一题',
          triggerType: 'manual',
          imagePath: null,
          briefAnswer: '要点',
          detailedAnswer: '展开',
          rawAnswer: '### 核心要点\n要点\n### 展开详述\n展开',
          sourceBadges: [],
          createdAt: '2026-12-05T12:00:00.000Z'
        }
      ],
      settings: {
        ...DEFAULT_APP_SETTINGS,
        answerMode: 'fast',
        answerStyle: 'default'
      },
      questionText: '说说 Redis 持久化'
    })
    const fastSystem = fastMessages[0].content as string
    const fastUserTurn = fastMessages[fastMessages.length - 1].content as string

    expect(fastSystem).toContain('极快极简')
    expect(fastSystem).toContain('首句直接给可脱口而出的核心结论')
    expect(fastSystem).toContain('`1.`')
    expect(fastSystem).not.toContain('### 核心要点')
    expect(fastUserTurn).toContain('本轮格式')
    expect(fastUserTurn).toContain('极快极简')
  })

  it('persists answerStyle across restarts', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const llmClient = new FakeLlmClient()
    const clock = new FakeClock('2026-12-05T14:00:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, llmClient, clock }
    })
    core.updateSettings({ answerStyle: 'custom' })
    core.close()

    const restarted = createApplicationCore({ dbPath, ports: { desktopHost, llmClient, clock } })
    expect(restarted.getSettings().answerStyle).toBe('custom')
    restarted.close()
  })

  it('writes full LLM context and response log files into llmDebugLogDir without leaking API keys', async () => {
    const dbPath = createTempDbPath()
    const logDir = join(mkdtempSync(join(tmpdir(), 'interview-assist-llm-logs-')), 'llm')
    tempDirs.push(join(logDir, '..'))
    const desktopHost = new FakeDesktopHost()
    const llmClient = new FakeLlmClient()
    const clock = new FakeClock('2026-12-05T15:30:00.000Z')

    const core = createApplicationCore({
      dbPath,
      llmDebugLogDir: logDir,
      ports: { desktopHost, llmClient, clock }
    })
    core.updateLlmConfig({
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-4o-mini',
      apiKey: 'sk-super-secret-do-not-log'
    })

    const session = core.createSession({
      title: '调试日志测试',
      position: '前端架构师'
    })

    await core.askQuestion({
      sessionId: session.id,
      questionText: '说说浏览器的渲染流程'
    })
    await flushLlmDebugLogs()

    const files = readdirSync(logDir)
    expect(files).toHaveLength(1)
    expect(files[0]).toMatch(/_q01_.*\.md$/)

    const logContent = readFileSync(join(logDir, files[0]), 'utf-8')
    expect(logContent).toContain('调试日志测试')
    expect(logContent).toContain('gpt-4o-mini')
    expect(logContent).toContain('role: system')
    expect(logContent).toContain('前端架构师')
    expect(logContent).toContain('role: user')
    expect(logContent).toContain('说说浏览器的渲染流程')
    expect(logContent).toContain('## Response (done)')
    expect(logContent).toMatch(/- timing: ttft=\d+ms, total=\d+ms/)
    expect(logContent).not.toContain('sk-super-secret-do-not-log')

    // Writing more than 10 logs keeps only the latest 10 files
    for (let i = 2; i <= 12; i += 1) {
      clock.advanceMs(1000)
      await core.askQuestion({
        sessionId: session.id,
        questionText: `第 ${i} 个测试问题`
      })
    }
    await flushLlmDebugLogs()
    const prunedFiles = readdirSync(logDir).sort()
    expect(prunedFiles).toHaveLength(10)
    expect(prunedFiles[0]).toMatch(/_q03_/)
    expect(prunedFiles[9]).toMatch(/_q12_/)

    core.close()
  })

  it('keeps system prompt byte-identical across turns for KV prefix cache and keeps BM25 snippets out of history', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const llmClient = new FakeLlmClient()
    const clock = new FakeClock('2026-12-05T15:30:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, llmClient, clock }
    })
    core.updateLlmConfig({
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-4o-mini',
      apiKey: 'sk-kv-cache-test'
    })

    const resume = core.createResume({
      title: '后端简历',
      content: '负责交易核心系统稳定性与高并发架构演进。',
      hotwords: ['Sentinel', 'Redisson']
    })
    const kb = core.createKnowledgeBase({ name: '中间件题库', hotwords: ['Kafka'] })
    core.createKnowledgeDocument({
      kbId: kb.id,
      title: '核心交易架构',
      isPinned: true,
      content: '交易核心采用读写分离与本地缓存二级兜底。'
    })
    const filler = (topic: string): string =>
      Array.from(
        { length: 160 },
        (_, i) =>
          `## ${topic} 详情 ${i + 1}\n工程实践中需要结合业务吞吐特征制定容量评估与压测基准，持续观测内存水位、连接池利用率与毛刺抖动情况。`
      ).join('\n\n')
    core.createKnowledgeDocument({
      kbId: kb.id,
      title: 'Redis 缓存架构',
      content: '## 布隆过滤器防穿透\n网关前置 BloomFilter_Unique_Token 拦截恶意不存在 Key。\n\n' + filler('Redis')
    })
    core.createKnowledgeDocument({
      kbId: kb.id,
      title: 'Kafka 消费模型',
      content: '## Rebalance 优化\n通过 CooperativeStickyAssignor_Unique_Token 减少消费组重平衡停顿。\n\n' + filler('Kafka')
    })

    const session = core.createSession({
      title: 'KV Cache 稳定性测试',
      position: '高级后端工程师',
      resumeId: resume.id,
      mountedKbIds: [kb.id]
    })

    llmClient.nextChunks = ['### 核心要点\n前置布隆过滤器。\n### 展开详述\n在网关层拦截不存在的 Key。']
    await core.askQuestion({
      sessionId: session.id,
      questionText: 'Redis 怎么用布隆过滤器防穿透？'
    })

    clock.advanceMs(20_000)
    llmClient.nextChunks = ['### 核心要点\n使用协作粘性分配策略。\n### 展开详述\n减少消费组 STW 停顿。']
    await core.askQuestion({
      sessionId: session.id,
      questionText: 'Kafka Rebalance 怎么优化？'
    })

    const turn1Messages = llmClient.streamRequests[0].messages
    const turn2Messages = llmClient.streamRequests[1].messages

    // Byte-identical system prompt across turns
    expect(turn2Messages[0].content).toBe(turn1Messages[0].content)

    // Turn 1 BM25 snippet appears in Turn 1's final user message, NOT in Turn 2's history
    expect(String(turn1Messages[turn1Messages.length - 1].content)).toContain('BloomFilter_Unique_Token')
    const turn2History = turn2Messages.slice(1, -1)
    expect(turn2History).toHaveLength(2)
    expect(
      turn2History.some((m) => String(m.content).includes('BloomFilter_Unique_Token'))
    ).toBe(false)
    expect(String(turn2Messages[turn2Messages.length - 1].content)).toContain(
      'CooperativeStickyAssignor_Unique_Token'
    )

    core.close()
  })

  it('injects recent real transcript segments chronologically into final user message with candidate-overrides-AI instruction', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const llmClient = new FakeLlmClient()
    const asrProvider = new FakeAsrProvider()
    const clock = new FakeClock('2026-12-05T15:30:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, llmClient, asrProvider, clock }
    })
    core.updateLlmConfig({
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-4o-mini',
      apiKey: 'sk-transcript-test'
    })
    core.updateAsrConfig({
      provider: 'dashscope',
      dashscope: { model: 'paraformer-realtime-v2', apiKey: 'sk-dash-key' }
    })
    core.updateSettings({ transcribeMyVoice: true })

    const session = core.createSession({ title: '实时对话注入测试', captureMode: 'dual' })
    await core.startAudioCapture(session.id)

    // Stale segment (> 3 minutes before the question) should be excluded
    asrProvider.emitTranscript('system', {
      text: '四分钟前的旧寒暄内容',
      startMs: 1000,
      endMs: 2000,
      isFinal: true
    })

    clock.advanceMs(240_000)
    asrProvider.emitTranscript('system', {
      text: '你们订单系统用的是什么消息队列？',
      startMs: 241_000,
      endMs: 244_000,
      isFinal: true
    })
    clock.advanceMs(5_000)
    asrProvider.emitTranscript('mic', {
      text: '我们实际用的是 RocketMQ 事务消息，不是 Kafka。',
      startMs: 246_000,
      endMs: 250_000,
      isFinal: true
    })

    await core.askQuestion({
      sessionId: session.id,
      questionText: '那它的半消息回查机制是怎么保证一致性的？'
    })

    const messages = llmClient.streamRequests[0].messages
    const systemPrompt = String(messages[0].content)
    const finalUserPrompt = String(messages[messages.length - 1].content)

    expect(systemPrompt).not.toContain('RocketMQ 事务消息')
    expect(finalUserPrompt).not.toContain('四分钟前的旧寒暄内容')
    expect(finalUserPrompt).toContain('以「我」实际说过的内容为准')

    const interviewerIdx = finalUserPrompt.indexOf('面试官：你们订单系统用的是什么消息队列？')
    const meIdx = finalUserPrompt.indexOf('我：我们实际用的是 RocketMQ 事务消息，不是 Kafka。')
    expect(interviewerIdx).toBeGreaterThan(-1)
    expect(meIdx).toBeGreaterThan(interviewerIdx)

    await core.stopAudioCapture()
    core.close()
  })

  it('includes light resume-practice append instruction only when resume or direct docs exist while preserving oral style rules', () => {
    const baseSession = {
      id: 's1',
      title: '测试会话',
      position: '后端工程师',
      jd: '',
      resumeId: null,
      mountedKbIds: [],
      hotwords: [],
      status: 'active' as const,
      captureMode: 'dual' as const,
      qaCount: 0,
      createdAt: '2026-12-05T14:00:00.000Z',
      updatedAt: '2026-12-05T14:00:00.000Z'
    }

    const withoutMaterials = buildQaMessages({
      session: baseSession,
      recentQaRecords: [],
      settings: { ...DEFAULT_APP_SETTINGS, answerMode: 'standard', answerStyle: 'default' },
      questionText: '为什么 MySQL 用 B+ 树？'
    })
    const sysWithout = String(withoutMaterials[0].content)
    expect(sysWithout).not.toContain('结合个人项目实践提示')
    expect(sysWithout).toContain('B+ 树的非叶子节点只存索引不存数据')
    expect(sysWithout).toContain('大白话')

    const withResume = buildQaMessages({
      session: baseSession,
      recentQaRecords: [],
      settings: { ...DEFAULT_APP_SETTINGS, answerMode: 'standard', answerStyle: 'default' },
      questionText: '为什么 MySQL 用 B+ 树？',
      resume: { title: '个人简历', content: '负责高并发订单库索引优化。' }
    })
    const sysWith = String(withResume[0].content)
    expect(sysWith).toContain('结合个人项目实践提示')
    expect(sysWith).toContain('切勿强行硬套')
    expect(sysWith).toContain('B+ 树的非叶子节点只存索引不存数据')
  })

  it('interrupts an in-flight streaming Q&A via askQuestion or quickAnswer without persisting partial answer', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const llmClient = new FakeLlmClient()
    const asrProvider = new FakeAsrProvider()
    const clock = new FakeClock('2026-12-07T08:00:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, llmClient, asrProvider, clock }
    })
    core.updateLlmConfig({
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-4o-mini',
      apiKey: 'sk-interrupt-test'
    })
    core.updateAsrConfig({
      provider: 'dashscope',
      dashscope: { model: 'paraformer-realtime-v2', apiKey: 'sk-dash-key' }
    })

    const session = core.createSession({ title: '可打断流式问答测试', captureMode: 'dual' })
    await core.startAudioCapture(session.id)

    const qaEvents: QaStreamEvent[] = []
    const unsubscribe = core.onQaStreamEvent((ev) => qaEvents.push(ev))

    // 1. Start first streaming Q&A and emit partial chunk
    const firstStreamReady = llmClient.enqueueControlledStream()
    const firstPromise = core
      .askQuestion({
        sessionId: session.id,
        questionText: '第一个被中断的问题'
      })
      .catch(() => null)

    const firstStream = await firstStreamReady
    firstStream.emitChunk('### 核心要点\n这是未完成的半截回答')
    expect(core.getActiveQaStream()?.questionText).toBe('第一个被中断的问题')

    // 2. Interrupt via askQuestion -> first stream aborts, late chunk ignored, second persists cleanly
    llmClient.nextChunks = ['### 核心要点\n完整的新回答。\n### 展开详述\n第二题正常落库。']
    const secondRecord = await core.askQuestion({
      sessionId: session.id,
      questionText: '第二个抢占的问题'
    })
    expect(firstStream.aborted).toBe(true)
    firstStream.emitChunk('迟到的脏数据')
    await firstPromise

    expect(secondRecord.sequenceNo).toBe(1)
    expect(secondRecord.questionText).toBe('第二个抢占的问题')
    expect(qaEvents.some((e) => e.type === 'aborted')).toBe(true)
    expect(qaEvents.some((e) => e.type === 'error')).toBe(false)
    expect(core.getSessionDetail(session.id)?.qaRecords).toHaveLength(1)
    expect(core.getSessionDetail(session.id)?.qaRecords[0].questionText).toBe('第二个抢占的问题')

    // 3. Interrupt an in-flight askQuestion via quickAnswer
    qaEvents.length = 0
    const thirdStreamReady = llmClient.enqueueControlledStream()
    const thirdPromise = core
      .askQuestion({
        sessionId: session.id,
        questionText: '第三个将被快答打断的问题'
      })
      .catch(() => null)

    const thirdStream = await thirdStreamReady
    thirdStream.emitChunk('半截内容')

    asrProvider.emitTranscript('system', {
      text: '请用一句话解释什么是缓存击穿？',
      startMs: 1000,
      endMs: 3000,
      isFinal: true
    })
    llmClient.nextChunks = ['### 核心要点\n热点 Key 过期瞬间大量请求打到数据库。']
    const quickRecord = await core.quickAnswer(session.id)
    await thirdPromise

    expect(thirdStream.aborted).toBe(true)
    expect(quickRecord).not.toBeNull()
    expect(quickRecord?.triggerType).toBe('manual')
    expect(quickRecord?.sequenceNo).toBe(2)
    expect(qaEvents.some((e) => e.type === 'aborted')).toBe(true)
    expect(qaEvents.some((e) => e.type === 'error')).toBe(false)
    expect(core.getSessionDetail(session.id)?.qaRecords).toHaveLength(2)

    unsubscribe()
    await core.stopAudioCapture()
    core.close()
  })

  it('parses zero-prefix-tax separator format and compacts older turns while keeping recent 2 turns full', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const llmClient = new FakeLlmClient()
    const clock = new FakeClock('2026-12-07T10:00:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, llmClient, clock }
    })
    core.updateLlmConfig({
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-4o-mini',
      apiKey: 'sk-zero-prefix-test'
    })

    const session = core.createSession({ title: '零前缀与历史分层测试' })
    const qaEvents: QaStreamEvent[] = []
    const unsubscribe = core.onQaStreamEvent((ev) => qaEvents.push(ev))

    llmClient.nextChunks = [
      'Hash 无范围查 → 红黑树太高 → B+ 树矮胖+链表',
      '\n---\n1. Hash 不支持范围查询。\n2. B+ 树 3-4 层 IO 少。'
    ]
    const first = await core.askQuestion({
      sessionId: session.id,
      questionText: '为什么 MySQL 索引不用 Hash 和红黑树？'
    })

    expect(first.briefAnswer).toBe('Hash 无范围查 → 红黑树太高 → B+ 树矮胖+链表')
    expect(first.detailedAnswer).toBe('1. Hash 不支持范围查询。\n2. B+ 树 3-4 层 IO 少。')
    const firstDelta = qaEvents.find((e) => e.type === 'delta')
    expect(firstDelta?.type === 'delta' && firstDelta.briefAnswer).toBe(
      'Hash 无范围查 → 红黑树太高 → B+ 树矮胖+链表'
    )

    // Add 3 more turns so turn 1 falls outside the recent-2 full window
    for (let i = 2; i <= 4; i += 1) {
      clock.advanceMs(5000)
      llmClient.nextChunks = [`要点${i}\n---\n详述正文第${i}轮唯一标记`]
      await core.askQuestion({ sessionId: session.id, questionText: `问题 ${i}` })
    }

    const fourthMessages = llmClient.streamRequests[3].messages
    const assistantHistory = fourthMessages
      .filter((m) => m.role === 'assistant')
      .map((m) => String(m.content))
    expect(assistantHistory).toHaveLength(3)
    // Turn 1 (older than recent 2) compacted to briefAnswer only
    expect(assistantHistory[0]).toBe('Hash 无范围查 → 红黑树太高 → B+ 树矮胖+链表')
    // Turn 2 and Turn 3 (recent 2) retain full rawAnswer
    expect(assistantHistory[1]).toContain('详述正文第2轮唯一标记')
    expect(assistantHistory[2]).toContain('详述正文第3轮唯一标记')

    unsubscribe()
    core.close()
  })

  it('adds explicit question boundary, anti-hallucination guard, tail format placement, screenshot override, and quote-safe post-process parsing', () => {
    const baseSession = {
      id: 's-prompt-audit',
      title: '提示词健壮性测试',
      position: '后端工程师',
      jd: '高并发交易系统',
      resumeId: null,
      mountedKbIds: [],
      hotwords: ['Redis'],
      status: 'active' as const,
      captureMode: 'dual' as const,
      qaCount: 0,
      createdAt: '2026-12-07T14:00:00.000Z',
      updatedAt: '2026-12-07T14:00:00.000Z'
    }

    const messages = buildQaMessages({
      session: baseSession,
      recentQaRecords: [],
      settings: { ...DEFAULT_APP_SETTINGS, answerMode: 'standard', answerStyle: 'default' },
      questionText: '说说你做的订单缓存方案',
      resume: { title: '简历', content: '负责订单服务研发。' },
      directKnowledgeBlocks: ['【知识库：架构 / 缓存】\n本地缓存 + Redis 二级缓存。']
    })
    const sys = String(messages[0].content)
    const user = String(messages[messages.length - 1].content)

    expect(sys).toContain('严禁编造')
    expect(sys.indexOf('【输出模式：标准')).toBeGreaterThan(sys.indexOf('【常驻知识库文档】'))
    expect(user).toContain(
      '【当前核心提问（请结合上方近期对话中的前序铺垫作答，勿重复回答已答过的历史旧题）】\n说说你做的订单缓存方案'
    )
    expect(user).toContain('【本轮格式】')

    const screenshotMessages = buildQaMessages({
      session: baseSession,
      recentQaRecords: [],
      settings: { ...DEFAULT_APP_SETTINGS, answerMode: 'standard', answerStyle: 'default' },
      questionText: '请结合截图内容解答这道面试题',
      imageDataUrl: 'data:image/png;base64,iVBORw0KGgo='
    })
    const screenshotUserParts = screenshotMessages[screenshotMessages.length - 1].content
    const screenshotText = Array.isArray(screenshotUserParts)
      ? screenshotUserParts.map((p) => (p.type === 'text' ? p.text : '')).join('\n')
      : String(screenshotUserParts)
    expect(screenshotText).toContain('【截屏/图片题专项指令】')
    expect(screenshotText).toContain('放开 150–220 字口语字数限制')

    // Quote-safe two-line combined post-process parsing
    const parsed = parseCombinedPostProcessResponse(
      'speaker: ME\ntext: 当时接口返回了 "undefined" 报错，我们排查后加上了空值兜底。'
    )
    expect(parsed).toEqual({
      speaker: 'me',
      text: '当时接口返回了 "undefined" 报错，我们排查后加上了空值兜底。'
    })
  })
})
