import { basename, extname } from 'node:path'
import {
  isLocalLlmBaseUrl,
  type ImportDocumentOptions,
  type PdfParseEffectiveMethod
} from '@shared/domain'
import { isVisionUnsupportedError } from '@shared/llm-errors'
import type {
  DocumentParserPort,
  LlmChatMessage,
  LlmClientPort,
  LlmResolvedConfig,
  ParsedDocument,
  RenderedPdfPage
} from './ports'

export interface PdfImportPipelineDeps {
  documentParser: DocumentParserPort
  llmClient?: LlmClientPort
  resolveTextCleanupLlmConfig: () => LlmResolvedConfig
  resolveVisionLlmConfig: () => LlmResolvedConfig
}

export interface PdfImportPipelineResult extends ParsedDocument {
  effectiveMethod: PdfParseEffectiveMethod
  importNotice?: string
}

const VISION_PAGE_CONCURRENCY = 3
const CLEANUP_CHUNK_MAX_CHARS = 18_000

const VISION_PAGE_SYSTEM_PROMPT = [
  '你是一个高精度的 PDF 文档转 Markdown 转录器。',
  '严格要求：',
  '1. 忠实还原页面中的所有可见文字、标题层级、列表、表格、时间段、技术名词、数据指标与代码片段。',
  '2. 严禁编造、改写、总结或遗漏原文信息。',
  '3. 若页面为双栏或多栏排版，按人类自然阅读顺序先左栏后右栏、自上而下输出。',
  '4. 仅输出干净的 Markdown 正文，不要添加任何开场白、解释说明或外层 ```markdown 代码块包裹。'
].join('\n')

const LOCAL_CLEANUP_SYSTEM_PROMPT = [
  '你是一个高精度的 PDF 提取文本排版整理器。',
  '输入是从 PDF 本地提取的纯文本，可能存在断行异常、多余空格或标题/列表格式缺失。',
  '严格要求：',
  '1. 忠实保留原文的所有事实、数字、专有名词、链接与句子，严禁编造、删减或润色改写内容。',
  '2. 仅修复断行、异常空格与乱码连字符，并整理为结构清晰的 Markdown（标题、列表、分段）。',
  '3. 仅输出整理后的 Markdown 正文，不要添加任何解释说明或外层 ```markdown 代码块包裹。'
].join('\n')

function isResolvedConfigReady(config: LlmResolvedConfig): boolean {
  return Boolean(config.model.trim()) && (Boolean(config.apiKey.trim()) || isLocalLlmBaseUrl(config.baseUrl))
}

function stripOuterMarkdownFence(raw: string): string {
  const trimmed = raw.trim()
  const match = trimmed.match(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i)
  return (match ? match[1] : trimmed).trim()
}

async function callLlmOnce(
  llmClient: LlmClientPort,
  config: LlmResolvedConfig,
  messages: LlmChatMessage[]
): Promise<string> {
  if (llmClient.completeChat) {
    return llmClient.completeChat({
      ...config,
      messages,
      reasoningEffort: 'none'
    })
  }
  return llmClient.streamChat(
    {
      ...config,
      messages,
      reasoningEffort: 'none'
    },
    () => {}
  )
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let nextIndex = 0
  let firstError: unknown = null

  async function runWorker(): Promise<void> {
    while (nextIndex < items.length && firstError === null) {
      const current = nextIndex
      nextIndex += 1
      try {
        results[current] = await worker(items[current], current)
      } catch (err) {
        if (firstError === null) {
          firstError = err
        }
        return
      }
    }
  }

  const workerCount = Math.min(Math.max(1, concurrency), items.length)
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()))
  if (firstError !== null) {
    throw firstError
  }
  return results
}

function splitTextForCleanup(text: string): string[] {
  if (text.length <= CLEANUP_CHUNK_MAX_CHARS) {
    return [text]
  }
  const paragraphs = text.split(/\n{2,}/)
  const chunks: string[] = []
  let current = ''

  for (const para of paragraphs) {
    if (!current) {
      current = para
    } else if (current.length + 2 + para.length <= CLEANUP_CHUNK_MAX_CHARS) {
      current += `\n\n${para}`
    } else {
      chunks.push(current)
      current = para
    }
  }
  if (current) {
    chunks.push(current)
  }
  return chunks
}

async function transcribePdfViaVision(
  pages: RenderedPdfPage[],
  llmClient: LlmClientPort,
  visionConfig: LlmResolvedConfig
): Promise<string> {
  const pageMarkdowns = await mapWithConcurrency(
    pages,
    VISION_PAGE_CONCURRENCY,
    async (page) => {
      const messages: LlmChatMessage[] = [
        { role: 'system', content: VISION_PAGE_SYSTEM_PROMPT },
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: `请忠实转录第 ${page.pageNumber} 页（共 ${pages.length} 页）的完整内容为 Markdown：`
            },
            {
              type: 'image_url',
              image_url: { url: page.dataUrl }
            }
          ]
        }
      ]
      const raw = await callLlmOnce(llmClient, visionConfig, messages)
      return stripOuterMarkdownFence(raw)
    }
  )

  return pageMarkdowns.filter(Boolean).join('\n\n').trim()
}

async function cleanupLocalTextViaLlm(
  rawText: string,
  llmClient: LlmClientPort,
  primaryConfig: LlmResolvedConfig
): Promise<string> {
  const chunks = splitTextForCleanup(rawText)
  const cleanedChunks: string[] = []
  for (const chunk of chunks) {
    const messages: LlmChatMessage[] = [
      { role: 'system', content: LOCAL_CLEANUP_SYSTEM_PROMPT },
      { role: 'user', content: chunk }
    ]
    const raw = await callLlmOnce(llmClient, primaryConfig, messages)
    const cleaned = stripOuterMarkdownFence(raw)
    if (cleaned) {
      cleanedChunks.push(cleaned)
    }
  }
  return cleanedChunks.join('\n\n').trim()
}

export async function parseDocumentWithPipeline(
  filePath: string,
  options: ImportDocumentOptions | undefined,
  deps: PdfImportPipelineDeps
): Promise<PdfImportPipelineResult> {
  const ext = extname(filePath).toLowerCase()
  const mode = options?.pdfParseMode ?? 'local'

  if (ext !== '.pdf' || mode === 'local') {
    const parsed = await deps.documentParser.parseFile(filePath)
    return {
      ...parsed,
      effectiveMethod: 'local'
    }
  }

  const title = basename(filePath, extname(filePath)).trim() || '未命名文档'
  const textCleanupConfig = deps.resolveTextCleanupLlmConfig()
  const visionConfig = deps.resolveVisionLlmConfig()
  const textCleanupReady = Boolean(deps.llmClient) && isResolvedConfigReady(textCleanupConfig)
  const visionReady = Boolean(deps.llmClient) && isResolvedConfigReady(visionConfig)

  if (!textCleanupReady && !visionReady) {
    const localDoc = await deps.documentParser.parseFile(filePath)
    return {
      ...localDoc,
      effectiveMethod: 'local',
      importNotice: '未配置可用的大模型，已自动降级为本地布局解析'
    }
  }

  let visionFailureReason = ''

  if (visionReady && deps.llmClient && deps.documentParser.renderPdfPages) {
    try {
      const pages = await deps.documentParser.renderPdfPages(filePath)
      if (pages.length > 0) {
        const markdown = await transcribePdfViaVision(pages, deps.llmClient, visionConfig)
        if (markdown) {
          return {
            title,
            sourceType: 'pdf',
            content: markdown,
            effectiveMethod: 'vision'
          }
        }
        visionFailureReason = '视觉模型未返回有效文本'
      } else {
        visionFailureReason = '未能渲染 PDF 页面图片'
      }
    } catch (err) {
      visionFailureReason = isVisionUnsupportedError(err)
        ? '当前视觉模型不支持图片输入'
        : '视觉识别失败'
    }
  } else if (!deps.documentParser.renderPdfPages) {
    visionFailureReason = '当前环境不支持 PDF 视觉渲染'
  } else {
    visionFailureReason = '未配置可用的视觉模型'
  }

  const localDoc = await deps.documentParser.parseFile(filePath)

  if (textCleanupReady && deps.llmClient) {
    try {
      const cleaned = await cleanupLocalTextViaLlm(
        localDoc.content,
        deps.llmClient,
        textCleanupConfig
      )
      if (cleaned) {
        return {
          ...localDoc,
          content: cleaned,
          effectiveMethod: 'local-llm',
          importNotice: `${visionFailureReason}，已自动降级为本地布局解析 + 文本模型整理`
        }
      }
    } catch {
      // Fall through to pure local extraction
    }
  }

  return {
    ...localDoc,
    effectiveMethod: 'local',
    importNotice: `${visionFailureReason}，且文本模型整理失败，已自动降级为本地布局解析`
  }
}
