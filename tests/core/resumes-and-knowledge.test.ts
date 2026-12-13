import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  KNOWLEDGE_DIRECT_INJECTION_CHAR_LIMIT,
  type DesktopEvent
} from '../../src/shared/domain'
import { LocalDocumentParser } from '../../src/main/adapters/local-document-parser'
import { createApplicationCore } from '../../src/main/core/app-core'
import { openDatabase } from '../../src/main/core/db'
import {
  buildChunkEnrichmentPrompt,
  parseChunkEnrichmentResponse,
  replaceDocumentChunks,
  retrieveKnowledgeContext,
  splitDocumentIntoChunks,
  updateKnowledgeChunksSearchTags
} from '../../src/main/core/knowledge-retrieval'
import type { OfflineLlmPort, OfflineLlmRequest } from '../../src/main/core/ports'
import { FakeClock, FakeDesktopHost } from '../fakes/fake-desktop-host'
import { FakeLlmClient } from '../fakes/fake-llm-client'

const tempDirs: string[] = []

function createTempDir(prefix = 'interview-assist-kb-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

/**
 * Generates a minimal valid single-page PDF 1.4 binary containing the given ASCII text lines.
 * Used to exercise the real `pdf-parse` parser without binary fixture bloat.
 */
function buildMinimalPdfBuffer(lines: string[]): Buffer {
  const escapePdfText = (s: string): string =>
    s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')

  const textOps = lines
    .map((line, index) => {
      const y = 740 - index * 20
      return `BT /F1 12 Tf 50 ${y} Td (${escapePdfText(line)}) Tj ET`
    })
    .join('\n')

  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(textOps, 'utf-8')} >>\nstream\n${textOps}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n'
  ]

  let pdf = '%PDF-1.4\n'
  const offsets: number[] = [0]
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf-8'))
    pdf += obj
  }

  const xrefOffset = Buffer.byteLength(pdf, 'utf-8')
  pdf += `xref\n0 ${objects.length + 1}\n`
  pdf += '0000000000 65535 f \n'
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  return Buffer.from(pdf, 'utf-8')
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('ApplicationCore — Resumes, Knowledge Bases & Local BM25 Retrieval', () => {
  it('imports real PDF and Markdown resumes, rejects DOCX, supports manual create/edit/delete and persists', async () => {
    const dir = createTempDir()
    const dbPath = join(dir, 'interview-assist.db')
    const pdfPath = join(dir, 'backend-resume.pdf')
    const mdPath = join(dir, 'frontend-resume.md')
    const docxPath = join(dir, 'unsupported.docx')

    writeFileSync(
      pdfPath,
      buildMinimalPdfBuffer([
        'Alice Zhang - Senior Backend Engineer',
        'Experience: Distributed Cache and Kubernetes Platform'
      ])
    )
    writeFileSync(
      mdPath,
      '# 个人简历\n\n## 项目经历\n主导 Electron 桌面端性能优化与 TypeScript 架构升级。',
      'utf-8'
    )
    writeFileSync(docxPath, 'fake-docx-binary', 'utf-8')

    const desktopHost = new FakeDesktopHost()
    const documentParser = new LocalDocumentParser()
    const clock = new FakeClock('2026-12-05T15:00:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, documentParser, clock }
    })

    const pdfResume = await core.importResumeFile(pdfPath)
    expect(pdfResume.title).toBe('backend-resume')
    expect(pdfResume.sourceType).toBe('pdf')
    expect(pdfResume.content).toContain('Alice Zhang')
    expect(pdfResume.content).toContain('Kubernetes Platform')

    clock.advanceMs(1000)
    const mdResume = await core.importResumeFile(mdPath)
    expect(mdResume.title).toBe('frontend-resume')
    expect(mdResume.sourceType).toBe('markdown')
    expect(mdResume.content).toContain('Electron 桌面端性能优化')

    await expect(core.importResumeFile(docxPath)).rejects.toThrow(/仅支持导入 PDF.*Markdown/)

    clock.advanceMs(1000)
    const manualResume = core.createResume({
      title: '全栈简历',
      content: '5 年全栈开发经验，擅长 Node.js 与 React。'
    })
    expect(manualResume.sourceType).toBe('manual')

    clock.advanceMs(1000)
    const edited = core.updateResume(mdResume.id, {
      title: '前端架构师简历',
      content: '专注 React 19、TypeScript 与 Electron 桌面客户端。'
    })
    expect(edited.title).toBe('前端架构师简历')
    expect(edited.content).toContain('React 19')

    core.deleteResume(manualResume.id)
    expect(core.listResumes().map((r) => r.id)).toEqual([mdResume.id, pdfResume.id])

    core.close()

    const restarted = createApplicationCore({
      dbPath,
      ports: { desktopHost, documentParser, clock }
    })
    expect(restarted.listResumes()).toHaveLength(2)
    expect(restarted.listResumes()[0].title).toBe('前端架构师简历')
    restarted.close()
  })

  it('injects full resume and retrieves non-pinned mounted knowledge bases via BM25 even when small', async () => {
    const dir = createTempDir()
    const dbPath = join(dir, 'interview-assist.db')
    const desktopHost = new FakeDesktopHost()
    const llmClient = new FakeLlmClient()
    const documentParser = new LocalDocumentParser()
    const clock = new FakeClock('2026-12-05T15:00:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, llmClient, documentParser, clock }
    })
    core.updateLlmConfig({
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-4o-mini',
      apiKey: 'sk-test-key-0001'
    })

    const resume = core.createResume({
      title: '后端简历-2026',
      content: '负责订单核心链路高并发改造，将 P99 延迟从 320ms 降至 45ms。'
    })

    const kb = core.createKnowledgeBase({
      name: '高并发项目深挖',
      description: '订单系统压测与限流复盘'
    })
    core.createKnowledgeDocument({
      kbId: kb.id,
      title: '熔断与降级方案',
      content: '使用令牌桶限流与自适应熔断保护下游库存服务，异常比例超 15% 自动降级。'
    })

    const session = core.createSession({
      title: '资深后端一面',
      resumeId: resume.id,
      mountedKbIds: [kb.id]
    })
    expect(session.resumeId).toBe(resume.id)
    expect(session.mountedKbIds).toEqual([kb.id])

    const record = await core.askQuestion({
      sessionId: session.id,
      questionText: '你在订单链路中是怎么做降级保护的？'
    })

    expect(record.sourceBadges).toEqual(['简历：后端简历-2026', '知识库：高并发项目深挖'])

    const systemPrompt = String(llmClient.streamRequests[0].messages[0].content)
    const userPrompt = String(
      llmClient.streamRequests[0].messages[llmClient.streamRequests[0].messages.length - 1].content
    )
    expect(systemPrompt).toContain('P99 延迟从 320ms 降至 45ms')
    expect(systemPrompt).not.toContain('令牌桶限流与自适应熔断')
    expect(userPrompt).toContain('令牌桶限流与自适应熔断')

    core.close()
  })

  it('uses local SQLite FTS5/BM25 retrieval when mounted knowledge bases exceed 4000 chars and updates index on edits', async () => {
    const dir = createTempDir()
    const dbPath = join(dir, 'interview-assist.db')
    const mdPath = join(dir, 'redis-notes.md')
    const desktopHost = new FakeDesktopHost()
    const llmClient = new FakeLlmClient()
    const documentParser = new LocalDocumentParser()
    const clock = new FakeClock('2026-12-05T15:00:00.000Z')

    const fillerParagraph = (topic: string, idx: number): string =>
      `## ${topic} 第 ${idx} 节\n在分布式系统工程实践中，围绕 ${topic} 的吞吐优化、内存布局与监控告警需要结合业务流量特征做容量规划与压测验证，避免线上出现不可控抖动。`

    const redisMd = [
      '# Redis 高可用架构',
      '## 缓存穿透与布隆过滤器',
      '针对恶意不存在的 Key 查询，我们在网关层前置布隆过滤器（BloomFilter）并对空值设置 60 秒短 TTL，彻底拦截穿透流量。',
      '## 缓存击穿与互斥锁',
      '热点 Key 过期瞬间通过 Redis SETNX 分布式互斥锁或逻辑过期异步刷新机制，避免海量请求同时打穿数据库。',
      ...Array.from({ length: 80 }, (_, i) => fillerParagraph('Redis 集群运维细节', i + 1))
    ].join('\n\n')
    writeFileSync(mdPath, redisMd, 'utf-8')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, llmClient, documentParser, clock }
    })
    core.updateLlmConfig({
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-4o-mini',
      apiKey: 'sk-test-key-0002'
    })

    const redisKb = core.createKnowledgeBase({ name: 'Redis 专题' })
    const pgKb = core.createKnowledgeBase({ name: 'PostgreSQL 专题' })

    await core.importKnowledgeDocumentFile(redisKb.id, mdPath)
    const pgDoc = core.createKnowledgeDocument({
      kbId: pgKb.id,
      title: 'MVCC 原理',
      content: [
        '## MVCC 与快照隔离',
        'PostgreSQL 通过 xmin 与 xmax 事务版本号实现多版本并发控制，读不阻塞写，写不阻塞读，并依赖 autovacuum 清理死元组防止事务 ID 回卷。',
        ...Array.from({ length: 75 }, (_, i) => fillerParagraph('PostgreSQL 存储引擎细节', i + 1))
      ].join('\n\n')
    })

    const kbs = core.listKnowledgeBases()
    const totalChars = kbs.reduce((sum, item) => sum + item.totalCharCount, 0)
    expect(totalChars).toBeGreaterThan(KNOWLEDGE_DIRECT_INJECTION_CHAR_LIMIT)

    const session = core.createSession({
      title: '中间件二面',
      mountedKbIds: [redisKb.id, pgKb.id]
    })

    const record = await core.askQuestion({
      sessionId: session.id,
      questionText: '缓存穿透怎么用布隆过滤器解决？'
    })

    const firstMessages = llmClient.streamRequests[0].messages
    const firstSystemPrompt = String(firstMessages[0].content)
    const firstUserPrompt = String(firstMessages[firstMessages.length - 1].content)
    expect(firstUserPrompt).toContain('布隆过滤器（BloomFilter）')
    expect(firstSystemPrompt).not.toContain('布隆过滤器（BloomFilter）')
    // Must not inject the entire corpus (> 12000 chars)
    expect(firstSystemPrompt.length + firstUserPrompt.length).toBeLessThan(totalChars)
    expect(record.sourceBadges).toContain('知识库：Redis 专题')

    // Update pgDoc to add a brand-new unique keyword and verify FTS5 re-indexing works immediately
    core.updateKnowledgeDocument(pgDoc.id, {
      content:
        '## 索引优化实战\n在 PostgreSQL 中使用 GIN 倒排索引加速 JSONB 字段检索，并结合 BRIN 索引压缩时序日志表空间。\n\n' +
        Array.from({ length: 75 }, (_, i) => fillerParagraph('PostgreSQL 查询计划', i + 1)).join(
          '\n\n'
        )
    })

    const secondRecord = await core.askQuestion({
      sessionId: session.id,
      questionText: 'PostgreSQL 里 JSONB 怎么建 GIN 倒排索引？'
    })
    const secondMessages = llmClient.streamRequests[1].messages
    const secondUserPrompt = String(secondMessages[secondMessages.length - 1].content)
    expect(secondUserPrompt).toContain('GIN 倒排索引加速 JSONB')
    expect(secondRecord.sourceBadges).toContain('知识库：PostgreSQL 专题')

    core.close()
  })

  it('preserves historical Q&A records and source badges intact after modifying or deleting resumes and knowledge bases', async () => {
    const dir = createTempDir()
    const dbPath = join(dir, 'interview-assist.db')
    const desktopHost = new FakeDesktopHost()
    const llmClient = new FakeLlmClient()
    const clock = new FakeClock('2026-12-05T15:00:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, llmClient, clock }
    })
    core.updateLlmConfig({
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-4o-mini',
      apiKey: 'sk-test-key-0003'
    })

    const resume = core.createResume({
      title: '原版简历',
      content: '主导即时通讯网关重构。'
    })
    const kb = core.createKnowledgeBase({ name: 'IM 架构笔记' })
    const doc = core.createKnowledgeDocument({
      kbId: kb.id,
      title: '长连接心跳',
      content: '通过应用层心跳与断线指数退避重连保障弱网可用性。'
    })

    const session = core.createSession({
      title: 'IM 架构一面',
      resumeId: resume.id,
      mountedKbIds: [kb.id]
    })

    const savedQa = await core.askQuestion({
      sessionId: session.id,
      questionText: '长连接断线重连怎么设计？'
    })
    expect(savedQa.sourceBadges).toEqual(['简历：原版简历', '知识库：IM 架构笔记'])

    // Modify and then delete resume, knowledge document, and knowledge base
    core.updateResume(resume.id, { title: '改名后的简历', content: '完全不同的内容' })
    core.deleteKnowledgeDocument(doc.id)
    core.deleteKnowledgeBase(kb.id)
    core.deleteResume(resume.id)

    const detail = core.getSessionDetail(session.id)
    expect(detail).not.toBeNull()
    expect(detail?.session.resumeId).toBeNull()
    expect(detail?.session.mountedKbIds).toEqual([])
    expect(detail?.qaRecords).toHaveLength(1)
    expect(detail?.qaRecords[0].rawAnswer).toBe(savedQa.rawAnswer)
    expect(detail?.qaRecords[0].sourceBadges).toEqual(['简历：原版简历', '知识库：IM 架构笔记'])

    core.close()
  })

  it('injects pinned doc into system even when mounted KB exceeds 12000 chars while retrieving non-pinned doc via BM25 into final user message', async () => {
    const dir = createTempDir()
    const dbPath = join(dir, 'interview-assist.db')
    const desktopHost = new FakeDesktopHost()
    const llmClient = new FakeLlmClient()
    const clock = new FakeClock('2026-12-05T15:00:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, llmClient, clock }
    })
    core.updateLlmConfig({
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-4o-mini',
      apiKey: 'sk-test-pinned-0001'
    })

    const kb = core.createKnowledgeBase({ name: '架构实战笔记' })
    core.createKnowledgeDocument({
      kbId: kb.id,
      title: '订单系统核心架构',
      isPinned: true,
      content: '订单核心链路采用分库分表 + 异步状态机，峰值 QPS 达到 18000。'
    })

    const filler = Array.from(
      { length: 240 },
      (_, idx) =>
        `## 通用运维章节 ${idx + 1}\n在日常集群扩容与灰度发布中，需要结合指标监控、容量评估和回滚预案平稳推进发布窗口，避免线上抖动。`
    ).join('\n\n')

    core.createKnowledgeDocument({
      kbId: kb.id,
      title: 'Kafka 延迟消息方案',
      isPinned: false,
      content: `## 时间轮延迟队列\n通过多级时间轮（TimingWheel）与死信主题实现分钟级精准延迟投递。\n\n${filler}`
    })

    const session = core.createSession({
      title: '架构终面',
      mountedKbIds: [kb.id]
    })

    const record = await core.askQuestion({
      sessionId: session.id,
      questionText: 'Kafka 怎么做时间轮延迟投递？'
    })

    const messages = llmClient.streamRequests[0].messages
    const systemPrompt = String(messages[0].content)
    const userPrompt = String(messages[messages.length - 1].content)

    expect(systemPrompt).toContain('峰值 QPS 达到 18000')
    expect(systemPrompt).not.toContain('TimingWheel')
    expect(userPrompt).toContain('TimingWheel')
    expect(userPrompt).not.toContain('峰值 QPS 达到 18000')
    expect(record.sourceBadges).toEqual(['知识库：架构实战笔记'])

    core.close()
  })

  it('retrieves the right non-pinned doc on pronoun follow-ups using recent QA/transcript context and title/heading weighting', async () => {
    const dir = createTempDir()
    const dbPath = join(dir, 'interview-assist.db')
    const desktopHost = new FakeDesktopHost()
    const llmClient = new FakeLlmClient()
    const clock = new FakeClock('2026-12-05T15:00:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, llmClient, clock }
    })
    core.updateLlmConfig({
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-4o-mini',
      apiKey: 'sk-test-context-bm25'
    })

    const kb = core.createKnowledgeBase({ name: '交易与消息设计' })
    const filler = (prefix: string): string =>
      Array.from(
        { length: 160 },
        (_, idx) =>
          `## ${prefix} 背景 ${idx + 1}\n工程落地中需要持续关注告警阈值、连接池容量与超时重试策略的协同调优，保障高并发稳定性。`
      ).join('\n\n')

    core.createKnowledgeDocument({
      kbId: kb.id,
      title: '订单支付幂等与防重设计',
      content:
        '## 支付回调防重 Token 机制\n支付回调通过 Redis SETNX 与唯一幂等键（IdempotencyKey）防止重复扣款和重复建单。\n\n' +
        filler('支付网关')
    })

    core.createKnowledgeDocument({
      kbId: kb.id,
      title: '日志采集与链路追踪',
      content:
        '## 采样去重策略\n日志采集端通过本地滑动窗口对重复心跳日志进行简单防重过滤，降低存储成本。\n\n' +
        filler('可观测性')
    })

    const session = core.createSession({
      title: '交易链路一面',
      mountedKbIds: [kb.id]
    })

    // First turn establishes the topic: payment callback & idempotency
    llmClient.nextChunks = [
      '### 核心要点\n支付回调异步化 + 状态机流转。\n### 展开详述\n我们用 IdempotencyKey 保证订单支付状态一致。'
    ]
    await core.askQuestion({
      sessionId: session.id,
      questionText: '讲一下你们订单支付回调的整体设计'
    })

    // Pronoun follow-up without naming "订单支付" or "IdempotencyKey"
    clock.advanceMs(15_000)
    await core.askQuestion({
      sessionId: session.id,
      questionText: '刚才那个方案怎么防重？'
    })

    const followUpMessages = llmClient.streamRequests[1].messages
    const followUpUserPrompt = String(followUpMessages[followUpMessages.length - 1].content)
    expect(followUpUserPrompt).toContain('订单支付幂等与防重设计')
    expect(followUpUserPrompt).toContain('IdempotencyKey')

    core.close()
  })

  it('extracts, deduplicates, and persists hotwords for resume, knowledge base, and session via LLM', async () => {
    const dir = createTempDir()
    const dbPath = join(dir, 'interview-assist.db')
    const desktopHost = new FakeDesktopHost()
    const llmClient = new FakeLlmClient()
    const clock = new FakeClock('2026-12-05T15:00:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, llmClient, clock }
    })
    core.updateLlmConfig({
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-4o-mini',
      apiKey: 'sk-test-extract-hw'
    })

    const resume = core.createResume({
      title: '资深后端简历',
      content: '主导 Kubernetes、ClickHouse 与 gRPC 服务网格改造。'
    })
    const kb = core.createKnowledgeBase({ name: '中间件专题', description: '缓存与队列' })
    core.createKnowledgeDocument({
      kbId: kb.id,
      title: 'Redis 集群',
      content: '基于 Redis Cluster 与 Redisson Watchdog 实现分布式锁。'
    })
    const session = core.createSession({
      title: '基础架构一面',
      position: '基础架构工程师',
      jd: '负责 TiDB、RocksDB 与 Raft 协议研发'
    })
    const emptySession = core.createSession({ title: '空白会话' })

    // 1. Resume extraction with JSON array + case-insensitive dedup
    llmClient.nextChunks = ['```json\n["Kubernetes", "ClickHouse", "kubernetes", "gRPC"]\n```']
    const resumeResult = await core.extractHotwords({ targetType: 'resume', targetId: resume.id })
    expect(resumeResult.hotwords).toEqual(['Kubernetes', 'ClickHouse', 'gRPC'])
    expect(core.listResumes().find((r) => r.id === resume.id)?.hotwords).toEqual([
      'Kubernetes',
      'ClickHouse',
      'gRPC'
    ])

    // 2. KnowledgeBase extraction with resilient fallback list parsing
    llmClient.nextChunks = ['- Redis Cluster\n- Redisson\n- Watchdog, redisson']
    const kbResult = await core.extractHotwords({ targetType: 'knowledgeBase', targetId: kb.id })
    expect(kbResult.hotwords).toEqual(['Redis Cluster', 'Redisson', 'Watchdog'])
    expect(core.listKnowledgeBases().find((item) => item.id === kb.id)?.hotwords).toEqual([
      'Redis Cluster',
      'Redisson',
      'Watchdog'
    ])

    // 3. Session extraction
    llmClient.nextChunks = ['["TiDB", "RocksDB", "Raft"]']
    const sessionResult = await core.extractHotwords({ targetType: 'session', targetId: session.id })
    expect(sessionResult.hotwords).toEqual(['TiDB', 'RocksDB', 'Raft'])
    expect(core.getSessionDetail(session.id)?.session.hotwords).toEqual(['TiDB', 'RocksDB', 'Raft'])

    // 4. Empty session job context rejects with clear Chinese hint
    await expect(
      core.extractHotwords({ targetType: 'session', targetId: emptySession.id })
    ).rejects.toThrow(/请先填写岗位上下文或目标职位后再提取热词/)

    core.close()
  })

  it('falls back oversized pinned docs (> 8000 chars) to boosted BM25 and deduplicates identical snippets', async () => {
    const dir = createTempDir()
    const dbPath = join(dir, 'interview-assist.db')
    const desktopHost = new FakeDesktopHost()
    const llmClient = new FakeLlmClient()
    const clock = new FakeClock('2026-12-07T15:00:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, llmClient, clock }
    })
    core.updateLlmConfig({
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-4o-mini',
      apiKey: 'sk-test-pin-cap'
    })

    const kb = core.createKnowledgeBase({ name: '超长常驻测试库' })
    const filler = Array.from(
      { length: 200 },
      (_, i) =>
        `## 章节 ${i + 1}\n这里是一段用于模拟超长测试题库或运维手册的背景说明文本，用来撑大文档总字数超过八千字硬上限。`
    ).join('\n\n')

    // Oversized pinned doc (> 8000 chars) must NOT bloat system prompt; instead retrieved via boosted BM25
    const uniqueSnippet = '## 压测限流方案\n我们使用 Sentinel_TokenBucket_999 令牌桶算法做网关限流保护。'
    core.createKnowledgeDocument({
      kbId: kb.id,
      title: '超长常驻手册',
      isPinned: true,
      content: `${uniqueSnippet}\n\n${filler}`
    })
    // Duplicate snippet in another non-pinned doc should be deduplicated in BM25 output
    core.createKnowledgeDocument({
      kbId: kb.id,
      title: '重复副本',
      isPinned: false,
      content: uniqueSnippet
    })

    const session = core.createSession({
      title: '上限保护测试',
      mountedKbIds: [kb.id]
    })

    await core.askQuestion({
      sessionId: session.id,
      questionText: '网关怎么用 Sentinel_TokenBucket_999 做限流？'
    })

    const messages = llmClient.streamRequests[0].messages
    const sys = String(messages[0].content)
    const user = String(messages[messages.length - 1].content)

    expect(sys).not.toContain('Sentinel_TokenBucket_999')
    expect(user).toContain('Sentinel_TokenBucket_999')
    // Identical snippet must appear only once in retrieved blocks
    const occurrences = user.split('Sentinel_TokenBucket_999 令牌桶算法').length - 1
    expect(occurrences).toBe(1)

    core.close()
  })

  it('splits Q&A markdown along heading/sentence boundaries, skips heading-only fillers, and avoids mid-sentence truncation', () => {
    const longEntryBody = [
      '**抓手**：先定位慢查询日志，再结合 EXPLAIN 分析执行计划与索引命中率，最后做 SQL 改写与覆盖索引优化。',
      '第一阶段先用 slow_query_log 和 pt-query-digest 聚合高频慢 SQL，确认到底是全表扫描、深分页还是锁等待导致的接口耗时飙升。',
      '第二阶段把核心 SQL 放进 EXPLAIN 看 type、key、rows、Extra 指标，重点消除 Using filesort 与 Using temporary，同时避免在索引列上做函数计算或隐式类型转换。',
      '第三阶段在生产灰度发布联合索引并结合业务分批回放压测，监控 P99 耗时与数据库 CPU 曲线，确保大表 DDL 通过在线变更工具平稳落地不会阻塞线上写入。',
      '第四阶段把慢 SQL 治理纳入研发规范与自动化巡检，新增核心接口上线前必须附带执行计划截图与百万级数据量下的压测报告，持续防止索引退化。',
      '第五阶段针对历史归档数据实施冷热分离与按月分区策略，同时配合延迟关联和游标分页彻底消除深分页回表开销，让核心列表查询稳定在百毫秒以内。',
      '第六阶段建立异常告警闭环，当单条 SQL 执行超过 500ms 或扫描行数超过 5 万行时自动触发告警并关联到具体接口负责人进行根因复盘与方案沉淀。',
      '第七阶段在批次追溯大表上补充覆盖索引并调整 JOIN 驱动表顺序，把原本 12 秒的嵌套子查询改写为分步主键回查，最终在高峰期将接口耗时压降至 400ms 以内并保持零超时。',
      '第八阶段进一步复盘连接池与事务边界，把原本包在数据库事务里的外部 HTTP 同步调用拆到事务提交后的异步补偿任务里，避免长事务拖垮整个实例的并发吞吐。',
      '第九阶段在压测环境中对比不同索引基数与统计信息刷新频率，定期执行 ANALYZE TABLE 保证优化器选择最优执行计划，彻底杜绝偶发性执行计划抖动。',
      '第十阶段针对多租户大表建立读写分离与只读副本路由策略，把重型统计报表和导出任务隔离到分析实例，防止慢查询挤占核心交易主库的缓冲池与磁盘吞吐。',
      '第十一阶段引入 SQL 审核门禁与自动慢日志周报机制，将慢查询数量、平均扫描行数与索引覆盖率纳入团队研发度量看板，确保持续迭代过程中查询性能不回退。',
      '第十二阶段完善灰度回滚与应急限流预案，当线上某条新上线 SQL 突然触发全表扫描或行锁争用时，可通过动态开关快速降级非核心聚合查询并保留核心主链路稳定运行。',
      '第十三阶段结合业务峰值波形提前预热 InnoDB Buffer Pool，避免大促或月初对账高峰刚启动时出现冷数据集中穿透磁盘 IO 引发的批量慢查询告警。',
      '第十四阶段梳理历史遗留 ORM 映射中的 N+1 查询与无界 IN 列表，统一改造为批量主键查询与分片批处理，大幅降低数据库网络往返次数与解析开销。'
    ].join('\n\n')

    const doc = [
      '# Java 后端高频面试题库',
      '',
      '## 二、MySQL 与 SQL 调优（11题）',
      '',
      '### 12. 为什么 MySQL 索引使用 B+树而不是 B树或哈希表？',
      '**抓手**：树高更低、叶子节点双向链表适合范围查询、页大小固定贴合磁盘 IO。',
      '> B+树非叶子节点只存键值，单页扇出更大，3 层即可支撑千万级数据，且范围扫描只需顺序遍历叶子链表。',
      '',
      '### 20. 线上慢 SQL 怎么排查与调优？',
      longEntryBody
    ].join('\n')

    const chunks = splitDocumentIntoChunks(doc)

    // Heading-only fillers must be skipped
    expect(chunks.some((c) => c.trim() === '# Java 后端高频面试题库')).toBe(false)
    expect(chunks.some((c) => c.trim() === '## 二、MySQL 与 SQL 调优（11题）')).toBe(false)

    // Short Q&A entry stays intact as one atomic chunk
    const entry12 = chunks.find((c) => c.startsWith('### 12.'))
    expect(entry12).toBeDefined()
    expect(entry12).toContain('**抓手**')
    expect(entry12).toContain('叶子链表')

    // Oversized entry splits cleanly along paragraph/sentence boundaries (never mid-sentence)
    const entry20Chunks = chunks.filter((c) => c.startsWith('### 20.'))
    expect(entry20Chunks.length).toBeGreaterThanOrEqual(2)
    for (const chunk of entry20Chunks) {
      const bodyWithoutHeading = chunk.replace(/^### 20\.[^\n]+\n/, '')
      expect(bodyWithoutHeading).toMatch(/^(\*\*抓手\*\*|第[一二三四五六七八九十]+阶段)/)
      expect(bodyWithoutHeading.endsWith('。')).toBe(true)
    }
  })

  it('retrieves slow-SQL entries ahead of B+tree via Plan A search_tags, isolates topic shifts, and preserves context on anaphoric follow-ups', () => {
    const dir = createTempDir()
    const dbPath = join(dir, 'retrieval-regression.db')
    const db = openDatabase(dbPath)
    try {
      const now = '2026-12-07T16:00:00.000Z'
      let idSeq = 0
      const nextId = (): string => `id-${++idSeq}`

      db.prepare(
        `INSERT INTO knowledge_bases (id, name, description, hotwords_json, created_at, updated_at)
         VALUES (?, ?, ?, '[]', ?, ?)`
      ).run('kb-1', '后端高频题库', 'MySQL 与 Java 核心题', now, now)

      const markdownContent = [
        '## 二、MySQL 与 SQL 调优（11题）',
        '',
        '### 12. 为什么 MySQL 索引使用 B+树？',
        '**抓手**：B+树非叶子节点不存数据，单页扇出高、树矮、IO 次数少，叶子节点双向链表适合范围查询。',
        '',
        '### 20. 线上慢 SQL 排查与调优步骤',
        '**抓手**：先从慢查询日志定位高频慢 SQL，再用 EXPLAIN 看 type/key/rows/Extra，结合联合索引、覆盖索引和延迟关联做 SQL 调优。',
        '> 线上排查先看 MySQL slow_query_log 和执行计划，优先解决全表扫描、索引失效、深分页和隐式转换造成的查询耗时过高。',
        '',
        '### 75. 项目实战：批次追溯查询从 12s 优化到 400ms',
        '**抓手**：简历中的 MES 批次追溯接口原本查询耗时 12s，通过 EXPLAIN 发现 MySQL 慢 SQL 存在全表扫描与临时表排序，改写联合覆盖索引并拆分深分页后耗时降到 400ms。',
        '> 实操中针对 MySQL 慢查询做了执行计划调优与索引重构，将高峰期接口耗时稳定压缩到 400ms 以内。',
        '',
        '### 82. 现场排障：服务偶发卡顿与连接池打满',
        '**抓手**：排查线程栈与数据库连接池监控，定位外部接口超时导致的连接泄漏与慢响应。',
        '',
        '## 五、Java 基础（8题）',
        '',
        '### 43. String 为什么是不可变的？String、StringBuffer、StringBuilder 的区别？',
        '**抓手**：JDK 9+ 底层是 private final byte[] 且不暴露修改方法；保证字符串常量池复用、HashMap key 哈希缓存安全与多线程安全。',
        '> String 不可变；StringBuffer 方法加了 synchronized 线程安全但有锁开销；StringBuilder 非线程安全但单线程拼接性能最高。'
      ].join('\n')

      db.prepare(
        `INSERT INTO knowledge_documents (id, kb_id, title, content, source_type, char_count, is_pinned, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'markdown', ?, 0, ?, ?)`
      ).run('doc-1', 'kb-1', '面试题库与简历抓手', markdownContent, markdownContent.length, now, now)

      const inserted = replaceDocumentChunks({
        db,
        generateId: nextId,
        docId: 'doc-1',
        kbId: 'kb-1',
        docTitle: '面试题库与简历抓手',
        content: markdownContent
      })

      const chunk20 = inserted.find((c) => c.content.includes('### 20.'))!
      const chunk75 = inserted.find((c) => c.content.includes('### 75.'))!
      expect(chunk20).toBeDefined()
      expect(chunk75).toBeDefined()

      // Verify prompt builder & noisy CLI JSON parser for Plan A enrichment
      const enrichmentPrompt = buildChunkEnrichmentPrompt('面试题库与简历抓手', [
        { index: chunk20.chunkIndex, content: chunk20.content },
        { index: chunk75.chunkIndex, content: chunk75.content }
      ])
      expect(enrichmentPrompt).toContain(`[chunk index=${chunk20.chunkIndex}]`)

      const noisyCliResponse = [
        '[INFO] offline runner started',
        '```json',
        JSON.stringify([
          {
            index: chunk20.chunkIndex,
            tags: ['MySQL 太慢怎么解决', '数据库查询太慢怎么办', 'SQL 卡顿怎么优化']
          },
          {
            index: chunk75.chunkIndex,
            tags: ['MySQL 太慢实战案例', '查询太慢怎么解决', '接口太慢怎么优化']
          }
        ]),
        '```',
        'Done.'
      ].join('\n')

      const parsedTags = parseChunkEnrichmentResponse(noisyCliResponse)
      let reads = 0
      const countedDb = {
        exec: db.exec.bind(db),
        close: db.close.bind(db),
        prepare(sql: string) {
          const statement = db.prepare(sql)
          return {
            run: statement.run.bind(statement),
            get(...args: unknown[]) { reads++; return statement.get(...args) },
            all(...args: unknown[]) { reads++; return statement.all(...args) }
          }
        }
      }
      const query = () => {
        reads = 0
        return retrieveKnowledgeContext(countedDb, ['kb-1'], 'MySQL 太慢怎么解决？')
      }
      const cold = query()
      expect(reads).toBeLessThanOrEqual(4)
      expect(query()).toEqual(cold)
      expect(reads).toBe(2)
      db.prepare('UPDATE knowledge_bases SET updated_at = ? WHERE id = ?').run('2026-12-08', 'kb-1')
      expect(query()).toEqual(cold)
      expect(reads).toBe(4)
      const updated = updateKnowledgeChunksSearchTags(countedDb, 'doc-1', [
        { chunkId: chunk20.id, tags: parsedTags.get(chunk20.chunkIndex) ?? [] },
        { chunkId: chunk75.id, tags: parsedTags.get(chunk75.chunkIndex) ?? [] }
      ])
      expect(updated).toBe(2)

      // 1. Colloquial slow-MySQL query must retrieve #20 and #75 ahead of #12 via enriched search_tags
      const slowMysqlResult = query()
      expect(reads).toBe(4)
      expect(slowMysqlResult.retrievedBlocks.length).toBeGreaterThanOrEqual(2)
      expect(
        slowMysqlResult.retrievedBlocks.some((b) => b.includes('## 二、MySQL 与 SQL 调优（11题）'))
      ).toBe(false)

      const idx20 = slowMysqlResult.retrievedBlocks.findIndex((b) => b.includes('### 20.'))
      const idx75 = slowMysqlResult.retrievedBlocks.findIndex((b) => b.includes('### 75.'))
      const idx12 = slowMysqlResult.retrievedBlocks.findIndex((b) => b.includes('### 12.'))

      expect(idx20).toBeGreaterThanOrEqual(0)
      expect(idx75).toBeGreaterThanOrEqual(0)
      if (idx12 !== -1) {
        expect(idx20).toBeLessThan(idx12)
        expect(idx75).toBeLessThan(idx12)
      }

      // 2. Topic-shift isolation: standalone String question after MySQL turns must hit #43 with high-confidence tag and zero MySQL pollution
      const stringResult = retrieveKnowledgeContext(
        db,
        ['kb-1'],
        'String 为什么是不可变的？String、StringBuffer、StringBuilder 的区别？',
        {
          recentContextTexts: ['MySQL 太慢怎么解决？', '线上慢 SQL 排查与调优步骤']
        }
      )
      expect(stringResult.retrievedBlocks.length).toBeGreaterThanOrEqual(1)
      expect(stringResult.retrievedBlocks[0]).toContain('高置信原题命中')
      expect(stringResult.retrievedBlocks[0]).toContain('### 43.')
      expect(stringResult.retrievedBlocks.some((b) => b.includes('### 20.'))).toBe(false)
      expect(stringResult.retrievedBlocks.some((b) => b.includes('### 75.'))).toBe(false)
      expect(stringResult.retrievedBlocks.some((b) => b.includes('### 12.'))).toBe(false)

      // 3. Anaphoric follow-up must still leverage recent MySQL context to retrieve #20 / #75
      const followUpResult = retrieveKnowledgeContext(
        db,
        ['kb-1'],
        '针对上个问题，你为什么没根据我的简历，追加补充？',
        {
          recentContextTexts: ['MySQL 太慢怎么解决？']
        }
      )
      expect(followUpResult.retrievedBlocks.length).toBeGreaterThanOrEqual(1)
      const followUpCombined = followUpResult.retrievedBlocks.join('\n')
      expect(followUpCombined).toContain('### 20.')
      expect(followUpCombined).toContain('### 75.')
    } finally {
      db.close()
    }
  })

  it('auto-enriches non-software industry knowledge chunks asynchronously via offlineLlmRunner so colloquial queries hit CAC and finance chunks without hardcoded dictionaries', async () => {
    const dir = createTempDir()
    const dbPath = join(dir, 'plan-a-domain-agnostic.db')
    const desktopHost = new FakeDesktopHost()
    const llmClient = new FakeLlmClient()
    const clock = new FakeClock('2026-12-08T01:00:00.000Z')
    const offlineRequests: OfflineLlmRequest[] = []
    const offlineLlmRunner: OfflineLlmPort = {
      async runPrompt(request) {
        offlineRequests.push(request)
        return JSON.stringify([
          {
            index: 0,
            tags: ['获客太贵怎么办', '拉新成本太高怎么降', '买量太贵怎么优化']
          },
          {
            index: 1,
            tags: ['账对不上怎么办', '财务对账有差异怎么处理', '坏账核销流程']
          }
        ])
      }
    }

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, llmClient, offlineLlmRunner, clock }
    })
    core.updateLlmConfig({
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-4o-mini',
      apiKey: 'sk-test-plan-a'
    })
    core.updateSettings({
      offlineLlmEngine: 'codex',
      autoEnrichKnowledgeIndex: true
    })

    const kb = core.createKnowledgeBase({ name: '增长与财务实操' })
    core.createKnowledgeDocument({
      kbId: kb.id,
      title: '增长投放与财务内控手册',
      content: [
        '## CAC 优化与归因模型',
        '通过拆分自然流量与付费渠道归因，淘汰低 LTV 投放计划并提高落地页转化率，将单客获取成本降低 32%。',
        '',
        '## 应收账款核销差异处理',
        '月末结账前执行三单匹配（订单、回单、发票），针对跨期挂账与银行手续费尾差走标准调账凭证闭环。'
      ].join('\n')
    })

    await core.flushKnowledgeEnrichment()
    expect(offlineRequests).toHaveLength(1)
    expect(offlineRequests[0].engine).toBe('codex')

    const session = core.createSession({
      title: '增长总监终面',
      mountedKbIds: [kb.id]
    })

    await core.askQuestion({
      sessionId: session.id,
      questionText: '你们平时遇到获客太贵怎么办？'
    })
    const marketingPrompt = String(
      llmClient.streamRequests[0].messages[llmClient.streamRequests[0].messages.length - 1].content
    )
    expect(marketingPrompt).toContain('CAC 优化与归因模型')
    expect(marketingPrompt).toContain('降低 32%')

    await core.askQuestion({
      sessionId: session.id,
      questionText: '月底账对不上怎么办？'
    })
    const financePrompt = String(
      llmClient.streamRequests[1].messages[llmClient.streamRequests[1].messages.length - 1].content
    )
    expect(financePrompt).toContain('应收账款核销差异处理')
    expect(financePrompt).toContain('三单匹配')

    core.close()
  })

  it('tracks enrichmentStatus, chunk counts, emits knowledgeDocumentUpdated events, and supports manual enrichKnowledgeDocument', async () => {
    const dir = createTempDir()
    const dbPath = join(dir, 'enrichment-status.db')
    const desktopHost = new FakeDesktopHost()
    const clock = new FakeClock('2026-12-08T01:20:00.000Z')
    let resolvePrompt!: (value: string) => void
    const offlineLlmRunner: OfflineLlmPort = {
      runPrompt() {
        return new Promise<string>((resolve) => {
          resolvePrompt = resolve
        })
      }
    }

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, offlineLlmRunner, clock }
    })

    const events: DesktopEvent[] = []
    const unsubscribe = core.onDesktopEvent((event) => {
      events.push(event)
    })

    // Disable auto-enrichment so the document starts unenriched
    core.updateSettings({
      offlineLlmEngine: 'api',
      autoEnrichKnowledgeIndex: false
    })

    const kb = core.createKnowledgeBase({ name: '手动增强测试库' })
    const created = core.createKnowledgeDocument({
      kbId: kb.id,
      title: '历史存量文档',
      content: [
        '## 第一节：连接池调优',
        '合理配置最大连接数与空闲超时，避免高峰期连接泄漏导致线程阻塞。',
        '',
        '## 第二节：慢查询治理',
        '通过执行计划排查全表扫描，补充联合覆盖索引降低回表开销。'
      ].join('\n')
    })

    expect(created.enrichmentStatus).toBe('none')
    expect(created.totalChunks).toBe(2)
    expect(created.enrichedChunks).toBe(0)

    // Without API key or offline CLI engine, manual trigger fails with friendly Chinese error
    await expect(core.enrichKnowledgeDocument(created.id)).rejects.toThrow(
      '请先在设置中配置大模型 API Key 或本地离线 CLI 引擎'
    )

    // Switch to offline CLI engine (keeping autoEnrichKnowledgeIndex = false) and manually trigger
    core.updateSettings({ offlineLlmEngine: 'codex' })
    const triggered = await core.enrichKnowledgeDocument(created.id)
    expect(triggered.enrichmentStatus).toBe('enriching')
    expect(triggered.totalChunks).toBe(2)
    expect(triggered.enrichedChunks).toBe(0)

    const listedWhileEnriching = core.listKnowledgeDocuments(kb.id)
    expect(listedWhileEnriching[0].enrichmentStatus).toBe('enriching')

    // Complete enrichment
    resolvePrompt(
      JSON.stringify([
        { index: 0, tags: ['数据库连接池满了怎么办', '连接泄漏排查'] },
        { index: 1, tags: ['SQL 太慢怎么排查', '全表扫描优化'] }
      ])
    )
    await core.flushKnowledgeEnrichment()

    const listedAfter = core.listKnowledgeDocuments(kb.id)
    expect(listedAfter[0].enrichmentStatus).toBe('enriched')
    expect(listedAfter[0].totalChunks).toBe(2)
    expect(listedAfter[0].enrichedChunks).toBe(2)

    const docEvents = events.filter(
      (event): event is Extract<DesktopEvent, { type: 'knowledgeDocumentUpdated' }> =>
        event.type === 'knowledgeDocumentUpdated' && event.document.id === created.id
    )
    expect(docEvents.map((e) => e.document.enrichmentStatus)).toEqual(['enriching', 'enriched'])
    expect(docEvents[1].document.enrichedChunks).toBe(2)
    expect(docEvents[1].document.totalChunks).toBe(2)

    unsubscribe()
    core.close()
  })

  it('prevents generic question words from mis-ranking unrelated entries as high-confidence hits on colloquial MySQL slow-query questions', () => {
    const dir = createTempDir()
    const dbPath = join(dir, 'generic-question-idf-regression.db')
    const db = openDatabase(dbPath)
    try {
      const now = '2026-12-08T02:00:00.000Z'
      let idSeq = 0
      const nextId = (): string => `idf-id-${++idSeq}`

      db.prepare(
        `INSERT INTO knowledge_bases (id, name, description, hotwords_json, created_at, updated_at)
         VALUES (?, ?, ?, '[]', ?, ?)`
      ).run('kb-real', 'Java 后端面试题库', '真实日志回归用例', now, now)

      const markdownContent = [
        '### 24. Spring 怎么解决循环依赖？',
        '**抓手**：三级缓存（singletonObjects、earlySingletonObjects、singletonFactories）提前暴露半成品 Bean 引用，解决 setter/字段注入循环依赖；构造器注入需用 @Lazy 打破。',
        '',
        '### 63. RuoYi JWT 怎么解决？',
        '**抓手**：登录生成无状态 JWT 令牌并将登录态缓存到 Redis，支持主动注销、续期与黑名单失效控制。',
        '',
        '### 67. 多数据源失效怎么解决？',
        '**抓手**：检查 @DS 注解与 @Transactional 的执行顺序，避免同一事务内切换 MySQL 数据源导致连接复用失效。',
        '',
        '### 20. 线上慢 SQL 怎么排查和优化？',
        '**抓手**：开启 slow_query_log 定位高频慢查询，使用 EXPLAIN 分析执行计划，重点消除全表扫描、回表与 Using filesort，结合联合覆盖索引优化。',
        '',
        '### 75. 批次逆向追溯 12s->400ms',
        '**抓手**：针对 MES 批次逆向追溯多表关联慢查询，重构复合索引并拆分嵌套子查询，将线上 MySQL 接口耗时从 12s 压降至 400ms。'
      ].join('\n')

      db.prepare(
        `INSERT INTO knowledge_documents (id, kb_id, title, content, source_type, char_count, is_pinned, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'markdown', ?, 0, ?, ?)`
      ).run('doc-real', 'kb-real', 'Java 后端高频题与项目实战', markdownContent, markdownContent.length, now, now)

      const inserted = replaceDocumentChunks({
        db,
        generateId: nextId,
        docId: 'doc-real',
        kbId: 'kb-real',
        docTitle: 'Java 后端高频题与项目实战',
        content: markdownContent
      })

      const chunk20 = inserted.find((c) => c.content.includes('### 20.'))!
      const chunk75 = inserted.find((c) => c.content.includes('### 75.'))!
      expect(chunk20).toBeDefined()
      expect(chunk75).toBeDefined()

      updateKnowledgeChunksSearchTags(db, 'doc-real', [
        { chunkId: chunk20.id, tags: ['mysql比较慢', '慢查询排查'] },
        { chunkId: chunk75.id, tags: ['mysql慢', '多表关联慢'] }
      ])

      const result = retrieveKnowledgeContext(db, ['kb-real'], 'mysql比较慢，怎么解决？')
      expect(result.retrievedBlocks.length).toBeGreaterThanOrEqual(2)

      const idx20 = result.retrievedBlocks.findIndex((b) => b.includes('### 20.'))
      const idx75 = result.retrievedBlocks.findIndex((b) => b.includes('### 75.'))
      const idx24 = result.retrievedBlocks.findIndex((b) => b.includes('### 24.'))
      const idx63 = result.retrievedBlocks.findIndex((b) => b.includes('### 63.'))
      const idx67 = result.retrievedBlocks.findIndex((b) => b.includes('### 67.'))

      expect(idx20).toBeGreaterThanOrEqual(0)
      expect(idx75).toBeGreaterThanOrEqual(0)
      expect(idx24).toBe(-1)
      expect(idx63).toBe(-1)
      if (idx67 !== -1) {
        expect(idx20).toBeLessThan(idx67)
        expect(idx75).toBeLessThan(idx67)
      }

      for (const block of result.retrievedBlocks) {
        if (block.includes('### 24.') || block.includes('### 63.') || block.includes('### 67.')) {
          expect(block).not.toContain('高置信原题命中')
        }
      }
    } finally {
      db.close()
    }
  })
})
