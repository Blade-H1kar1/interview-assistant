import { appendFile, mkdir, readdir, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

const MAX_LLM_DEBUG_LOG_FILES = 10
import type { AnswerMode, AnswerStyle, QaTriggerType } from '@shared/domain'
import type { LlmChatMessage } from './ports'

export interface LlmRequestLogParams {
  logDir: string
  timestamp: Date
  requestId: string
  sessionId: string
  sessionTitle: string
  sequenceNo: number
  triggerType: QaTriggerType
  baseUrl: string
  model: string
  answerMode: AnswerMode
  answerStyle: AnswerStyle
  enableSkipGate: boolean
  sourceBadges: string[]
  messages: LlmChatMessage[]
}

function formatFileTimestamp(date: Date): string {
  const pad = (n: number, len = 2): string => String(n).padStart(len, '0')
  return [
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    `${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}-${pad(date.getMilliseconds(), 3)}`
  ].join('_')
}

function formatMessageContent(content: LlmChatMessage['content']): string {
  if (typeof content === 'string') {
    return content
  }
  return content
    .map((part) => {
      if (part.type === 'text') {
        return part.text
      }
      const url = part.image_url.url
      const mimeMatch = /^data:([^;]+);base64,/.exec(url)
      const mime = mimeMatch ? mimeMatch[1] : 'image'
      return `[image_url: ${mime}, length=${url.length} chars]`
    })
    .join('\n\n')
}

const pendingWriteChains = new Map<string, Promise<void>>()

export async function flushLlmDebugLogs(): Promise<void> {
  await Promise.all(Array.from(pendingWriteChains.values()))
}

function enqueueAsyncDirOp(dirKey: string, task: () => Promise<void>): void {
  const prev = pendingWriteChains.get(dirKey) ?? Promise.resolve()
  const next = prev
    .catch(() => {})
    .then(task)
    .catch(() => {})
    .finally(() => {
      if (pendingWriteChains.get(dirKey) === next) {
        pendingWriteChains.delete(dirKey)
      }
    })
  pendingWriteChains.set(dirKey, next)
}

async function pruneOldLogs(logDir: string, maxFiles = MAX_LLM_DEBUG_LOG_FILES): Promise<void> {
  try {
    const entries = await readdir(logDir)
    const mdFiles = entries.filter((name) => name.endsWith('.md')).sort()
    if (mdFiles.length <= maxFiles) return
    const toDelete = mdFiles.slice(0, mdFiles.length - maxFiles)
    await Promise.all(toDelete.map((name) => unlink(join(logDir, name)).catch(() => {})))
  } catch {
    // Ignore cleanup errors
  }
}

export function writeLlmRequestLog(params: LlmRequestLogParams): string | null {
  try {
    const shortId = params.requestId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'req'
    const seq = String(params.sequenceNo).padStart(2, '0')
    const fileName = `${formatFileTimestamp(params.timestamp)}_q${seq}_${shortId}.md`
    const filePath = join(params.logDir, fileName)

    const metaLines = [
      `# LLM Request Log — 第 ${params.sequenceNo} 题`,
      '',
      '## Metadata',
      `- timestamp: ${params.timestamp.toISOString()}`,
      `- requestId: ${params.requestId}`,
      `- sessionId: ${params.sessionId}`,
      `- sessionTitle: ${params.sessionTitle}`,
      `- triggerType: ${params.triggerType}`,
      `- baseUrl: ${params.baseUrl}`,
      `- model: ${params.model}`,
      `- answerMode: ${params.answerMode}`,
      `- answerStyle: ${params.answerStyle}`,
      `- enableSkipGate: ${String(params.enableSkipGate)}`,
      `- sourceBadges: ${params.sourceBadges.length > 0 ? params.sourceBadges.join(' | ') : '(none)'}`,
      `- messageCount: ${params.messages.length}`,
      '',
      '## Messages'
    ]

    const messageBlocks = params.messages.map((msg, index) => {
      return [
        `### [${index + 1}] role: ${msg.role}`,
        '',
        formatMessageContent(msg.content),
        ''
      ].join('\n')
    })

    const content = `${metaLines.join('\n')}\n\n${messageBlocks.join('\n')}`
    enqueueAsyncDirOp(params.logDir, async () => {
      await mkdir(params.logDir, { recursive: true })
      await writeFile(filePath, content, 'utf-8')
      await pruneOldLogs(params.logDir)
    })
    return filePath
  } catch {
    return null
  }
}

export interface LlmResponseTiming {
  ttftMs: number | null
  totalMs: number
}

export function appendLlmResponseLog(
  filePath: string | null,
  result:
    | { status: 'done'; rawAnswer: string; timing?: LlmResponseTiming }
    | { status: 'skipped'; timing?: LlmResponseTiming }
    | { status: 'aborted'; reason?: string; timing?: LlmResponseTiming }
    | { status: 'error'; message: string; timing?: LlmResponseTiming }
): void {
  if (!filePath) return
  try {
    const lines = ['---', '', `## Response (${result.status})`, '']
    if (result.timing) {
      const ttftLabel =
        result.timing.ttftMs !== null ? `${Math.max(0, Math.round(result.timing.ttftMs))}ms` : 'n/a'
      const totalLabel = `${Math.max(0, Math.round(result.timing.totalMs))}ms`
      lines.push(`- timing: ttft=${ttftLabel}, total=${totalLabel}`, '')
    }
    if (result.status === 'done') {
      lines.push(result.rawAnswer)
    } else if (result.status === 'skipped') {
      lines.push('[SKIP] 停顿门控判定无新提问，已静默跳过。')
    } else if (result.status === 'aborted') {
      lines.push(`Aborted: ${result.reason || '请求已被新操作或纠偏取消'}`)
    } else {
      lines.push(`Error: ${result.message}`)
    }
    lines.push('')
    const payload = `\n${lines.join('\n')}`
    enqueueAsyncDirOp(dirname(filePath), async () => {
      await appendFile(filePath, payload, 'utf-8')
    })
  } catch {
    // Never break Q&A flow on debug log failure
  }
}
