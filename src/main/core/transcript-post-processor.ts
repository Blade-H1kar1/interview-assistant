import {
  SPEAKER_LABEL,
  isLocalLlmBaseUrl,
  type ManualSpeaker,
  type Speaker,
  type TranscriptPolishLevel,
  type TranscriptSegment
} from '@shared/domain'
import type { LlmChatMessage, LlmClientPort, LlmResolvedConfig } from './ports'
import type { VoiceprintScoreResult } from './voiceprint-service'

const MAX_BACKGROUND_TASKS = 8
const DEFAULT_REQUEST_TIMEOUT_MS = 5_000
const SPEAKER_CONTEXT_LIMIT = 8
const POLISH_CONTEXT_LIMIT = 3

export interface PostProcessTask {
  sessionId: string
  segment: TranscriptSegment
  needsSpeaker: boolean
  polishLevel: TranscriptPolishLevel
  voiceprintScore?: VoiceprintScoreResult
}

export interface TranscriptPostProcessorDeps {
  getLlmClient: () => LlmClientPort | undefined
  resolveLlmConfig: () => LlmResolvedConfig
  getSessionSegments: (sessionId: string, segmentId: string, limit: number) => TranscriptSegment[]
  getSessionHotwords: (sessionId: string) => string[]
  segmentExists: (sessionId: string, segmentId: string) => boolean
  applySegmentUpdate: (
    sessionId: string,
    segmentId: string,
    patch: { speaker?: Speaker; text?: string; rawText?: string }
  ) => void
  timeoutMs?: number
}

function formatRecentContext(
  segments: TranscriptSegment[],
  excludeSegmentId: string,
  limit: number
): string {
  const preceding = segments
    .filter((s) => s.id !== excludeSegmentId && s.text.trim().length > 0)
    .slice(-limit)
  if (preceding.length === 0) return '（暂无前序对话）'
  return preceding.map((s) => `${SPEAKER_LABEL[s.speaker]}：${s.text.trim()}`).join('\n')
}

function formatVoiceprintHint(score?: VoiceprintScoreResult): string {
  if (!score || score.similarity === null || score.threshold === null) {
    return '本地声纹参考：无（未录入声纹模板或有效人声过短）'
  }
  return `本地声纹参考：与求职者（「我」）余弦相似度 ${score.similarity.toFixed(2)}（参考阈值 ${score.threshold.toFixed(2)}，有效人声 ${score.activeSpeechMs}ms，处于不确定灰区）`
}

function formatHotwordsHint(hotwords: string[]): string {
  const cleaned = hotwords.map((w) => w.trim()).filter(Boolean)
  if (cleaned.length === 0) return ''
  return `本场专业热词表（优先对照纠正同音错别字）：${cleaned.join('、')}`
}

function buildPolishRuleLines(level: Exclude<TranscriptPolishLevel, 'off'>): string {
  if (level === 'standard') {
    return [
      '【文本精修档位：标准】',
      '忠实保留原意与说话人语气；去除「嗯、呃、那个、就是说」等口头禅与无意义口吃重复；补全自然标点并改善语病；优先对照热词表修正专业词同音错别字；不删减有效信息，不大幅改写句式。'
    ].join('\n')
  }
  return [
    '【文本精修档位：高级】',
    '在保持原意与语气的前提下，进一步消除冗长口语重复、绕圈子与离题铺垫，将随意口语改写为简洁、清晰、可直接阅读和复盘的精炼草稿；优先对照热词表修正专业词同音错别字；严禁编造原话中不存在的事实或技术细节。'
  ].join('\n')
}

export function parseSpeakerToken(raw: string): ManualSpeaker | null {
  const upper = raw.trim().toUpperCase()
  if (!upper) return null
  if (upper === 'ME' || upper === '我' || /^ME\b/.test(upper)) {
    return 'me'
  }
  if (
    upper === 'INTERVIEWER' ||
    upper === '面试官' ||
    /^INTERVIEWER\b/.test(upper)
  ) {
    return 'interviewer'
  }
  return null
}

function cleanPolishedText(raw: string): string | null {
  const trimmed = raw
    .trim()
    .replace(/^```[a-zA-Z]*\s*/u, '')
    .replace(/\s*```$/u, '')
    .replace(/^["「『]+|["」』]+$/gu, '')
    .trim()
  return trimmed.length > 0 ? trimmed : null
}

export function parseCombinedPostProcessResponse(raw: string): {
  speaker: ManualSpeaker | null
  text: string | null
} {
  const trimmed = raw.trim()
  if (!trimmed) return { speaker: null, text: null }

  const jsonMatch = trimmed.match(/\{[\s\S]*\}/)
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]) as { speaker?: unknown; text?: unknown }
      const speaker = typeof parsed.speaker === 'string' ? parseSpeakerToken(parsed.speaker) : null
      const text = typeof parsed.text === 'string' ? cleanPolishedText(parsed.text) : null
      return { speaker, text }
    } catch {
      // fall through to line parser
    }
  }

  let speaker: ManualSpeaker | null = null
  const textLines: string[] = []
  let readingText = false
  for (const line of trimmed.split(/\r?\n/)) {
    const speakerMatch = line.match(/^(?:speaker|说话人)\s*[:：]\s*(.+)$/i)
    if (speakerMatch) {
      speaker = parseSpeakerToken(speakerMatch[1])
      readingText = false
      continue
    }
    const textMatch = line.match(/^(?:text|精修文本|文本)\s*[:：]\s*(.*)$/i)
    if (textMatch) {
      readingText = true
      if (textMatch[1].trim()) {
        textLines.push(textMatch[1])
      }
      continue
    }
    if (readingText) {
      textLines.push(line)
    }
  }
  const text = textLines.length > 0 ? cleanPolishedText(textLines.join('\n')) : null
  return { speaker, text }
}

function buildSpeakerOnlyMessages(
  contextBlock: string,
  voiceprintHint: string,
  rawText: string
): LlmChatMessage[] {
  return [
    {
      role: 'system',
      content: [
        '你是面试转写说话人判别助手。请根据近期对话上下文和本地声纹参考分，判断当前转写片段是面试官还是求职者（「我」）说的。',
        '注意：同一说话人经常连续说多条片段（例如求职者连续作答多句，或面试官连续铺垫再提问），切勿机械按交替顺序猜测，务必结合语义连贯性、人称与声纹参考综合判断。',
        '严格只输出单个英文标记：INTERVIEWER 或 ME，不要输出任何解释、标点或其他字符。'
      ].join('\n')
    },
    {
      role: 'user',
      content: [
        `【近期对话记录】\n${contextBlock}`,
        voiceprintHint,
        `【当前待判别片段】\n${rawText}`
      ].join('\n\n')
    }
  ]
}

function buildPolishOnlyMessages(params: {
  level: Exclude<TranscriptPolishLevel, 'off'>
  speaker: Speaker
  contextBlock: string
  hotwordsHint: string
  rawText: string
}): LlmChatMessage[] {
  return [
    {
      role: 'system',
      content: [
        '你是实时面试语音转写精修助手。',
        buildPolishRuleLines(params.level),
        '严格只输出精修后的文本本身，不要添加引号、说话人前缀或任何解释。'
      ].join('\n\n')
    },
    {
      role: 'user',
      content: [
        `说话人：${SPEAKER_LABEL[params.speaker]}`,
        `【近序上下文】\n${params.contextBlock}`,
        params.hotwordsHint,
        `【待精修原文】\n${params.rawText}`
      ]
        .filter(Boolean)
        .join('\n\n')
    }
  ]
}

function buildCombinedMessages(params: {
  level: Exclude<TranscriptPolishLevel, 'off'>
  contextBlock: string
  voiceprintHint: string
  hotwordsHint: string
  rawText: string
}): LlmChatMessage[] {
  return [
    {
      role: 'system',
      content: [
        '你是面试实时转写后处理助手，需要同时完成两项轻量任务：',
        '1. 结合近期对话上下文和声纹参考分，判断当前片段的说话人是面试官（INTERVIEWER）还是求职者本人（ME）。注意：同一说话人经常连续说多条片段，切勿机械按交替顺序猜测。',
        `2. ${buildPolishRuleLines(params.level)}`,
        '请严格按以下两行纯文本格式输出，不要包含 Markdown 代码块、JSON 或任何额外解释：\nspeaker: INTERVIEWER或ME\ntext: 精修后的文本'
      ].join('\n\n')
    },
    {
      role: 'user',
      content: [
        `【近期对话记录】\n${params.contextBlock}`,
        params.voiceprintHint,
        params.hotwordsHint,
        `【当前待处理原文】\n${params.rawText}`
      ]
        .filter(Boolean)
        .join('\n\n')
    }
  ]
}

export class TranscriptPostProcessor {
  private readonly deps: TranscriptPostProcessorDeps
  private readonly timeoutMs: number
  private readonly sessionQueues = new Map<string, Promise<void>>()
  private readonly sessionControllers = new Map<string, Set<AbortController>>()
  private readonly pendingSpeakerIds = new Set<string>()
  private readonly speakerWaiters = new Map<string, Set<() => void>>()
  private readonly manualOverrideIds = new Set<string>()

  constructor(deps: TranscriptPostProcessorDeps) {
    this.deps = deps
    this.timeoutMs = deps.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
  }

  markManualSpeakerOverride(segmentId: string): void {
    if (this.pendingSpeakerIds.has(segmentId)) this.manualOverrideIds.add(segmentId)
    this.resolveSpeakerPending(segmentId)
  }

  enqueue(task: PostProcessTask): boolean {
    const needsPolish = task.polishLevel !== 'off'
    if (!task.needsSpeaker && !needsPolish) {
      return false
    }

    const client = this.deps.getLlmClient()
    if (!client) return false

    const config = this.deps.resolveLlmConfig()
    if (!config.model || (!config.apiKey && !isLocalLlmBaseUrl(config.baseUrl))) {
      return false
    }

    const controllers = this.sessionControllers.get(task.sessionId) ?? new Set<AbortController>()
    if (controllers.size >= MAX_BACKGROUND_TASKS) return false
    const controller = new AbortController()
    controllers.add(controller)
    this.sessionControllers.set(task.sessionId, controllers)
    if (task.needsSpeaker) {
      this.pendingSpeakerIds.add(task.segment.id)
    }

    const prev = this.sessionQueues.get(task.sessionId) ?? Promise.resolve()
    const next = prev
      .then(() => {
        if (!controller.signal.aborted) return this.runTask(client, config, task, controller)
      })
      .catch(() => {})
      .finally(() => {
        controllers.delete(controller)
        this.manualOverrideIds.delete(task.segment.id)
        if (task.needsSpeaker) {
          this.resolveSpeakerPending(task.segment.id)
        }
        if (this.sessionQueues.get(task.sessionId) === next) {
          this.sessionQueues.delete(task.sessionId)
          this.sessionControllers.delete(task.sessionId)
        }
      })

    this.sessionQueues.set(task.sessionId, next)
    return true
  }

  hasPendingSpeakerAttribution(segmentIds: string[]): boolean {
    return segmentIds.some((id) => this.pendingSpeakerIds.has(id))
  }

  async waitForSpeakerResolution(segmentIds: string[], maxWaitMs = 5_000): Promise<void> {
    const pending = segmentIds.filter((id) => this.pendingSpeakerIds.has(id))
    if (pending.length === 0) return

    await new Promise<void>((resolve) => {
      let settled = false
      const remaining = new Set(pending)

      const finish = (): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        for (const id of pending) {
          const set = this.speakerWaiters.get(id)
          if (set) {
            set.delete(onSegmentDone)
            if (set.size === 0) {
              this.speakerWaiters.delete(id)
            }
          }
        }
        resolve()
      }

      const onSegmentDone = (): void => {
        for (const id of Array.from(remaining)) {
          if (!this.pendingSpeakerIds.has(id)) {
            remaining.delete(id)
          }
        }
        if (remaining.size === 0) {
          finish()
        }
      }

      for (const id of pending) {
        let set = this.speakerWaiters.get(id)
        if (!set) {
          set = new Set()
          this.speakerWaiters.set(id, set)
        }
        set.add(onSegmentDone)
      }

      const timer = setTimeout(finish, maxWaitMs)
    })
  }

  cancelSession(sessionId: string): void {
    const controllers = this.sessionControllers.get(sessionId)
    if (controllers) {
      for (const controller of controllers) {
        controller.abort()
      }
      this.sessionControllers.delete(sessionId)
    }
    this.sessionQueues.delete(sessionId)
  }

  cancelAll(): void {
    for (const controllers of this.sessionControllers.values()) {
      for (const controller of controllers) {
        controller.abort()
      }
    }
    this.sessionControllers.clear()
    this.sessionQueues.clear()
    for (const id of Array.from(this.pendingSpeakerIds)) {
      this.resolveSpeakerPending(id)
    }
  }

  private resolveSpeakerPending(segmentId: string): void {
    this.pendingSpeakerIds.delete(segmentId)
    const waiters = this.speakerWaiters.get(segmentId)
    if (waiters) {
      this.speakerWaiters.delete(segmentId)
      for (const notify of waiters) {
        notify()
      }
    }
  }

  private async runTask(
    client: LlmClientPort,
    config: LlmResolvedConfig,
    task: PostProcessTask,
    controller: AbortController
  ): Promise<void> {
    if (!this.deps.segmentExists(task.sessionId, task.segment.id)) {
      return
    }

    const effectiveNeedsSpeaker =
      task.needsSpeaker && !this.manualOverrideIds.has(task.segment.id)
    const needsPolish = task.polishLevel !== 'off'
    if (!effectiveNeedsSpeaker && !needsPolish) {
      return
    }

    const segments = this.deps.getSessionSegments(task.sessionId, task.segment.id, SPEAKER_CONTEXT_LIMIT)
    const hotwords = needsPolish ? this.deps.getSessionHotwords(task.sessionId) : []
    const hotwordsHint = formatHotwordsHint(hotwords)

    let messages: LlmChatMessage[]
    let maxTokens: number
    if (effectiveNeedsSpeaker && needsPolish) {
      messages = buildCombinedMessages({
        level: task.polishLevel as Exclude<TranscriptPolishLevel, 'off'>,
        contextBlock: formatRecentContext(segments, task.segment.id, SPEAKER_CONTEXT_LIMIT),
        voiceprintHint: formatVoiceprintHint(task.voiceprintScore),
        hotwordsHint,
        rawText: task.segment.text
      })
      maxTokens = 400
    } else if (effectiveNeedsSpeaker) {
      messages = buildSpeakerOnlyMessages(
        formatRecentContext(segments, task.segment.id, SPEAKER_CONTEXT_LIMIT),
        formatVoiceprintHint(task.voiceprintScore),
        task.segment.text
      )
      maxTokens = 16
    } else {
      const currentSegment = segments.find((s) => s.id === task.segment.id) ?? task.segment
      messages = buildPolishOnlyMessages({
        level: task.polishLevel as Exclude<TranscriptPolishLevel, 'off'>,
        speaker: currentSegment.speaker,
        contextBlock: formatRecentContext(segments, task.segment.id, POLISH_CONTEXT_LIMIT),
        hotwordsHint,
        rawText: task.segment.text
      })
      maxTokens = 360
    }

    const timeoutHandle = setTimeout(() => {
      controller.abort()
    }, this.timeoutMs)

    let rawOutput = ''
    try {
      if (client.completeChat) {
        rawOutput = await client.completeChat({
          ...config,
          messages,
          signal: controller.signal,
          temperature: 0,
          maxTokens,
          reasoningEffort: 'none'
        })
      } else {
        rawOutput = await client.streamChat(
          {
            ...config,
            messages,
            signal: controller.signal,
            reasoningEffort: 'none'
          },
          () => {}
        )
      }
    } catch {
      return
    } finally {
      clearTimeout(timeoutHandle)
    }

    if (controller.signal.aborted) {
      return
    }

    // Re-check existence (e.g. dual-mode echo retraction may have deleted this segment in-flight)
    if (!this.deps.segmentExists(task.sessionId, task.segment.id)) {
      return
    }

    const patch: { speaker?: Speaker; text?: string } = {}
    if (effectiveNeedsSpeaker && needsPolish) {
      const parsed = parseCombinedPostProcessResponse(rawOutput)
      if (parsed.speaker && !this.manualOverrideIds.has(task.segment.id)) {
        patch.speaker = parsed.speaker
      }
      if (parsed.text && parsed.text !== task.segment.text) {
        patch.text = parsed.text
      }
    } else if (effectiveNeedsSpeaker) {
      const parsedSpeaker = parseSpeakerToken(rawOutput)
      if (parsedSpeaker && !this.manualOverrideIds.has(task.segment.id)) {
        patch.speaker = parsedSpeaker
      }
    } else {
      const polished = cleanPolishedText(rawOutput)
      if (polished && polished !== task.segment.text) {
        patch.text = polished
      }
    }

    if (patch.speaker !== undefined || patch.text !== undefined) {
      this.deps.applySegmentUpdate(task.sessionId, task.segment.id, {
        ...patch, ...(patch.text ? { rawText: task.segment.text } : {})
      })
    }
  }
}
