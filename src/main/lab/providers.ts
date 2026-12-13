import OpenAI from 'openai'
import type { LabReport } from '@shared/replay-lab'
import { buildReasoningParams } from '../adapters/openai-llm-client'
import type { AsrProviderPort, LlmClientPort, LlmStreamRequest } from '../core/ports'
import type { TimedTranscript } from '../../../tests/core/bailian-capture'

export const labBaseURL = 'https://dashscope.aliyuncs.com/compatible-mode/v1'

export function recordingProvider(provider: AsrProviderPort, events: TimedTranscript[]): AsrProviderPort {
  let origin = 0
  return {
    testConnection: config => provider.testConnection(config),
    async openStream(config, channel, callbacks) {
      const session = await provider.openStream(config, channel, {
        ...callbacks,
        onTranscript(event) {
          if (origin) events.push({ atMs: Math.round(performance.now() - origin), channel, event })
          callbacks.onTranscript(event)
        }
      })
      return {
        sendPcm(data) {
          origin ||= performance.now()
          session.sendPcm(data)
        },
        stop: () => session.stop()
      }
    }
  }
}

// 仅用于发起请求前的估算和未收到 usage 的流。中文按字，ASCII 按约四字符计。
function estimateTokens(text: string) {
  let units = 0
  for (const char of text) units += char.codePointAt(0)! < 128 ? 1 : 4
  return Math.ceil(units / 4)
}

export function meteredClient(
  apiKey: string, budget: { remaining: number }, report: LabReport, controller: AbortController
): LlmClientPort & { drain(): Promise<void> } {
  const sdk = new OpenAI({ baseURL: labBaseURL, apiKey, maxRetries: 0, timeout: 45000 })
  const pending = new Set<Promise<void>>()
  const metrics = report.metrics
  metrics.batchRemaining = budget.remaining
  async function request(input: LlmStreamRequest, delta: (chunk: string) => void, limit = 4096) {
    const signal = input.signal ? AbortSignal.any([controller.signal, input.signal]) : controller.signal
    signal.throwIfAborted()
    const messages = input.messages.map(({ role, content }) => {
      if (typeof content !== 'string') throw new Error('测试素材仅支持文本提问')
      return { role, content }
    })
    const reserve = messages.reduce((sum, message) => sum + 5 + estimateTokens(message.content), 3)
    while (budget.remaining <= reserve && pending.size) {
      await Promise.race(pending)
      signal.throwIfAborted()
    }
    const output = Math.min(limit, budget.remaining - reserve)
    if (output < 1) {
      const reason = new Error(`整批预算剩余 ${Math.max(0, budget.remaining)} Token，下次输入预计需要 ${reserve} Token`)
      controller.abort(reason)
      throw reason
    }
    let release!: () => void
    const settled = new Promise<void>(resolve => { release = resolve })
    pending.add(settled)
    budget.remaining -= reserve + output
    const row = input.onReasoningDelta
      ? [...report.events].reverse().find(e => e.kind === 'qa')
      : undefined
    let used: number | undefined
    let text = ''
    let reasoning = ''
    try {
      const stream = await sdk.chat.completions.create({
        model: report.config.model, messages, stream: true, max_tokens: output,
        stream_options: { include_usage: true },
        ...buildReasoningParams(input.reasoningEffort, labBaseURL, report.config.model)
      }, { signal })
      for await (const chunk of stream) {
        if (chunk.usage && Number.isSafeInteger(chunk.usage.total_tokens) && chunk.usage.total_tokens > 0) {
          used = chunk.usage.total_tokens
        }
        const part = chunk.choices[0]?.delta
        if (part && 'reasoning_content' in part && typeof part.reasoning_content === 'string') {
          reasoning += part.reasoning_content
          input.onReasoningDelta?.(part.reasoning_content)
        }
        const content = part?.content
        if (!content) continue
        text += content
        delta(content)
      }
      return text
    } catch (error) {
      if (signal.aborted) throw error
      const failure = new Error(error instanceof OpenAI.APIError
        ? `百炼请求失败（HTTP ${error.status ?? '未知'}），请检查模型、密钥与额度`
        : '百炼请求失败，请检查网络')
      controller.abort(failure)
      throw failure
    } finally {
      const charge = used ?? reserve + estimateTokens(text) + estimateTokens(reasoning)
      budget.remaining += reserve + output - charge
      metrics.batchRemaining = Math.max(0, budget.remaining)
      if (used === undefined) {
        metrics.unknownUsage++
        metrics.estimatedTokens = (metrics.estimatedTokens ?? 0) + charge
      } else {
        metrics.tokens += used
        if (row) row.tokens = used
      }
      pending.delete(settled)
      release()
    }
  }
  return {
    async drain() { await Promise.all(pending) },
    streamChat: request,
    completeChat: input => request(input, () => {}, input.maxTokens),
    async testConnection() { return { ok: false, message: '测试工作台不发送探测请求' } }
  }
}
