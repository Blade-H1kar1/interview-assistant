import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { KNOWLEDGE_DIRECT_INJECTION_CHAR_LIMIT } from '../../src/shared/domain'
import { LocalDocumentParser } from '../../src/main/adapters/local-document-parser'
import { createApplicationCore } from '../../src/main/core/app-core'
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
})
