import OpenAI from 'openai'
import type { LabReport } from '@shared/replay-lab'
import { buildReasoningParams, createCompatibleChat, extractLlmUsage } from '../adapters/openai-llm-client'
import type { AsrProviderPort, LlmClientPort, LlmStreamRequest, LlmUsage } from '../core/ports'
import type { TimedTranscript } from '../../../tests/core/bailian-capture'

export const labBaseURL = 'https://dashscope.aliyuncs.com/compatible-mode/v1'

interface ModelPricePerMillionCny {
  input: number
  cachedInput: number
  output: number
}

// Reference DashScope CNY prices per 1M tokens (used for comparable cost estimation)
const MODEL_PRICING_CNY: Array<{ match: RegExp; price: ModelPricePerMillionCny }> = [
  { match: /^qwen3\.7-plus|^qwen-plus/i, price: { input: 0.8, cachedInput: 0.16, output: 2.0 } },
  { match: /^qwen3\.5-flash|^qwen-flash|^qwen-turbo/i, price: { input: 0.3, cachedInput: 0.06, output: 0.6 } },
  { match: /^qwen3-max|^qwen-max/i, price: { input: 2.4, cachedInput: 0.48, output: 9.6 } },
  { match: /^deepseek-chat/i, price: { input: 2.0, cachedInput: 0.2, output: 3.0 } }
]

export function estimateUsageCostCny(model: string, usage: LlmUsage): number | undefined {
  const entry = MODEL_PRICING_CNY.find((item) => item.match.test(model.trim()))
  if (!entry) return undefined
  const uncachedPrompt = Math.max(0, usage.promptTokens - usage.cachedPromptTokens)
  return (
    (uncachedPrompt * entry.price.input +
      usage.cachedPromptTokens * entry.price.cachedInput +
      usage.completionTokens * entry.price.output) /
    1_000_000
  )
}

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

function recordUsageMetrics(
  report: LabReport,
  requestModel: string,
  usage: LlmUsage,
  row?: LabReport['events'][number]
): void {
  const metrics = report.metrics
  metrics.tokens += usage.totalTokens
  metrics.promptTokens = (metrics.promptTokens ?? 0) + usage.promptTokens
  metrics.cachedPromptTokens = (metrics.cachedPromptTokens ?? 0) + usage.cachedPromptTokens
  metrics.completionTokens = (metrics.completionTokens ?? 0) + usage.completionTokens
  if (metrics.promptTokens > 0) {
    metrics.cacheHitRate = metrics.cachedPromptTokens / metrics.promptTokens
  }
  if (row) row.tokens = usage.totalTokens
  const reqCost = estimateUsageCostCny(requestModel, usage)
  if (reqCost === undefined) return
  metrics.estimatedCostCny = (metrics.estimatedCostCny ?? 0) + reqCost
  if (report.duration > 0) {
    metrics.estimatedHourlyCostCny = (metrics.estimatedCostCny * 3_600_000) / report.duration
  }
}

export function meteredClient(
  apiKey: string, budget: { remaining: number }, report: LabReport, controller: AbortController
): LlmClientPort & { drain(): Promise<void> } {
  const sdk = new OpenAI({ baseURL: labBaseURL, apiKey, maxRetries: 0, timeout: 45000 })
  const pending = new Set<Promise<void>>()
  const metrics = report.metrics
  metrics.batchRemaining = budget.remaining
  async function request(
    input: LlmStreamRequest & { temperature?: number },
    delta: (chunk: string) => void,
    limit = 4096
  ) {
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
    let usage: LlmUsage | null = null
    let text = ''
    let reasoning = ''
    const requestModel = input.model?.trim() || report.config.model
    try {
      const stream = await createCompatibleChat(sdk, {
        model: requestModel, messages, stream: true, max_completion_tokens: output,
        ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
        stream_options: { include_usage: true },
        ...buildReasoningParams(input.reasoningEffort, labBaseURL, requestModel)
      }, signal)
      for await (const chunk of stream) {
        const extracted = extractLlmUsage(chunk.usage)
        if (extracted) {
          usage = extracted
          input.onUsage?.(extracted)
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
      const used = usage?.totalTokens
      const charge = used ?? reserve + estimateTokens(text) + estimateTokens(reasoning)
      budget.remaining += reserve + output - charge
      metrics.batchRemaining = Math.max(0, budget.remaining)
      if (!usage) {
        metrics.unknownUsage++
        metrics.estimatedTokens = (metrics.estimatedTokens ?? 0) + charge
      } else {
        recordUsageMetrics(report, requestModel, usage, row)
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
