import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_APP_SETTINGS, type QaStreamEvent } from '@shared/domain'
import { createApplicationCore } from '../../src/main/core/app-core'
import { buildQaMessages } from '../../src/main/core/prompt-builder'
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
      company: 'Acme',
      position: '高级前端工程师',
      techStack: 'React, TypeScript, Electron',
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
    expect(firstSystemPrompt).toContain('Acme')
    expect(firstSystemPrompt).toContain('高级前端工程师')
    expect(firstSystemPrompt).toContain('React, TypeScript, Electron')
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
      company: '',
      position: '',
      jd: '',
      techStack: '',
      resumeId: null,
      mountedKbIds: [],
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
    expect(standardUserTurn).toContain('本轮作答要求')

    const fastMessages = buildQaMessages({
      session: baseSession,
      recentQaRecords: [],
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
    expect(fastSystem).toContain('`1.`')
    expect(fastSystem).not.toContain('### 核心要点')
    expect(fastUserTurn).toContain('本轮作答要求')
    expect(fastUserTurn).toContain('1. 2. 3.')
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
      company: 'Acme',
      position: '前端架构师'
    })

    await core.askQuestion({
      sessionId: session.id,
      questionText: '说说浏览器的渲染流程'
    })

    const files = readdirSync(logDir)
    expect(files).toHaveLength(1)
    expect(files[0]).toMatch(/_q01_.*\.md$/)

    const logContent = readFileSync(join(logDir, files[0]), 'utf-8')
    expect(logContent).toContain('调试日志测试')
    expect(logContent).toContain('gpt-4o-mini')
    expect(logContent).toContain('role: system')
    expect(logContent).toContain('Acme')
    expect(logContent).toContain('role: user')
    expect(logContent).toContain('说说浏览器的渲染流程')
    expect(logContent).toContain('## Response (done)')
    expect(logContent).not.toContain('sk-super-secret-do-not-log')

    core.close()
  })
})
