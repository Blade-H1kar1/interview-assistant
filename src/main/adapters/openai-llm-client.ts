import OpenAI from 'openai'
import type { Stream } from 'openai/core/streaming'
import type {
  ChatCompletion,
  ChatCompletionChunk,
  ChatCompletionCreateParamsNonStreaming,
  ChatCompletionCreateParamsStreaming,
  ChatCompletionMessageParam
} from 'openai/resources/chat/completions'
import type { LlmConnectionTestResult, ReasoningEffort } from '@shared/domain'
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

type ChatBody = (ChatCompletionCreateParamsStreaming | ChatCompletionCreateParamsNonStreaming) & {
  thinking?: unknown
  enable_thinking?: boolean
  thinking_budget?: number
}

const PARAMETER_ERROR =
  /unsupported|not supported|does not support|unknown[ _](?:parameter|field|argument)|unrecognized|not permitted|not allowed|extra_forbidden|不支持/i
const OPTIONAL_FIELD =
  /\b(max_completion_tokens|max_tokens|temperature|reasoning_effort|enable_thinking|thinking_budget|thinking|stream_options|include_usage)\b/i

function rejectedField(error: unknown): string | undefined {
  if (!(error instanceof OpenAI.APIError) || (error.status !== 400 && error.status !== 422)) return
  const code = error.code ?? ''
  const field =
    (typeof error.param === 'string' && error.param) || error.message.match(OPTIONAL_FIELD)?.[1]
  const name = field?.split('.')[0].toLowerCase()
  if (
    name === 'max_completion_tokens' &&
    /(?:invalid|unsupported)[ _]value|out_of_range/i.test(code + ' ' + error.message)
  ) {
    return
  }
  if (PARAMETER_ERROR.test(code) || PARAMETER_ERROR.test(error.message)) return name
  if (name !== 'temperature' && name !== 'reasoning_effort') return
  if (/invalid_value|invalid_enum_value/.test(code) || /supported values|only the default/i.test(error.message)) {
    return name
  }
}

// Each retry removes a rejected option or changes the token key once. Never drop the limit.
function adjustChatBody(body: ChatBody, error: unknown): boolean {
  const field = rejectedField(error)
  if (field === 'max_completion_tokens' && body.max_completion_tokens != null) {
    body.max_tokens = body.max_completion_tokens
    delete body.max_completion_tokens
    return true
  }
  if ((field === 'stream_options' || field === 'include_usage') && body.stream_options) {
    delete body.stream_options
    return true
  }
  switch (field) {
    case 'temperature':
    case 'reasoning_effort':
    case 'thinking':
    case 'thinking_budget':
    case 'enable_thinking':
      if (!Object.hasOwn(body, field)) return false
      delete body[field]
      if (field === 'enable_thinking') delete body.thinking_budget
      return true
    default:
      return false
  }
}

export function createCompatibleChat(
  client: OpenAI,
  params: ChatCompletionCreateParamsStreaming,
  signal?: AbortSignal
): Promise<Stream<ChatCompletionChunk>>
export function createCompatibleChat(
  client: OpenAI,
  params: ChatCompletionCreateParamsNonStreaming,
  signal?: AbortSignal
): Promise<ChatCompletion>
export async function createCompatibleChat(
  client: OpenAI,
  params: ChatBody,
  signal?: AbortSignal
): Promise<Stream<ChatCompletionChunk> | ChatCompletion> {
  const body = { ...params }
  // Retry only request creation. Once a stream opens, never replay any portion of it.
  for (;;) {
    signal?.throwIfAborted()
    try {
      return await client.chat.completions.create(body, { signal })
    } catch (error) {
      if (!adjustChatBody(body, error)) throw error
    }
  }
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

  async streamChat(request: LlmStreamRequest, onDelta: (chunk: string) => void): Promise<string> {
    const client = this.getClient(request)
    try {
      const stream = await createCompatibleChat(client, {
        model: request.model,
        messages: toOpenAiMessages(request.messages),
        stream: true,
        stream_options: { include_usage: true },
        ...buildReasoningParams(request.reasoningEffort, request.baseUrl, request.model)
      }, request.signal)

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
          request.onReasoningDelta?.(reasoningDelta)
        }
        const contentDelta = deltaObj?.content
        if (contentDelta) {
          fullText += contentDelta
          onDelta(contentDelta)
        }
      }
      return fullText
    } catch (err) {
      throw new Error(formatLlmError(err, requestContainsImage(request.messages)))
    }
  }

  async completeChat(request: LlmCompleteRequest): Promise<string> {
    const client = this.getClient(request)
    try {
      const response = await createCompatibleChat(client, {
        model: request.model,
        messages: toOpenAiMessages(request.messages),
        stream: false,
        ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
        ...(request.maxTokens !== undefined ? { max_completion_tokens: request.maxTokens } : {}),
        ...buildReasoningParams(request.reasoningEffort, request.baseUrl, request.model)
      }, request.signal)
      const usage = extractLlmUsage(response.usage)
      if (usage) request.onUsage?.(usage)
      return response.choices[0]?.message?.content?.trim() ?? ''
    } catch (err) {
      throw new Error(formatLlmError(err, requestContainsImage(request.messages)))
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
      await createCompatibleChat(client, {
        model: config.model,
        messages: [{ role: 'user', content: 'ping' }],
        max_completion_tokens: 5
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
