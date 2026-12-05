import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  computeQualityTierProbabilities,
  DEFAULT_APP_SETTINGS,
  sampleAnswerQualityTier,
  type QaStreamEvent
} from '@shared/domain'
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

    core.endSession(session.id)
    await expect(
      core.askQuestion({ sessionId: session.id, questionText: '复盘态下能否继续提问？' })
    ).rejects.toThrow(/复盘态/)

    core.close()
  })

  it('computes 7:3 quality tier probabilities and samples perfect/flawed/rough deterministically across perfectionRate bounds', () => {
    expect(computeQualityTierProbabilities(100)).toEqual({ perfect: 100, flawed: 0, rough: 0 })
    expect(computeQualityTierProbabilities(50)).toEqual({ perfect: 50, flawed: 35, rough: 15 })
    expect(computeQualityTierProbabilities(0)).toEqual({ perfect: 0, flawed: 70, rough: 30 })

    expect(sampleAnswerQualityTier(100, () => 0.99)).toBe('perfect')
    expect(sampleAnswerQualityTier(0, () => 0.0)).toBe('flawed')
    expect(sampleAnswerQualityTier(0, () => 0.69)).toBe('flawed')
    expect(sampleAnswerQualityTier(0, () => 0.71)).toBe('rough')
    expect(sampleAnswerQualityTier(50, () => 0.49)).toBe('perfect')
    expect(sampleAnswerQualityTier(50, () => 0.5)).toBe('flawed')
    expect(sampleAnswerQualityTier(50, () => 0.84)).toBe('flawed')
    expect(sampleAnswerQualityTier(50, () => 0.86)).toBe('rough')
  })

  it('builds orthogonal prompt blocks for answerMode × answerStyle × qualityTier without leaking unused custom prompt', () => {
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

    const colloquialFlawed = buildQaMessages({
      session: baseSession,
      recentQaRecords: [],
      settings: {
        ...DEFAULT_APP_SETTINGS,
        answerMode: 'standard',
        answerStyle: 'colloquial',
        customStylePrompt: '这段不应在口语化模式下注入'
      },
      questionText: '说说 Redis 持久化',
      qualityTier: 'flawed'
    })[0].content as string

    expect(colloquialFlawed).toContain('核心要点')
    expect(colloquialFlawed).toContain('口语化')
    expect(colloquialFlawed).toContain('瑕疵')
    expect(colloquialFlawed).not.toContain('这段不应在口语化模式下注入')

    const bulletRough = buildQaMessages({
      session: baseSession,
      recentQaRecords: [],
      settings: {
        ...DEFAULT_APP_SETTINGS,
        answerMode: 'fast',
        answerStyle: 'bullet'
      },
      questionText: '说说 Redis 持久化',
      qualityTier: 'rough'
    })[0].content as string

    expect(bulletRough).toContain('极快极简')
    expect(bulletRough).toContain('要点化')
    expect(bulletRough).toContain('粗略')
    expect(bulletRough).not.toContain('### 核心要点')
  })

  it('samples, broadcasts, and persists qualityTier and answerStyle settings across restarts', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const llmClient = new FakeLlmClient()
    const clock = new FakeClock('2026-12-05T14:00:00.000Z')
    const rolls = [0.2, 0.85, 0.99]
    let rollIdx = 0

    const core = createApplicationCore({
      dbPath,
      ports: {
        desktopHost,
        llmClient,
        clock,
        random: () => rolls[rollIdx++] ?? 0.5
      }
    })
    core.updateLlmConfig({
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-4o-mini',
      apiKey: 'sk-live-key-9999'
    })
    core.updateSettings({
      answerStyle: 'bullet',
      perfectionRate: 0
    })

    const session = core.createSession({ title: '真实感测试' })
    const events: QaStreamEvent[] = []
    core.onQaStreamEvent((e) => events.push(e))

    const flawedRecord = await core.askQuestion({
      sessionId: session.id,
      questionText: '第一题'
    })
    expect(flawedRecord.qualityTier).toBe('flawed')
    expect(events.find((e) => e.type === 'start')?.qualityTier).toBe('flawed')

    const roughRecord = await core.askQuestion({
      sessionId: session.id,
      questionText: '第二题'
    })
    expect(roughRecord.qualityTier).toBe('rough')

    core.updateSettings({ perfectionRate: 100 })
    const perfectRecord = await core.askQuestion({
      sessionId: session.id,
      questionText: '第三题'
    })
    expect(perfectRecord.qualityTier).toBe('perfect')

    core.close()

    const restarted = createApplicationCore({ dbPath, ports: { desktopHost, llmClient, clock } })
    expect(restarted.getSettings().answerStyle).toBe('bullet')
    expect(restarted.getSettings().perfectionRate).toBe(100)
    const detail = restarted.getSessionDetail(session.id)
    expect(detail?.qaRecords.map((r) => r.qualityTier)).toEqual(['flawed', 'rough', 'perfect'])
    restarted.close()
  })
})
