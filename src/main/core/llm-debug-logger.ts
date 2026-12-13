import { appendFile, mkdir, readdir, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

const MAX_LLM_DEBUG_LOG_FILES = 10
const MAX_OFFLINE_DEBUG_LOG_FILES = 20
import type {
  AnswerMode,
  AnswerStyle,
  OfflineLlmEngine,
  QaTriggerType,
  ReasoningEffort
} from '@shared/domain'
import type { LlmChatMessage, LlmUsage } from './ports'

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
  reasoningEffort?: ReasoningEffort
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
      ...(params.reasoningEffort !== undefined
        ? [`- reasoningEffort: ${params.reasoningEffort}`]
        : []),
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
  reasoningMs?: number | null
  reasoningChars?: number
}

function formatTimingLine(timing: LlmResponseTiming): string {
  const ttftLabel =
    timing.ttftMs !== null ? `${Math.max(0, Math.round(timing.ttftMs))}ms` : 'n/a'
  const totalLabel = `${Math.max(0, Math.round(timing.totalMs))}ms`
  const hasReasoningFields =
    timing.reasoningMs !== undefined || timing.reasoningChars !== undefined

  if (!hasReasoningFields) {
    return `- timing: ttft=${ttftLabel}, total=${totalLabel}`
  }

  const reasoningMsLabel =
    timing.reasoningMs !== null && timing.reasoningMs !== undefined
      ? `${Math.max(0, Math.round(timing.reasoningMs))}ms`
      : timing.reasoningChars === 0
        ? '0ms'
        : 'n/a'
  const charsSuffix =
    timing.reasoningChars !== undefined ? ` (${Math.max(0, Math.round(timing.reasoningChars))} chars)` : ''

  return `- timing: ttft=${ttftLabel}, reasoning=${reasoningMsLabel}${charsSuffix}, total=${totalLabel}`
}

function formatUsageLine(usage: LlmUsage): string {
  const hitRate =
    usage.promptTokens > 0
      ? `${((usage.cachedPromptTokens / usage.promptTokens) * 100).toFixed(1)}%`
      : 'n/a'
  return `- usage: prompt=${usage.promptTokens}, cached=${usage.cachedPromptTokens} (hit=${hitRate}), completion=${usage.completionTokens}, total=${usage.totalTokens}`
}

export function appendLlmResponseLog(
  filePath: string | null,
  result:
    | { status: 'done'; rawAnswer: string; timing?: LlmResponseTiming; usage?: LlmUsage }
    | { status: 'skipped'; timing?: LlmResponseTiming; usage?: LlmUsage }
    | { status: 'aborted'; reason?: string; timing?: LlmResponseTiming; usage?: LlmUsage }
    | { status: 'error'; message: string; timing?: LlmResponseTiming; usage?: LlmUsage }
): void {
  if (!filePath) return
  try {
    const lines = ['---', '', `## Response (${result.status})`, '']
    if (result.timing) {
      lines.push(formatTimingLine(result.timing))
    }
    if (result.usage) {
      lines.push(formatUsageLine(result.usage))
    }
    if (result.timing || result.usage) {
      lines.push('')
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

export type OfflineLlmTaskType = 'hotword-extract' | 'knowledge-enrich'
export type OfflineLlmExecutedPath = 'cli' | 'api' | 'api-fallback'

export interface OfflineLlmLogParams {
  logDir: string
  timestamp: Date
  taskType: OfflineLlmTaskType
  targetLabel: string
  configuredEngine: OfflineLlmEngine
  executedPath: OfflineLlmExecutedPath
  cliCommand?: string
  fallbackReason?: string
  durationMs: number
  status: 'done' | 'error'
  outputPreview?: string
  errorMessage?: string
}

export function writeOfflineLlmLog(params: OfflineLlmLogParams): string | null {
  try {
    const fileName = `${formatFileTimestamp(params.timestamp)}_${params.taskType}_${params.executedPath}.md`
    const filePath = join(params.logDir, fileName)

    const lines = [
      `# Offline LLM Task Log — ${params.taskType}`,
      '',
      '## Metadata',
      `- timestamp: ${params.timestamp.toISOString()}`,
      `- taskType: ${params.taskType}`,
      `- targetLabel: ${params.targetLabel || '(none)'}`,
      `- configuredEngine: ${params.configuredEngine}`,
      `- executedPath: ${params.executedPath}`,
      ...(params.cliCommand ? [`- cliCommand: ${params.cliCommand}`] : []),
      ...(params.fallbackReason ? [`- fallbackReason: ${params.fallbackReason}`] : []),
      `- durationMs: ${Math.max(0, Math.round(params.durationMs))}ms`,
      `- status: ${params.status}`,
      ''
    ]

    if (params.status === 'done') {
      const preview = (params.outputPreview ?? '').slice(0, 600)
      lines.push('## Output Preview', '', preview || '(empty)', '')
    } else {
      lines.push('## Error', '', params.errorMessage || 'Unknown error', '')
    }

    const content = `${lines.join('\n')}`
    enqueueAsyncDirOp(params.logDir, async () => {
      await mkdir(params.logDir, { recursive: true })
      await writeFile(filePath, content, 'utf-8')
      await pruneOldLogs(params.logDir, MAX_OFFLINE_DEBUG_LOG_FILES)
    })
    return filePath
  } catch {
    return null
  }
}
