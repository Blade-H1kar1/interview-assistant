import OpenAI from 'openai'
import type { LlmConnectionTestResult } from '@shared/domain'
import type { LlmClientPort, LlmResolvedConfig, LlmStreamRequest } from '../core/ports'

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '')
}

function formatLlmError(err: unknown): string {
  if (err instanceof OpenAI.APIError) {
    if (err.status === 401 || err.status === 403) {
      return `认证失败（HTTP ${err.status}），请检查 API Key 是否有效`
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
    return `连接大模型失败：${err.message}`
  }
  return '连接大模型失败，请检查网络与配置'
}

export class OpenAiLlmClient implements LlmClientPort {
  private createClient(config: LlmResolvedConfig): OpenAI {
    return new OpenAI({
      baseURL: normalizeBaseUrl(config.baseUrl),
      apiKey: config.apiKey || 'local-no-key',
      maxRetries: 0
    })
  }

  async streamChat(request: LlmStreamRequest, onDelta: (chunk: string) => void): Promise<string> {
    const client = this.createClient(request)
    try {
      const stream = await client.chat.completions.create(
        {
          model: request.model,
          messages: request.messages,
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
      throw new Error(formatLlmError(err))
    }
  }

  async testConnection(config: LlmResolvedConfig): Promise<LlmConnectionTestResult> {
    const client = this.createClient(config)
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
