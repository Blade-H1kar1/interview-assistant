import OpenAI from 'openai'
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions'
import type { LlmConnectionTestResult } from '@shared/domain'
import type {
  LlmChatMessage,
  LlmClientPort,
  LlmCompleteRequest,
  LlmResolvedConfig,
  LlmStreamRequest
} from '../core/ports'

const VISION_UNSUPPORTED_ERROR_MESSAGE =
  '当前配置的模型不支持图片输入，请更换支持视觉的多模态模型（如 GPT-4o、Qwen-VL 等），或继续使用语音与文字提问'

const VISION_UNSUPPORTED_PATTERNS = [
  /image_url/i,
  /multimodal/i,
  /vision/i,
  /does not support image/i,
  /not support(?:ed)?.*image/i,
  /image.*not support/i,
  /invalid.*content.*type/i,
  /unknown variant.*image/i,
  /untagged enum/i,
  /deserialize.*content/i,
  /content must be a string/i,
  /expected.*string.*content/i,
  /不支持图片/,
  /不支持多模态/,
  /不支持视觉/
]

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '')
}

function requestContainsImage(messages: LlmChatMessage[]): boolean {
  return messages.some(
    (msg) => Array.isArray(msg.content) && msg.content.some((part) => part.type === 'image_url')
  )
}

function isVisionUnsupportedMessage(message: string): boolean {
  return VISION_UNSUPPORTED_PATTERNS.some((pattern) => pattern.test(message))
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
    const hasImage = requestContainsImage(request.messages)
    try {
      const stream = await client.chat.completions.create(
        {
          model: request.model,
          messages: toOpenAiMessages(request.messages),
          stream: true
        },
        { signal: request.signal }
      )

      let fullText = ''
      for await (const chunk of stream) {
        const delta = chunk.choices[0]?.delta?.content
        if (delta) {
          fullText += delta
          onDelta(delta)
        }
      }
      return fullText
    } catch (err) {
      throw new Error(formatLlmError(err, hasImage))
    }
  }

  async completeChat(request: LlmCompleteRequest): Promise<string> {
    const client = this.getClient(request)
    try {
      const response = await client.chat.completions.create(
        {
          model: request.model,
          messages: toOpenAiMessages(request.messages),
          stream: false,
          ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
          ...(request.maxTokens !== undefined ? { max_tokens: request.maxTokens } : {})
        },
        { signal: request.signal }
      )
      return response.choices[0]?.message?.content?.trim() ?? ''
    } catch (err) {
      throw new Error(formatLlmError(err))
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
