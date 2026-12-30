import OpenAI from 'openai'
import type {
  ChatCompletionCreateParamsNonStreaming,
  ChatCompletionCreateParamsStreaming,
  ChatCompletionMessageParam
} from 'openai/resources/chat/completions'
import { isOfficialOpenAiBaseUrl, type LlmConnectionTestResult, type ReasoningEffort } from '@shared/domain'
import { isVisionUnsupportedMessage } from '@shared/llm-errors'
import type {
  LlmChatMessage,
  LlmClientPort,
  LlmCompleteRequest,
  LlmResolvedConfig,
  LlmStreamRequest,
  LlmUsage
} from '../core/ports'

const DASHSCOPE_LOW_THINKING_BUDGET = 256

const DASHSCOPE_REASONING_PARAMS: Record<ReasoningEffort, Record<string, unknown>> = {
  none: { enable_thinking: false },
  low: { enable_thinking: true, thinking_budget: DASHSCOPE_LOW_THINKING_BUDGET },
  high: { enable_thinking: true }
}

const THINKING_OBJECT_REASONING_PARAMS: Record<ReasoningEffort, Record<string, unknown>> = {
  none: { reasoning_effort: 'none', thinking: { type: 'disabled' } },
  low: { reasoning_effort: 'low', thinking: { type: 'enabled' } },
  high: { reasoning_effort: 'high', thinking: { type: 'enabled' } }
}

const OPENAI_REASONING_PARAMS: Record<ReasoningEffort, Record<string, unknown>> = {
  none: { reasoning_effort: 'none' },
  low: { reasoning_effort: 'low' },
  high: { reasoning_effort: 'high' }
}

const REASONING_UNSUPPORTED_PATTERN =
  /reasoning_effort|thinking|unknown parameter|unrecognized|unsupported/i
const STREAM_OPTIONS_UNSUPPORTED_PATTERN =
  /stream_options|include_usage|unknown parameter|unrecognized|unsupported/i

export function extractLlmUsage(rawUsage: unknown): LlmUsage | null {
  if (!rawUsage || typeof rawUsage !== 'object') return null
  const u = rawUsage as {
    prompt_tokens?: unknown
    completion_tokens?: unknown
    total_tokens?: unknown
    prompt_cache_hit_tokens?: unknown
    prompt_tokens_details?: { cached_tokens?: unknown }
  }
  const promptTokens = typeof u.prompt_tokens === 'number' && u.prompt_tokens >= 0 ? u.prompt_tokens : 0
  const completionTokens =
    typeof u.completion_tokens === 'number' && u.completion_tokens >= 0 ? u.completion_tokens : 0
  const totalTokens =
    typeof u.total_tokens === 'number' && u.total_tokens > 0
      ? u.total_tokens
      : promptTokens + completionTokens
  if (totalTokens <= 0 && promptTokens <= 0) return null
  const cachedFromDetails = u.prompt_tokens_details?.cached_tokens
  const cachedPromptTokens =
    typeof cachedFromDetails === 'number' && cachedFromDetails >= 0
      ? cachedFromDetails
      : typeof u.prompt_cache_hit_tokens === 'number' && u.prompt_cache_hit_tokens >= 0
        ? u.prompt_cache_hit_tokens
        : 0
  return {
    promptTokens,
    completionTokens,
    totalTokens,
    cachedPromptTokens: Math.min(cachedPromptTokens, promptTokens || cachedPromptTokens)
  }
}

function isDashScopeTarget(baseUrl?: string, model?: string): boolean {
  const lowerBaseUrl = (baseUrl ?? '').toLowerCase()
  const lowerModel = (model ?? '').trim().toLowerCase()
  return (
    lowerBaseUrl.includes('dashscope') ||
    lowerModel.startsWith('qwen') ||
    lowerModel.startsWith('qwq')
  )
}

function isThinkingObjectTarget(baseUrl?: string, model?: string): boolean {
  const lowerBaseUrl = (baseUrl ?? '').toLowerCase()
  const lowerModel = (model ?? '').trim().toLowerCase()
  return (
    lowerBaseUrl.includes('deepseek') ||
    lowerModel.startsWith('deepseek') ||
    lowerBaseUrl.includes('volces.com') ||
    lowerBaseUrl.includes('volcengine') ||
    lowerModel.startsWith('doubao') ||
    lowerBaseUrl.includes('bigmodel.cn') ||
    lowerModel.startsWith('glm-')
  )
}

export function buildReasoningParams(
  reasoningEffort?: ReasoningEffort,
  baseUrl?: string,
  model?: string
): Record<string, unknown> {
  if (reasoningEffort === undefined) {
    return {}
  }
  const table = isDashScopeTarget(baseUrl, model)
    ? DASHSCOPE_REASONING_PARAMS
    : isThinkingObjectTarget(baseUrl, model)
      ? THINKING_OBJECT_REASONING_PARAMS
      : OPENAI_REASONING_PARAMS
  return { ...table[reasoningEffort] }
}

function isReasoningParamUnsupportedError(err: unknown): boolean {
  if (!(err instanceof OpenAI.APIError)) {
    return false
  }
  if (err.status !== 400 && err.status !== 422) {
    return false
  }
  return REASONING_UNSUPPORTED_PATTERN.test(err.message)
}

const VISION_UNSUPPORTED_ERROR_MESSAGE =
  '当前配置的模型不支持图片输入，请更换支持视觉的多模态模型（如 GPT-4o、Qwen-VL 等），或继续使用语音与文字提问'

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '')
}

function requestContainsImage(messages: LlmChatMessage[]): boolean {
  return messages.some(
    (msg) => Array.isArray(msg.content) && msg.content.some((part) => part.type === 'image_url')
  )
}

function flattenMessageText(content: LlmChatMessage['content']): string {
  if (typeof content === 'string') return content
  return content.map((part) => (part.type === 'text' ? part.text : '')).join('\n')
}

export function formatLlmError(err: unknown, hasImage = false): string {
  if (err instanceof OpenAI.APIError) {
    if (err.status === 401 || err.status === 403) {
      return `认证失败（HTTP ${err.status}），请检查 API Key 是否有效`
    }
    if (hasImage && isVisionUnsupportedMessage(err.message)) {
      return VISION_UNSUPPORTED_ERROR_MESSAGE
    }
    if (err.status === 404) {
      return `接口或模型不存在（HTTP 404），请检查 Base URL 与 Model 名称`
    }
    if (err.status === 429) {
      return `请求频率受限或额度不足（HTTP 429）`
    }
    return `大模型服务端错误（HTTP ${err.status ?? '未知'}）：${err.message}`
  }
  if (err instanceof Error) {
    if (hasImage && isVisionUnsupportedMessage(err.message)) {
      return VISION_UNSUPPORTED_ERROR_MESSAGE
    }
    return `连接大模型失败：${err.message}`
  }
  return '连接大模型失败，请检查网络与配置'
}

function toOpenAiMessages(messages: LlmChatMessage[]): ChatCompletionMessageParam[] {
  return messages.map((msg) => {
    if (msg.role === 'system') {
      return { role: 'system', content: flattenMessageText(msg.content) }
    }
    if (msg.role === 'assistant') {
      return { role: 'assistant', content: flattenMessageText(msg.content) }
    }
    return { role: 'user', content: msg.content }
  })
}

function isFastTierRejected(error: unknown): boolean {
  if (!(error instanceof OpenAI.APIError) || (error.status !== 400 && error.status !== 422)) return false
  const tier = error.param ? error.param === 'service_tier' : /\bservice_tier\b/i.test(error.message)
  if (!tier) return false
  const reason = (error.code ?? '') + ' ' + error.message
  return /unsupported|not supported|does not support|unknown[ _]parameter|unrecognized|invalid[ _](?:enum_)?value|not allowed|extra_forbidden/i.test(reason)
}

const MAX_CACHED_CLIENTS = 4

export class OpenAiLlmClient implements LlmClientPort {
  private readonly clientCache = new Map<string, OpenAI>()

  private getClient(config: LlmResolvedConfig): OpenAI {
    const baseURL = normalizeBaseUrl(config.baseUrl)
    const apiKey = config.apiKey || 'local-no-key'
    const cacheKey = `${baseURL}\0${apiKey}`
    const cached = this.clientCache.get(cacheKey)
    if (cached) {
      return cached
    }

    if (this.clientCache.size >= MAX_CACHED_CLIENTS) {
      const oldestKey = this.clientCache.keys().next().value
      if (oldestKey !== undefined) {
        this.clientCache.delete(oldestKey)
      }
    }

    const client = new OpenAI({
      baseURL,
      apiKey,
      maxRetries: 0
    })
    this.clientCache.set(cacheKey, client)
    return client
  }

  private async runStreamAttempt(
    client: OpenAI,
    request: LlmStreamRequest,
    reasoningParams: Record<string, unknown>,
    onDelta: (chunk: string) => void,
    onOutputEmitted: () => void,
    options: { includeUsage: boolean; useFast: boolean }
  ): Promise<string> {
    const stream = await client.chat.completions.create(
      {
        model: request.model,
        messages: toOpenAiMessages(request.messages),
        stream: true,
        ...(options.includeUsage ? { stream_options: { include_usage: true } } : {}),
        ...(options.useFast ? { service_tier: 'fast' } : {}),
        ...reasoningParams
      } as ChatCompletionCreateParamsStreaming,
      { signal: request.signal }
    )

    let fullText = ''
    for await (const chunk of stream) {
      const usage = extractLlmUsage(chunk.usage)
      if (usage) {
        request.onUsage?.(usage)
      }
      const deltaObj = chunk.choices[0]?.delta as
        | { content?: string | null; reasoning_content?: string | null; reasoning?: string | null }
        | undefined
      const reasoningDelta = deltaObj?.reasoning_content ?? deltaObj?.reasoning
      if (typeof reasoningDelta === 'string' && reasoningDelta.length > 0) {
        onOutputEmitted()
        request.onReasoningDelta?.(reasoningDelta)
      }
      const contentDelta = deltaObj?.content
      if (contentDelta) {
        onOutputEmitted()
        fullText += contentDelta
        onDelta(contentDelta)
      }
    }
    return fullText
  }

  private resolveUnsupportedRetry(
    err: unknown,
    hasReasoningEffort: boolean,
    includeUsage: boolean
  ): { dropReasoning: boolean; dropStreamOptions: boolean } | null {
    if (!(err instanceof OpenAI.APIError)) return null
    if (err.status !== 400 && err.status !== 422) return null
    const dropReasoning = hasReasoningEffort && isReasoningParamUnsupportedError(err)
    const dropStreamOptions = includeUsage && STREAM_OPTIONS_UNSUPPORTED_PATTERN.test(err.message)
    return dropReasoning || dropStreamOptions ? { dropReasoning, dropStreamOptions } : null
  }

  async streamChat(request: LlmStreamRequest, onDelta: (chunk: string) => void): Promise<string> {
    const client = this.getClient(request)
    const hasImage = requestContainsImage(request.messages)
    const options = {
      useFast: Boolean(request.openAiFastMode) && !hasImage && isOfficialOpenAiBaseUrl(request.baseUrl),
      includeUsage: true
    }
    let reasoningParams = buildReasoningParams(
      request.reasoningEffort,
      request.baseUrl,
      request.model
    )
    let emittedOutput = false
    const markEmitted = (): void => {
      emittedOutput = true
    }

    // Each retry drops an option. Never replay a stream after any output.
    for (;;) {
      request.signal?.throwIfAborted()
      try {
        return await this.runStreamAttempt(
          client, request, reasoningParams, onDelta, markEmitted, options
        )
      } catch (err) {
        if (emittedOutput) throw new Error(formatLlmError(err, hasImage))
        if (isFastTierRejected(err)) {
          if (!options.useFast) throw new Error(formatLlmError(err, hasImage))
          options.useFast = false
          continue
        }
        const retry = this.resolveUnsupportedRetry(
          err, Object.keys(reasoningParams).length > 0, options.includeUsage
        )
        if (!retry) {
          throw new Error(formatLlmError(err, hasImage))
        }
        if (retry.dropReasoning) reasoningParams = {}
        if (retry.dropStreamOptions) options.includeUsage = false
      }
    }
  }

  private async runCompleteAttempt(
    client: OpenAI,
    request: LlmCompleteRequest,
    reasoningParams: Record<string, unknown>
  ): Promise<string> {
    const response = await client.chat.completions.create(
      {
        model: request.model,
        messages: toOpenAiMessages(request.messages),
        stream: false,
        ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
        ...(request.maxTokens !== undefined ? { max_tokens: request.maxTokens } : {}),
        ...reasoningParams
      } as ChatCompletionCreateParamsNonStreaming,
      { signal: request.signal }
    )
    const usage = extractLlmUsage(response.usage)
    if (usage) {
      request.onUsage?.(usage)
    }
    return response.choices[0]?.message?.content?.trim() ?? ''
  }

  async completeChat(request: LlmCompleteRequest): Promise<string> {
    const client = this.getClient(request)
    const hasImage = requestContainsImage(request.messages)
    const reasoningParams = buildReasoningParams(
      request.reasoningEffort,
      request.baseUrl,
      request.model
    )
    try {
      return await this.runCompleteAttempt(client, request, reasoningParams)
    } catch (err) {
      if (request.reasoningEffort !== undefined && isReasoningParamUnsupportedError(err)) {
        try {
          return await this.runCompleteAttempt(client, request, {})
        } catch (retryErr) {
          throw new Error(formatLlmError(retryErr, hasImage))
        }
      }
      throw new Error(formatLlmError(err, hasImage))
    }
  }

  async warmupConnection(config: LlmResolvedConfig): Promise<void> {
    if (!config.baseUrl.trim()) return
    const client = this.getClient(config)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 2_500)
    try {
      await client.models.list({ signal: controller.signal })
    } catch {
      // Best-effort TCP/TLS keep-alive warmup; ignore auth/endpoint differences
    } finally {
      clearTimeout(timer)
    }
  }

  async testConnection(config: LlmResolvedConfig): Promise<LlmConnectionTestResult> {
    const client = this.getClient(config)
    const startedAt = Date.now()
    try {
      await client.chat.completions.create({
        model: config.model,
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 5
      })
      const latencyMs = Date.now() - startedAt
      return {
        ok: true,
        message: `连接成功（${latencyMs} ms）`,
        latencyMs
      }
    } catch (err) {
      return {
        ok: false,
        message: formatLlmError(err)
      }
    }
  }
}
