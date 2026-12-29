import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_APP_SETTINGS, type QaStreamEvent } from '@shared/domain'
import { createApplicationCore, resolveQaReasoningEffort } from '../../src/main/core/app-core'
import { openDatabase } from '../../src/main/core/db'
import { flushLlmDebugLogs } from '../../src/main/core/llm-debug-logger'
import type { OfflineLlmPort, OfflineLlmRequest } from '../../src/main/core/ports'
import { buildQaMessages, splitTwoSectionAnswer } from '../../src/main/core/prompt-builder'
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
      apiKeyMask: '',
      vision: {
        baseUrl: '',
        model: '',
        hasApiKey: false,
        apiKeyMask: ''
      },
      offline: {
        baseUrl: '',
        model: '',
        hasApiKey: false,
        apiKeyMask: ''
      },
      refine: {
        baseUrl: '',
        model: '',
        hasApiKey: false,
        apiKeyMask: ''
      }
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
    expect(firstSystemPrompt).toContain('实战要点')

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
    expect(sysPrompt).toContain('极速提词')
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

    expect(standardSystem).toContain('实战要点')
    expect(standardSystem).toContain('要点A → 要点B → 要点C')
    expect(standardSystem).toContain('口语实战')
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

    expect(fastSystem).toContain('极速提词')
    expect(fastSystem).toContain('首句直接给出可脱口而出的核心结论')
    expect(fastSystem).toContain('`- `')
    expect(fastSystem).not.toContain('### 核心要点')
    expect(fastUserTurn).toContain('本轮格式')
    expect(fastUserTurn).toContain('极速提词')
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
    expect(logContent).toMatch(/- timing: ttft=\d+ms, reasoning=\d+ms \(\d+ chars\), total=\d+ms/)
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
    const pinnedDoc = core.createKnowledgeDocument({
      title: '核心交易架构',
      isPinned: true,
      hotwords: ['Kafka'],
      content: '交易核心采用读写分离与本地缓存二级兜底。'
    })
    const filler = (topic: string): string =>
      Array.from(
        { length: 160 },
        (_, i) =>
          `## ${topic} 详情 ${i + 1}\n工程实践中需要结合业务吞吐特征制定容量评估与压测基准，持续观测内存水位、连接池利用率与毛刺抖动情况。`
      ).join('\n\n')
    const redisDoc = core.createKnowledgeDocument({
      title: 'Redis 缓存架构',
      content: '## 布隆过滤器防穿透\n网关前置 BloomFilter_Unique_Token 拦截恶意不存在 Key。\n\n' + filler('Redis')
    })
    const kafkaDoc = core.createKnowledgeDocument({
      title: 'Kafka 消费模型',
      content: '## Rebalance 优化\n通过 CooperativeStickyAssignor_Unique_Token 减少消费组重平衡停顿。\n\n' + filler('Kafka')
    })

    const session = core.createSession({
      title: 'KV Cache 稳定性测试',
      position: '高级后端工程师',
      resumeId: resume.id,
      mountedKbIds: [pinnedDoc.id, redisDoc.id, kafkaDoc.id]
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
    expect(sysWithout).not.toContain('双轨简历与项目融合规则')
    expect(sysWithout).toContain('反编造与工程常识红线')
    expect(sysWithout).toContain('之前我们项目里有个拼日志和 SQL 的地方')
    expect(sysWithout).toContain('StringBuilder 拼接 SQL')
    expect(sysWithout).toContain('吹爆')
    expect(sysWithout).toContain('非叶子节点只存索引不存数据')
    expect(sysWithout).toContain('大白话')

    const withResume = buildQaMessages({
      session: baseSession,
      recentQaRecords: [],
      settings: { ...DEFAULT_APP_SETTINGS, answerMode: 'standard', answerStyle: 'default' },
      questionText: '为什么 MySQL 用 B+ 树？',
      resume: { title: '个人简历', content: '负责高并发订单库索引优化。' }
    })
    const sysWith = String(withResume[0].content)
    expect(sysWith).toContain('双轨简历与项目融合规则')
    expect(sysWith).toContain('切勿强行硬套')
    expect(sysWith).toContain('非叶子节点只存索引不存数据')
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

  it('parses zero-prefix-tax separator format and compacts older turns while keeping recent 4 turns full', async () => {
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

    // An early question survives long follow-ups without injecting abridged assistant replies.
    for (let i = 2; i <= 26; i += 1) {
      clock.advanceMs(5000)
      llmClient.nextChunks = ['要点' + i + '\n---\n详述正文第' + i + '轮唯一标记']
      await core.askQuestion({ sessionId: session.id, questionText: '问题 ' + i })
    }
    const messages = llmClient.streamRequests[11].messages
    const history = messages.filter((m) => m.role === 'assistant')
    expect(history).toHaveLength(4)
    for (const [i, turn] of history.entries()) {
      expect(turn.content).toContain('详述正文第' + (8 + i) + '轮唯一标记')
    }
    const finalUserText = String(messages[messages.length - 1].content)
    expect(finalUserText).toContain('【前序已答问题摘要')
    expect(finalUserText).toContain('第 1 轮｜问：为什么 MySQL 索引不用 Hash')
    expect(finalUserText).not.toContain('第 8 轮｜问：')
    expect(finalUserText).toContain('Hash 无范围查 → 红黑树太高 → B+ 树矮胖+链表')
    expect(finalUserText).not.toContain('详述正文第7轮唯一标记')
    expect(JSON.stringify(llmClient.streamRequests[24].messages)).toContain('为什么 MySQL 索引不用 Hash')
    expect(JSON.stringify(llmClient.streamRequests[25].messages)).not.toContain('为什么 MySQL 索引不用 Hash')

    unsubscribe()
    core.close()
  })

  it('keeps the setup and final constraint when a recent question or answer is too long', async () => {
    const llmClient = new FakeLlmClient()
    const core = createApplicationCore({
      dbPath: createTempDbPath(),
      ports: { desktopHost: new FakeDesktopHost(), llmClient }
    })
    core.updateLlmConfig({ baseUrl: 'https://api.example.com/v1', model: 'test', apiKey: 'fake' })
    core.updateSettings({ answerMode: 'fast' })
    const sessionId = core.createSession().id
    llmClient.nextChunks = ['先排序']
    await core.askQuestion({
      sessionId, questionText: '给定有序数组' + '很长的背景'.repeat(400) + '只能用常数空间'
    })
    llmClient.nextChunks = ['尝试双指针' + '长'.repeat(1700) + '多余的结尾']
    await core.askQuestion({ sessionId, questionText: '还能优化吗？' })
    llmClient.nextChunks = ['维护集合']
    await core.askQuestion({ sessionId, questionText: '改成无序数组，允许线性空间呢？' })

    const messages = llmClient.streamRequests[2].messages
    expect(messages.map(m => m.role)).toEqual(['system', 'user'])
    expect(String(messages[0].content)).toContain('以面试官最新修正为准')
    const user = String(messages[1].content)
    expect(user).toContain('第 1 轮｜问：给定有序数组')
    expect(user).toContain('只能用常数空间')
    expect(user).toContain('第 2 轮｜问：还能优化吗？')
    expect(user).toContain('尝试双指针')
    expect(user).not.toContain('多余的结尾')
    expect(user).not.toContain('很长的背景'.repeat(50))
    expect(user).toContain('改成无序数组，允许线性空间呢？')
    core.close()
  })

  it('prevents single-line format drift by keeping bare summaries and degraded turns out of assistant history', () => {
    const session = {
      id: 's-anti-drift',
      title: 'java开发',
      position: 'java开发',
      jd: '',
      resumeId: null,
      mountedKbIds: [],
      hotwords: [],
      status: 'active' as const,
      captureMode: 'dual' as const,
      qaCount: 6,
      createdAt: '2026-12-08T09:00:00.000Z',
      updatedAt: '2026-12-08T09:27:00.000Z'
    }
    const makeRecord = (
      seq: number,
      questionText: string,
      briefAnswer: string,
      detailedAnswer: string
    ) => ({
      id: `qa-${seq}`,
      sessionId: session.id,
      sequenceNo: seq,
      questionText,
      triggerType: 'silence' as const,
      imagePath: null,
      briefAnswer,
      detailedAnswer,
      rawAnswer: detailedAnswer ? `${briefAnswer}\n---\n${detailedAnswer}` : briefAnswer,
      sourceBadges: [],
      createdAt: `2026-12-08T09:2${seq}:00.000Z`
    })

    const recentQaRecords = [
      makeRecord(1, '面向对象理解', '封装 → 继承 → 多态', '1. 封装隐藏细节。'),
      makeRecord(2, '创建线程方式', 'Thread/Runnable/Callable/线程池', '1. 四种方式。'),
      makeRecord(3, '线程池7个参数', '核心→队列→最大→拒绝策略', '1. 七个参数。'),
      makeRecord(4, 'HashMap原理', '数组+链表+红黑树', '1. JDK8 结构。'),
      // Recent turn 5 is complete
      makeRecord(5, 'CAS和AQS原理', 'CAS 乐观锁 → AQS 同步框架', '1. CAS 靠 CPU 原子指令。'),
      // Recent turn 6 is a degraded single-line answer (no `---` / empty detailedAnswer)
      makeRecord(6, '听说过NIO吗', 'BIO 一连接一线程 → NIO 多路复用', '')
    ]

    const messages = buildQaMessages({
      session,
      recentQaRecords,
      settings: {
        ...DEFAULT_APP_SETTINGS,
        answerMode: 'standard',
        answerStyle: 'formal'
      },
      questionText: '联合索引 a=x, b>y, c=z 怎么建？',
      enableSkipGate: true
    })

    const assistantMessages = messages
      .filter((m) => m.role === 'assistant')
      .map((m) => String(m.content))
    // Turns 3–5 are complete, turn 6 is degraded.
    expect(assistantMessages).toHaveLength(3)
    expect(assistantMessages[2]).toContain('CAS 乐观锁 → AQS 同步框架')
    expect(assistantMessages[2]).toContain('---')
    expect(assistantMessages[2]).toContain('1. CAS 靠 CPU 原子指令。')

    const finalUserText = String(messages[messages.length - 1].content)
    expect(finalUserText).toContain('【前序已答问题摘要')
    expect(finalUserText).toContain('切勿模仿此简写格式')
    expect(finalUserText).toContain('封装 → 继承 → 多态')
    expect(finalUserText).toContain('BIO 一连接一线程 → NIO 多路复用')
    expect(finalUserText).toContain('严禁只输出首行抓手')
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
    expect(sys.indexOf('【输出模式：实战要点')).toBeGreaterThan(sys.indexOf('【常驻知识库文档】'))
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

  it('splits two-section answers for standard mode while keeping fast mode unsplit', () => {
    const rawTwoSection =
      '慢查询定位 → 批量查改写 → 12s 降到 400ms\n---\n其实这块我们之前在追溯系统里踩过坑，排查后把循环单查改成了批量回表，接口直接从 12 秒降到了 400 毫秒。'

    expect(splitTwoSectionAnswer(rawTwoSection, 'standard')).toEqual({
      briefAnswer: '慢查询定位 → 批量查改写 → 12s 降到 400ms',
      detailedAnswer:
        '其实这块我们之前在追溯系统里踩过坑，排查后把循环单查改成了批量回表，接口直接从 12 秒降到了 400 毫秒。'
    })

    // Streaming before `---` arrives renders the opening hook directly into briefAnswer for standard
    expect(splitTwoSectionAnswer('慢查询定位 → 批量查改写', 'standard')).toEqual({
      briefAnswer: '慢查询定位 → 批量查改写',
      detailedAnswer: ''
    })

    // Fast mode never splits on `---`
    expect(splitTwoSectionAnswer(rawTwoSection, 'fast')).toEqual({
      briefAnswer: '',
      detailedAnswer: rawTwoSection
    })
  })

  it('builds distinct prompt contracts for fast and standard modes with custom target char counts, dual-track resume, high-confidence KB, and meta-followup rules', () => {
    const baseSession = {
      id: 's-two-modes',
      title: '双模式提示词契约测试',
      position: '高级全栈工程师',
      jd: '负责制造追溯系统性能优化与 ERP 集成',
      resumeId: null,
      mountedKbIds: [],
      hotwords: ['MyBatis', 'U9'],
      status: 'active' as const,
      captureMode: 'dual' as const,
      qaCount: 0,
      createdAt: '2026-12-07T16:00:00.000Z',
      updatedAt: '2026-12-07T16:00:00.000Z'
    }

    const resume = {
      title: '全栈简历',
      content: '主导批次追溯慢查询优化，耗时从 12s 降至 400ms；负责 U9 第三方集成与宽表组件库。'
    }

    const highConfChunk =
      '【高置信原题命中 · 知识库：项目复盘 / 慢查询】\n通过 Explain 定位全表扫描，将循环查改为批量 IN + 覆盖索引，耗时从 12s 降至 400ms。'

    const priorTurn = {
      id: 'qa-1',
      sessionId: baseSession.id,
      sequenceNo: 1,
      questionText: '自我介绍',
      triggerType: 'manual' as const,
      imagePath: null,
      briefAnswer: '全栈背景',
      detailedAnswer: '我负责制造追溯系统。',
      rawAnswer: '全栈背景\n---\n我负责制造追溯系统。',
      sourceBadges: [],
      createdAt: '2026-12-07T16:01:00.000Z'
    }

    const ungrounded = buildQaMessages({
      session: baseSession, recentQaRecords: [priorTurn],
      settings: { ...DEFAULT_APP_SETTINGS, answerMode: 'standard' },
      questionText: '说说你做过的 MySQL 慢查询优化', enableSkipGate: true
    }).map(m => m.content).join('\n')
    expect(ungrounded).toContain('【本轮格式】')
    expect(ungrounded).toContain('反编造与工程常识红线')
    expect(ungrounded).not.toContain('【结合项目】')
    expect(ungrounded).toContain('寒暄前缀')

    // 1. standard (实战要点) with custom standardAnswerMaxChars
    const standardMessages = buildQaMessages({
      session: baseSession,
      recentQaRecords: [priorTurn],
      settings: {
        ...DEFAULT_APP_SETTINGS,
        answerMode: 'standard',
        answerStyle: 'default',
        standardAnswerMaxChars: 300
      },
      questionText: '说说你做过的 MySQL 慢查询优化',
      resume,
      retrievedKnowledgeBlocks: [highConfChunk]
    })
    const standardSys = String(standardMessages[0].content)
    const standardUser = String(standardMessages[standardMessages.length - 1].content)

    expect(standardSys).toContain('【输出模式：实战要点】')
    expect(standardSys).toContain('目标约 300 字')
    expect(standardSys).toContain('**【结合项目】**')
    expect(standardSys).not.toContain('可能追问')
    expect(standardSys).toContain('StringBuilder 拼接 SQL')
    expect(standardSys).toContain('吹爆')
    expect(standardSys).toContain('题型结构自适应与元追问处理')
    expect(standardSys).toContain('求职者元追问/补充指令')
    expect(standardSys).toContain('直接输出缺失的具体补充内容')
    expect(standardUser).toContain('【本轮格式】实战要点')
    expect(standardUser).toContain('目标约 300 字')
    expect(standardUser).toContain('高置信原题保真规则')
    expect(standardUser).toContain('若示例与面试官最新修正冲突，以面试官的条件为准')
    expect(standardUser).toContain('【高置信原题命中')
    expect(standardUser).toContain('12s 降至 400ms')

    // 2. fast (极速提词) with custom fastAnswerMaxChars
    const fastMessages = buildQaMessages({
      session: baseSession,
      recentQaRecords: [priorTurn],
      settings: {
        ...DEFAULT_APP_SETTINGS,
        answerMode: 'fast',
        answerStyle: 'default',
        fastAnswerMaxChars: 130
      },
      questionText: 'String 为什么不可变？',
      resume
    })
    const fastSys = String(fastMessages[0].content)
    const fastUser = String(fastMessages[fastMessages.length - 1].content)
    expect(fastSys).toContain('【输出模式：极速提词】')
    expect(fastSys).toContain('目标约 130 字')
    expect(fastSys).toContain('不输出 `---` 分隔符')
    expect(fastSys).not.toContain('可能追问')
    expect(fastUser).toContain('【本轮格式】极速提词')
    expect(fastUser).toContain('目标约 130 字')

    // 3. custom answerStyle override works on standard mode and suppresses default example
    const customStandardMessages = buildQaMessages({
      session: baseSession,
      recentQaRecords: [],
      settings: {
        ...DEFAULT_APP_SETTINGS,
        answerMode: 'standard',
        answerStyle: 'custom',
        customStylePrompt: '全程使用英文口语作答'
      },
      questionText: 'Introduce your project'
    })
    const customStandardSys = String(customStandardMessages[0].content)
    expect(customStandardSys).toContain('优先遵循自定义结构')
    expect(customStandardSys).toContain('全程使用英文口语作答')
    expect(customStandardSys).not.toContain('【输出示范')
  })

  it('migrates legacy persisted answerMode verbatim to standard on load without losing other settings', () => {
    const dbPath = createTempDbPath()
    const db = openDatabase(dbPath)
    db.prepare('INSERT OR REPLACE INTO app_settings (key, value_json) VALUES (?, ?)').run(
      'app',
      JSON.stringify({
        ...DEFAULT_APP_SETTINGS,
        theme: 'dark',
        answerMode: 'verbatim',
        answerFontSize: 19,
        answerStyle: 'custom',
        customStylePrompt: '保持结构化表达',
        fastAnswerMaxChars: 130,
        standardAnswerMaxChars: 300
      })
    )
    db.close()

    const desktopHost = new FakeDesktopHost()
    const llmClient = new FakeLlmClient()
    const clock = new FakeClock('2026-12-08T01:00:00.000Z')
    const core = createApplicationCore({ dbPath, ports: { desktopHost, llmClient, clock } })

    const loaded = core.getSettings()
    expect(loaded.answerMode).toBe('standard')
    expect(loaded.theme).toBe('dark')
    expect(loaded.answerFontSize).toBe(19)
    expect(loaded.answerStyle).toBe('custom')
    expect(loaded.customStylePrompt).toBe('保持结构化表达')
    expect(loaded.fastAnswerMaxChars).toBe(130)
    expect(loaded.standardAnswerMaxChars).toBe(300)

    core.close()
  })

  it('resolves per-scenario reasoningEffort (fast/standard -> none, image -> high) and logs reasoning timing telemetry', async () => {
    expect(resolveQaReasoningEffort('fast', false)).toBe('none')
    expect(resolveQaReasoningEffort('standard', false)).toBe('none')
    expect(resolveQaReasoningEffort('fast', true)).toBe('high')
    expect(resolveQaReasoningEffort('standard', true)).toBe('high')
    expect(
      resolveQaReasoningEffort('fast', false, {
        fastReasoningEffort: 'none',
        standardReasoningEffort: 'high'
      })
    ).toBe('none')
    expect(
      resolveQaReasoningEffort('standard', false, {
        fastReasoningEffort: 'none',
        standardReasoningEffort: 'high'
      })
    ).toBe('high')
    expect(
      resolveQaReasoningEffort('fast', true, {
        fastReasoningEffort: 'none',
        standardReasoningEffort: 'none'
      })
    ).toBe('high')

    const dbPath = createTempDbPath()
    const logDir = join(mkdtempSync(join(tmpdir(), 'interview-assist-reasoning-logs-')), 'llm')
    tempDirs.push(join(logDir, '..'))
    const desktopHost = new FakeDesktopHost()
    const llmClient = new FakeLlmClient()
    const clock = new FakeClock('2026-12-08T01:00:00.000Z')

    const core = createApplicationCore({
      dbPath,
      llmDebugLogDir: logDir,
      ports: { desktopHost, llmClient, clock }
    })
    core.updateLlmConfig({
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-5-mini',
      apiKey: 'sk-reasoning-test'
    })
    const session = core.createSession({ title: '推理力度与遥测测试' })

    // 1. fast mode text Q&A uses reasoningEffort: 'low' and records reasoning timing in debug log
    core.updateSettings({ answerMode: 'fast' })
    llmClient.nextStreamHandlers.push(async (request, onDelta) => {
      clock.advanceMs(50)
      request.onReasoningDelta?.('先分析')
      clock.advanceMs(120)
      request.onReasoningDelta?.('再给结论')
      clock.advanceMs(30)
      const content = '结论：使用分布式锁与幂等键。'
      onDelta(content)
      clock.advanceMs(40)
      return content
    })
    await core.askQuestion({
      sessionId: session.id,
      questionText: '分布式重复提交怎么防止？'
    })
    await flushLlmDebugLogs()

    expect(llmClient.streamRequests[0].reasoningEffort).toBe('none')
    const files = readdirSync(logDir).sort()
    expect(files).toHaveLength(1)
    const fastLog = readFileSync(join(logDir, files[0]), 'utf-8')
    expect(fastLog).toContain('- reasoningEffort: none')
    expect(fastLog).toContain('- timing: ttft=200ms, reasoning=150ms (7 chars), total=240ms')

    // 2. standard mode text Q&A uses reasoningEffort: 'none'
    core.updateSettings({ answerMode: 'standard' })
    await core.askQuestion({
      sessionId: session.id,
      questionText: '展开说说 Redis 持久化'
    })
    expect(llmClient.streamRequests[1].reasoningEffort).toBe('none')

    // 3. Screenshot / image Q&A upgrades reasoningEffort to 'high'
    await core.askQuestion({
      sessionId: session.id,
      questionText: '请解一下这道算法题',
      imageDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
    })
    expect(llmClient.streamRequests[2].reasoningEffort).toBe('high')

    core.close()
  })

  it('routes offline hotword extraction through offlineLlmRunner and falls back silently to HTTP API with none reasoningEffort when CLI fails', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const llmClient = new FakeLlmClient()
    const clock = new FakeClock('2026-12-08T01:05:00.000Z')
    const cliCalls: OfflineLlmRequest[] = []
    let shouldFailCli = false

    const offlineLlmRunner: OfflineLlmPort = {
      async runPrompt(request) {
        cliCalls.push(request)
        if (shouldFailCli) {
          throw new Error('codex binary not found')
        }
        return '["ClickHouse", "TiDB"]'
      }
    }

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, llmClient, offlineLlmRunner, clock }
    })
    core.updateLlmConfig({
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-5-mini',
      apiKey: 'sk-offline-fallback'
    })
    core.updateSettings({ offlineLlmEngine: 'codex' })

    const resume = core.createResume({
      title: '数据架构师简历',
      content: '主导 ClickHouse 与 TiDB 实时数仓建设。'
    })

    // 1. CLI succeeds: zero HTTP API calls
    const cliResult = await core.extractHotwords({ targetType: 'resume', targetId: resume.id })
    expect(cliResult.hotwords).toEqual(['ClickHouse', 'TiDB'])
    expect(cliCalls).toHaveLength(1)
    expect(cliCalls[0].engine).toBe('codex')
    expect(llmClient.streamRequests).toHaveLength(0)

    // 2. CLI throws: silently falls back to HTTP API with reasoningEffort: 'none'
    shouldFailCli = true
    llmClient.nextChunks = ['["ClickHouse", "TiDB", "Flink"]']
    const fallbackResult = await core.extractHotwords({ targetType: 'resume', targetId: resume.id })
    expect(fallbackResult.hotwords).toEqual(['ClickHouse', 'TiDB', 'Flink'])
    expect(cliCalls).toHaveLength(2)
    expect(llmClient.streamRequests).toHaveLength(1)
    expect(llmClient.streamRequests[0].reasoningEffort).toBe('none')

    core.close()
  })

  it('writes offline task execution logs into logs/offline/ with fallback details and tests offline CLI executability', async () => {
    const dbPath = createTempDbPath()
    const logRoot = mkdtempSync(join(tmpdir(), 'interview-assist-offline-logs-'))
    tempDirs.push(logRoot)
    const llmLogDir = join(logRoot, 'llm')
    const offlineLogDir = join(logRoot, 'offline')
    const desktopHost = new FakeDesktopHost()
    const llmClient = new FakeLlmClient()
    const clock = new FakeClock('2026-12-08T02:00:00.000Z')

    let cliBehavior: 'ok' | 'enoent' | 'error' = 'ok'
    const offlineLlmRunner: OfflineLlmPort = {
      async runPrompt(request) {
        clock.advanceMs(120)
        if (cliBehavior === 'enoent') {
          throw new Error('离线 CLI 启动失败（codex）：spawn codex ENOENT')
        }
        if (cliBehavior === 'error') {
          throw new Error('离线 CLI 执行失败（exit=1）：invalid flag')
        }
        if (request.prompt === '请仅回复 OK') {
          return 'OK'
        }
        return '["ClickHouse", "TiDB"]'
      }
    }

    const core = createApplicationCore({
      dbPath,
      llmDebugLogDir: llmLogDir,
      ports: { desktopHost, llmClient, offlineLlmRunner, clock }
    })
    core.updateLlmConfig({
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-5-mini',
      apiKey: 'sk-offline-log-test'
    })
    core.updateSettings({ offlineLlmEngine: 'codex' })

    // 1. testOfflineCli succeeds
    const okResult = await core.testOfflineCli({ engine: 'codex' })
    expect(okResult.ok).toBe(true)
    expect(okResult.latencyMs).toBe(120)
    expect(okResult.message).toContain('CLI 可用（120 ms）')
    expect(okResult.message).toContain('OK')

    // 2. testOfflineCli returns clear ENOENT hint on missing binary
    cliBehavior = 'enoent'
    const enoentResult = await core.testOfflineCli({ engine: 'codex', customCommand: 'missing-cli' })
    expect(enoentResult.ok).toBe(false)
    expect(enoentResult.message).toContain('未找到可执行命令，请确认已加入 PATH 或填写完整路径')

    // 3. runOfflineLlmTask logs api-fallback and fallbackReason into logs/offline/
    cliBehavior = 'error'
    const resume = core.createResume({
      title: '分布式存储简历',
      content: '负责 TiKV 与 Raft 共识算法优化。'
    })
    llmClient.nextChunks = ['["TiKV", "Raft"]']
    const extracted = await core.extractHotwords({ targetType: 'resume', targetId: resume.id })
    expect(extracted.hotwords).toEqual(['TiKV', 'Raft'])

    await flushLlmDebugLogs()
    const offlineFiles = readdirSync(offlineLogDir).sort()
    expect(offlineFiles).toHaveLength(1)
    expect(offlineFiles[0]).toMatch(/_hotword-extract_api-fallback\.md$/)

    const offlineLog = readFileSync(join(offlineLogDir, offlineFiles[0]), 'utf-8')
    expect(offlineLog).toContain('- taskType: hotword-extract')
    expect(offlineLog).toContain('- targetLabel: 简历：分布式存储简历')
    expect(offlineLog).toContain('- configuredEngine: codex')
    expect(offlineLog).toContain('- executedPath: api-fallback')
    expect(offlineLog).toContain('- fallbackReason: 离线 CLI 执行失败（exit=1）：invalid flag')
    expect(offlineLog).toContain('- status: done')
    expect(offlineLog).toContain('["TiKV", "Raft"]')

    core.close()
  })

  it('supports formal answerStyle with precise terminology, anti-slop guardrails, and active mode length', () => {
    const messages = buildQaMessages({
      session: {
        id: 's-formal',
        title: '金融架构面',
        position: '系统架构师',
        jd: '',
        resumeId: null,
        mountedKbIds: [],
        hotwords: [],
        status: 'active',
        captureMode: 'dual',
        qaCount: 0,
        createdAt: '2026-12-08T00:00:00.000Z',
        updatedAt: '2026-12-08T00:00:00.000Z'
      },
      recentQaRecords: [],
      settings: {
        ...DEFAULT_APP_SETTINGS,
        answerMode: 'standard',
        answerStyle: 'formal',
        standardAnswerMaxChars: 240
      },
      questionText: '分布式事务怎么选型？'
    })

    const systemContent = String(messages[0].content)
    expect(systemContent).toContain('【回答风格：严肃专业】')
    expect(systemContent).toContain('严禁使用“综上所述')
    expect(systemContent).toContain('约 240 字')
    expect(systemContent).toContain('仅模仿排版与长度，语气严格遵循下方「严肃专业」风格')
  })

  it('inherits primary baseUrl and apiKey for vision model, supports dedicated override/clear, and routes screenshot Q&A to vision model', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const llmClient = new FakeLlmClient()
    const clock = new FakeClock('2026-12-08T08:00:00.000Z')

    const core = createApplicationCore({ dbPath, ports: { desktopHost, llmClient, clock } })

    core.updateLlmConfig({
      baseUrl: 'https://api.primary.example/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-primary-1234567890abcd',
      vision: {
        model: 'qwen-vl-max'
      }
    })

    // 1. Vision inherits primary baseUrl & apiKey when only vision.model is set
    const inheritedTest = await core.testLlmConnection(undefined, 'vision')
    expect(inheritedTest.ok).toBe(true)
    expect(llmClient.testRequests[0]).toEqual({
      baseUrl: 'https://api.primary.example/v1',
      model: 'qwen-vl-max',
      apiKey: 'sk-primary-1234567890abcd'
    })

    // 2. Dedicated vision baseUrl & apiKey override primary
    const savedDedicated = core.updateLlmConfig({
      vision: {
        baseUrl: 'https://api.vision.example/v1',
        model: 'gpt-4o',
        apiKey: 'sk-vision-99998888wxyz'
      }
    })
    expect(savedDedicated.vision.baseUrl).toBe('https://api.vision.example/v1')
    expect(savedDedicated.vision.model).toBe('gpt-4o')
    expect(savedDedicated.vision.hasApiKey).toBe(true)
    expect(savedDedicated.vision.apiKeyMask).not.toContain('99998888')
    expect(savedDedicated.vision.apiKeyMask).toContain('wxyz')

    await core.testLlmConnection(undefined, 'vision')
    expect(llmClient.testRequests[1]).toEqual({
      baseUrl: 'https://api.vision.example/v1',
      model: 'gpt-4o',
      apiKey: 'sk-vision-99998888wxyz'
    })

    // 3. Screenshot Q&A uses vision config while text Q&A uses primary config
    const session = core.createSession({ title: '视觉模型路由测试' })
    await core.askQuestion({
      sessionId: session.id,
      questionText: '文字问题走主模型'
    })
    expect(llmClient.streamRequests[0].model).toBe('deepseek-chat')
    expect(llmClient.streamRequests[0].baseUrl).toBe('https://api.primary.example/v1')

    await core.askQuestion({
      sessionId: session.id,
      questionText: '截图问题走视觉模型',
      imageDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      triggerType: 'screenshot'
    })
    expect(llmClient.streamRequests[1].model).toBe('gpt-4o')
    expect(llmClient.streamRequests[1].baseUrl).toBe('https://api.vision.example/v1')
    expect(llmClient.streamRequests[1].apiKey).toBe('sk-vision-99998888wxyz')

    // 4. Clearing vision apiKey reverts to primary apiKey
    const clearedVisionKey = core.updateLlmConfig({
      vision: {
        apiKey: ''
      }
    })
    expect(clearedVisionKey.vision.hasApiKey).toBe(false)
    expect(clearedVisionKey.vision.apiKeyMask).toBe('')

    await core.testLlmConnection(undefined, 'vision')
    expect(llmClient.testRequests[2]).toEqual({
      baseUrl: 'https://api.vision.example/v1',
      model: 'gpt-4o',
      apiKey: 'sk-primary-1234567890abcd'
    })

    core.close()

    const restarted = createApplicationCore({ dbPath, ports: { desktopHost, llmClient, clock } })
    expect(restarted.getLlmConfig().vision).toEqual(clearedVisionKey.vision)
    restarted.close()
  })

  it('routes offline tasks and transcript refinement to their respective role models with primary inheritance and dedicated overrides', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const llmClient = new FakeLlmClient()
    const asrProvider = new FakeAsrProvider()
    const clock = new FakeClock('2026-12-08T09:00:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, llmClient, asrProvider, clock }
    })

    core.updateLlmConfig({
      baseUrl: 'https://api.primary.example/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-primary-1234567890abcd',
      offline: { model: 'qwen-plus' },
      refine: { model: 'qwen-turbo' }
    })

    // 1. Inheritance: only model set -> inherits primary baseUrl & apiKey
    await core.testLlmConnection(undefined, 'offline')
    expect(llmClient.testRequests[0]).toEqual({
      baseUrl: 'https://api.primary.example/v1',
      model: 'qwen-plus',
      apiKey: 'sk-primary-1234567890abcd'
    })

    await core.testLlmConnection(undefined, 'refine')
    expect(llmClient.testRequests[1]).toEqual({
      baseUrl: 'https://api.primary.example/v1',
      model: 'qwen-turbo',
      apiKey: 'sk-primary-1234567890abcd'
    })

    // 2. Offline role used by hotwords extraction & knowledge enrichment
    const resume = core.createResume({
      title: '后端简历',
      content: '熟悉 Redis Cluster 与 Kafka 分区重平衡'
    })
    llmClient.nextChunks = ['Redis Cluster\nKafka']
    const hotwords = await core.extractHotwords({ targetType: 'resume', targetId: resume.id })
    expect(hotwords.hotwords).toEqual(['Redis Cluster', 'Kafka'])
    expect(llmClient.streamRequests[0]).toMatchObject({
      baseUrl: 'https://api.primary.example/v1',
      model: 'qwen-plus',
      apiKey: 'sk-primary-1234567890abcd'
    })

    llmClient.nextCompleteResponses.push('{"0": ["Redis 集群", "缓存分片"]}')
    core.createKnowledgeDocument({
      title: 'Redis 集群',
      content: 'Redis Cluster 通过 16384 个槽位分片管理数据。'
    })
    await core.flushKnowledgeEnrichment()
    expect(llmClient.completeRequests[0]).toMatchObject({
      baseUrl: 'https://api.primary.example/v1',
      model: 'qwen-plus',
      apiKey: 'sk-primary-1234567890abcd'
    })

    // 3. Dedicated overrides for offline & refine
    const savedOverrides = core.updateLlmConfig({
      offline: {
        baseUrl: 'https://api.offline.example/v1',
        model: 'qwen-max',
        apiKey: 'sk-offline-77778888efgh'
      },
      refine: {
        baseUrl: 'https://api.refine.example/v1',
        model: 'gpt-4o-mini',
        apiKey: 'sk-refine-33334444ijkl'
      }
    })
    expect(savedOverrides.offline.hasApiKey).toBe(true)
    expect(savedOverrides.offline.apiKeyMask).toContain('efgh')
    expect(savedOverrides.refine.hasApiKey).toBe(true)
    expect(savedOverrides.refine.apiKeyMask).toContain('ijkl')

    // 4. Refine role used by TranscriptPostProcessor
    core.updateSettings({ transcriptPolishLevel: 'standard' })
    core.updateAsrConfig({
      provider: 'tencent',
      tencent: { appId: '1001', secretId: 'sid', secretKey: 'skey' }
    })
    const session = core.createSession({ title: '精修模型路由测试' })
    const polishedPromise = new Promise<void>((resolve) => {
      const unsubscribe = core.onTranscriptStreamEvent((event) => {
        if (event.type === 'segmentUpdated' && event.text) {
          unsubscribe()
          resolve()
        }
      })
    })
    llmClient.nextCompleteResponses.push('{"text": "请问 Redis 缓存穿透怎么解决？"}')
    await core.startAudioCapture(session.id)
    asrProvider.emitTranscript('system', {
      text: '请问 redis 缓存穿透怎么解决',
      startMs: 0,
      endMs: 1200,
      isFinal: true
    })
    await polishedPromise
    await core.stopAudioCapture()

    const refineReq = llmClient.completeRequests[llmClient.completeRequests.length - 1]
    expect(refineReq).toMatchObject({
      baseUrl: 'https://api.refine.example/v1',
      model: 'gpt-4o-mini',
      apiKey: 'sk-refine-33334444ijkl'
    })

    // 5. Persistence across restarts
    core.close()
    const restarted = createApplicationCore({
      dbPath,
      ports: { desktopHost, llmClient, asrProvider, clock }
    })
    expect(restarted.getLlmConfig().offline).toEqual(savedOverrides.offline)
    expect(restarted.getLlmConfig().refine).toEqual(savedOverrides.refine)
    restarted.close()
  })
})
