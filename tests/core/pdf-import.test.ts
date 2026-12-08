import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { extractPageLayoutText, type PdfTextItem } from '../../src/main/adapters/pdf-layout-extractor'
import { createApplicationCore } from '../../src/main/core/app-core'
import type { DocumentParserPort, ParsedDocument, RenderedPdfPage } from '../../src/main/core/ports'
import { FakeClock, FakeDesktopHost } from '../fakes/fake-desktop-host'
import { FakeLlmClient } from '../fakes/fake-llm-client'

const tempDirs: string[] = []

function createTempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'interview-assist-pdf-'))
  tempDirs.push(dir)
  return join(dir, 'interview-assist.db')
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

function item(str: string, x: number, y: number, width: number, height = 12): PdfTextItem {
  return {
    str,
    transform: [height, 0, 0, height, x, y],
    width,
    height
  }
}

class FakeDocumentParser implements DocumentParserPort {
  public parseCalls: string[] = []
  public renderCalls: string[] = []
  public nextParsed: ParsedDocument = {
    title: 'candidate-resume',
    sourceType: 'pdf',
    content: '张三\n高级前端工程师\n主导核心系统重构'
  }
  public nextPages: RenderedPdfPage[] = [
    { pageNumber: 1, dataUrl: 'data:image/png;base64,PAGE1DATA' },
    { pageNumber: 2, dataUrl: 'data:image/png;base64,PAGE2DATA' }
  ]

  async inspectFile(filePath: string) {
    return {
      filePath,
      fileName: 'candidate-resume.pdf',
      sourceType: 'pdf' as const,
      pageCount: this.nextPages.length
    }
  }

  async renderPdfPages(filePath: string): Promise<RenderedPdfPage[]> {
    this.renderCalls.push(filePath)
    return this.nextPages
  }

  async parseFile(filePath: string): Promise<ParsedDocument> {
    this.parseCalls.push(filePath)
    return this.nextParsed
  }
}

describe('PDF Layout Extractor (geometric coordinate sorting)', () => {
  it('restores top-to-bottom reading order from scrambled PDF stream order', () => {
    // Emitted in scrambled stream order: all section headings first, then bullets last
    const items: PdfTextItem[] = [
      item('教育背景', 40, 760, 60, 14),
      item('工作经历', 40, 660, 60, 14),
      item('项目经验', 40, 560, 60, 14),
      item('某科技公司 高级后端工程师', 40, 640, 180, 11),
      item('北京大学 计算机科学与技术', 40, 740, 180, 11),
      item('负责高并发订单系统架构演进', 40, 540, 190, 11)
    ]

    const text = extractPageLayoutText(items)
    const eduIdx = text.indexOf('教育背景')
    const pkuIdx = text.indexOf('北京大学')
    const workIdx = text.indexOf('工作经历')
    const companyIdx = text.indexOf('某科技公司')
    const projIdx = text.indexOf('项目经验')
    const orderIdx = text.indexOf('负责高并发订单系统')

    expect(eduIdx).toBeGreaterThanOrEqual(0)
    expect(pkuIdx).toBeGreaterThan(eduIdx)
    expect(workIdx).toBeGreaterThan(pkuIdx)
    expect(companyIdx).toBeGreaterThan(workIdx)
    expect(projIdx).toBeGreaterThan(companyIdx)
    expect(orderIdx).toBeGreaterThan(projIdx)
  })

  it('splits 2-column vertical bands cleanly before single-column text below', () => {
    const items: PdfTextItem[] = [
      // Left column (X: 40..220)
      item('基本信息', 40, 760, 60, 12),
      item('姓名：李四', 40, 742, 80, 11),
      item('城市：上海', 40, 724, 80, 11),
      // Right column (X: 320..520)
      item('联系方式', 320, 760, 60, 12),
      item('邮箱：lisi@example.com', 320, 742, 140, 11),
      item('电话：13800001111', 320, 724, 120, 11),
      // Single-column full-width paragraph spanning across central gutter (X: 40..500)
      item('个人总结：拥有 6 年分布式系统研发经验，熟悉 Go、Kubernetes 与高可用存储架构。', 40, 680, 460, 11)
    ]

    const text = extractPageLayoutText(items)
    const left1 = text.indexOf('基本信息')
    const left2 = text.indexOf('姓名：李四')
    const left3 = text.indexOf('城市：上海')
    const right1 = text.indexOf('联系方式')
    const right2 = text.indexOf('邮箱：lisi@example.com')
    const right3 = text.indexOf('电话：13800001111')
    const summary = text.indexOf('个人总结：')

    expect(left1).toBeGreaterThanOrEqual(0)
    expect(left2).toBeGreaterThan(left1)
    expect(left3).toBeGreaterThan(left2)
    expect(right1).toBeGreaterThan(left3)
    expect(right2).toBeGreaterThan(right1)
    expect(right3).toBeGreaterThan(right2)
    expect(summary).toBeGreaterThan(right3)
  })

  it('removes bogus spaces between adjacent CJK characters, preserves ASCII word spaces, and repairs U+FFFD hyphens', () => {
    const items: PdfTextItem[] = [
      // Adjacent CJK glyphs with small kerning gap (3pt) should NOT get a space
      item('前', 40, 700, 12, 12),
      item('端', 55, 700, 12, 12),
      item('架', 70, 700, 12, 12),
      item('构', 85, 700, 12, 12),
      // ASCII words with space gap (4pt) SHOULD preserve space
      item('React', 40, 680, 32, 12),
      item('TypeScript', 76, 680, 64, 12),
      // Broken hyphen U+FFFD flanked by ASCII word chars + control chars
      item('vue-super\uFFFDcrud\u00AD\u0000', 40, 660, 110, 12)
    ]

    const text = extractPageLayoutText(items)
    expect(text).toContain('前端架构')
    expect(text).toContain('React TypeScript')
    expect(text).toContain('vue-super-crud')
    expect(text).not.toContain('\uFFFD')
    expect(text).not.toContain('\u00AD')
    expect(text).not.toContain('\u0000')
  })
})

describe('3-tier PDF Import Pipeline', () => {
  it('uses Tier 1 vision transcription in smart mode and joins pages in order without fallback notice', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const llmClient = new FakeLlmClient()
    const documentParser = new FakeDocumentParser()
    const clock = new FakeClock('2026-12-08T09:00:00.000Z')

    llmClient.nextCompleteHandlers.push(
      async () => '# 第一页内容\n- 熟练掌握 TypeScript',
      async () => '## 第二页内容\n- 主导微服务改造'
    )

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, llmClient, documentParser, clock }
    })
    core.updateLlmConfig({
      baseUrl: 'https://api.example.com/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-primary-key',
      vision: { model: 'qwen-vl-max' }
    })

    const inspected = await core.inspectDocumentFile('/tmp/candidate-resume.pdf')
    expect(inspected).toEqual({
      filePath: '/tmp/candidate-resume.pdf',
      fileName: 'candidate-resume.pdf',
      sourceType: 'pdf',
      pageCount: 2
    })

    const resume = await core.importResumeFile('/tmp/candidate-resume.pdf', {
      pdfParseMode: 'smart'
    })

    expect(resume.sourceType).toBe('pdf')
    expect(resume.content).toBe('# 第一页内容\n- 熟练掌握 TypeScript\n\n## 第二页内容\n- 主导微服务改造')
    expect(resume.importNotice).toBeUndefined()
    expect(documentParser.renderCalls).toHaveLength(1)
    expect(documentParser.parseCalls).toHaveLength(0)
    expect(llmClient.completeRequests).toHaveLength(2)
    expect(llmClient.completeRequests[0].model).toBe('qwen-vl-max')
    expect(llmClient.completeRequests[0].reasoningEffort).toBe('none')

    core.close()
  })

  it('falls back to Tier 2 (local + text LLM cleanup) with notice when vision is unsupported', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const llmClient = new FakeLlmClient()
    const documentParser = new FakeDocumentParser()
    const clock = new FakeClock('2026-12-08T09:00:00.000Z')

    llmClient.nextCompleteHandlers.push(
      async () => {
        throw new Error('当前配置的模型不支持图片输入')
      },
      async () => {
        throw new Error('当前配置的模型不支持图片输入')
      }
    )

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, llmClient, documentParser, clock }
    })
    core.updateLlmConfig({
      baseUrl: 'https://api.example.com/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-primary-key'
    })

    // Page 1 & 2 run concurrently (concurrency=3) and fail with vision unsupported;
    // then Tier 2 calls primary text LLM once to clean local text.
    llmClient.nextCompleteResponses.push('# 张三\n\n- 高级前端工程师\n- 主导核心系统重构')

    const kb = core.createKnowledgeBase({ name: '架构文档' })
    const doc = await core.importKnowledgeDocumentFile(kb.id, '/tmp/candidate-resume.pdf', {
      pdfParseMode: 'smart'
    })

    expect(doc.content).toBe('# 张三\n\n- 高级前端工程师\n- 主导核心系统重构')
    expect(doc.importNotice).toContain('不支持图片输入')
    expect(doc.importNotice).toContain('本地布局解析 + 文本模型整理')
    expect(documentParser.parseCalls).toHaveLength(1)

    core.close()
  })

  it('falls back to Tier 3 (local) with notice when smart mode is requested without configured LLM', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const llmClient = new FakeLlmClient()
    const documentParser = new FakeDocumentParser()
    const clock = new FakeClock('2026-12-08T09:00:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, llmClient, documentParser, clock }
    })

    const resume = await core.importResumeFile('/tmp/candidate-resume.pdf', {
      pdfParseMode: 'smart'
    })

    expect(resume.content).toBe('张三\n高级前端工程师\n主导核心系统重构')
    expect(resume.importNotice).toContain('未配置可用的大模型')
    expect(resume.importNotice).toContain('本地布局解析')
    expect(documentParser.renderCalls).toHaveLength(0)
    expect(documentParser.parseCalls).toHaveLength(1)
    expect(llmClient.completeRequests).toHaveLength(0)

    core.close()
  })

  it('skips LLM completely in local mode without fallback notice', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const llmClient = new FakeLlmClient()
    const documentParser = new FakeDocumentParser()
    const clock = new FakeClock('2026-12-08T09:00:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, llmClient, documentParser, clock }
    })
    core.updateLlmConfig({
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-4o',
      apiKey: 'sk-live-key'
    })

    const resume = await core.importResumeFile('/tmp/candidate-resume.pdf', {
      pdfParseMode: 'local'
    })

    expect(resume.content).toBe('张三\n高级前端工程师\n主导核心系统重构')
    expect(resume.importNotice).toBeUndefined()
    expect(documentParser.renderCalls).toHaveLength(0)
    expect(documentParser.parseCalls).toHaveLength(1)
    expect(llmClient.completeRequests).toHaveLength(0)
    expect(llmClient.streamRequests).toHaveLength(0)

    core.close()
  })
})
