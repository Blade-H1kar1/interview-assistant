import { readFileSync, writeFileSync } from 'node:fs'
import { setImmediate, setTimeout as wait } from 'node:timers/promises'
import OpenAI from 'openai'
import { expect, it } from 'vitest'
import { DEFAULT_DASHSCOPE_ASR_MODEL, type QaStreamEvent } from '@shared/domain'
import { buildReasoningParams } from '../../src/main/adapters/openai-llm-client'
import { createApplicationCore } from '../../src/main/core/app-core'
import type { LlmClientPort, LlmResolvedConfig } from '../../src/main/core/ports'
import { FakeAsrProvider } from '../fakes/fake-asr-provider'
import { FakeClock, FakeDesktopHost } from '../fakes/fake-desktop-host'
import { readTracks, tracePath, type TimedTranscript } from './bailian-capture'

type Turn = {
  startedMs: number
  question: string
  finalToRequestMs?: number
  status: 'pending' | 'done' | 'aborted' | 'skipped' | 'error'
  firstTextMs?: number
  elapsedMs?: number
  answer?: string
  tokens?: { input: number; output: number }
}

const mode = process.env.BAILIAN_LLM

function summarize(rows: Turn[]) {
  const received = rows.flatMap(row => row.tokens ?? [])
  const firstText = rows.flatMap(row => row.firstTextMs ?? []).sort((a, b) => a - b)
  return {
    requests: rows.length,
    answered: rows.filter(row => row.status === 'done').length,
    skipped: rows.filter(row => row.status === 'skipped').length,
    aborted: rows.filter(row => row.status === 'aborted').length,
    abortedBeforeText: rows.filter(row => row.status === 'aborted' && row.firstTextMs == null).length,
    errors: rows.filter(row => row.status === 'error').length,
    firstTextSamples: firstText.length,
    firstTextP50Ms: firstText[Math.ceil(firstText.length / 2) - 1] ?? null,
    reportedInputTokens: received.reduce((sum, usage) => sum + usage.input, 0),
    reportedOutputTokens: received.reduce((sum, usage) => sum + usage.output, 0),
    missingUsage: rows.length - received.length
  }
}

function alignRequests(rows: Turn[], events: TimedTranscript[], fromMs: number) {
  const finals = events.filter(e => e.channel === 'system' && e.event.isFinal && e.atMs >= fromMs)
  for (const row of rows) {
    const matches = finals.filter(e => e.event.text === row.question)
    if (row.question && matches.length === 1) {
      row.finalToRequestMs = row.startedMs + fromMs - matches[0].atMs
    }
  }
}

it.runIf(mode === 'fast' || mode === 'realtime')('百炼实录触发真实 AI 回答', async () => {
  const trace = tracePath(readTracks())
  const events: TimedTranscript[] = JSON.parse(readFileSync(trace, 'utf8'))
  const fromMs = Number(process.env.BAILIAN_FROM_MS ?? 0)
  if (!Number.isSafeInteger(fromMs) || fromMs < 0 || fromMs >= events.at(-1)!.atMs) {
    throw new Error('BAILIAN_FROM_MS 超出录制范围')
  }
  const { llm }: { llm: LlmResolvedConfig } = JSON.parse(
    readFileSync('share-secrets.local.json', 'utf8')
  )
  const baseURL = 'https://dashscope.aliyuncs.com/compatible-mode/v1'
  if (!llm.apiKey || !llm.model || llm.baseUrl.replace(/\/+$/, '') !== baseURL) {
    throw new Error('需要本地百炼北京兼容接口的模型及密钥')
  }
  const sdk = new OpenAI({ baseURL, apiKey: llm.apiKey, maxRetries: 0, timeout: 45000 })
  const clock = mode === 'fast' ? new FakeClock() : undefined
  const now = () => clock ? clock.now().getTime() : performance.now()
  const turns = new Map<string, Turn>()
  const asrProvider = new FakeAsrProvider()
  let origin = 0
  let failure: Error | undefined
  let active: Turn | undefined
  const llmClient: LlmClientPort = {
    async testConnection() { throw new Error('回放无需连接预检') },
    async streamChat(request, onDelta) {
      const turn = active
      if (!turn) throw new Error('未收到答题事件')
      const prompt = request.messages.at(-1)?.content
      if (typeof prompt === 'string') {
        turn.question = prompt.match(/【当前核心提问[^】]*】\n([^\n]+)/)?.[1] ?? ''
      }
      const stream = await sdk.chat.completions.create({
        model: request.model,
        messages: request.messages.map(({ role, content }) => {
          if (typeof content !== 'string') throw new Error('回放仅支持文本问题')
          return { role, content }
        }),
        ...buildReasoningParams(request.reasoningEffort, request.baseUrl, request.model),
        stream: true,
        stream_options: { include_usage: true }
      }, { signal: request.signal })
      let text = ''
      for await (const chunk of stream) {
        if (chunk.usage) {
          turn.tokens = { input: chunk.usage.prompt_tokens, output: chunk.usage.completion_tokens }
        }
        const delta = chunk.choices[0]?.delta.content
        if (delta) {
          text += delta
          onDelta(delta)
        }
      }
      return text
    }
  }
  const core = createApplicationCore({
    dbPath: ':memory:',
    ports: { clock, asrProvider, llmClient, desktopHost: new FakeDesktopHost() }
  })
  const started = new Map<string, number>()
  function record(event: QaStreamEvent) {
    const id = event.requestId
    if (!turns.has(id) && (event.type === 'checking' || event.type === 'start')) {
      active = { startedMs: Math.round(now() - origin), status: 'pending', question: '' }
      turns.set(id, active)
      started.set(id, performance.now())
    }
    const turn = turns.get(id)
    if (!turn) throw new Error('缺失请求起点')
    const elapsed = Math.round(performance.now() - started.get(id)!)
    if (event.type === 'checking') return
    if (event.type === 'start') {
      turn.question = event.questionText
      return
    }
    if (event.type === 'delta') {
      turn.firstTextMs ??= elapsed
      turn.answer = event.rawAnswer
      return
    }
    turn.status = event.type
    turn.elapsedMs = elapsed
    if (event.type === 'done') turn.answer = event.record.rawAnswer
    if (event.type === 'error') failure = new Error(event.message)
    if (turn === active) active = undefined
  }
  async function drain() {
    while (active) await wait(20)
    await setImmediate()
    if (failure) throw failure
  }
  try {
    core.updateLlmConfig({ baseUrl: llm.baseUrl, model: llm.model, apiKey: llm.apiKey })
    core.updateAsrConfig({
      provider: 'dashscope',
      dashscope: { model: DEFAULT_DASHSCOPE_ASR_MODEL, apiKey: 'offline' }
    })
    core.updateSettings({ transcribeMyVoice: true, silenceTriggerEnabled: true, silenceTimeoutMs: 500 })
    const { id } = core.createSession({ title: '百炼 AI 回放', captureMode: 'dual' })
    core.onQaStreamEvent(record)
    await core.startAudioCapture(id)
    origin = now()
    for (const { atMs, channel, event } of events) {
      if (atMs < fromMs) continue
      const delay = atMs - fromMs - (now() - origin)
      if (clock) {
        clock.advanceMs(delay)
        await drain()
      } else if (delay > 0) await wait(delay)
      if (failure) throw failure
      asrProvider.emitTranscript(channel, event)
      if (clock) await drain()
    }
    if (clock) clock.advanceMs(3000)
    else await wait(3000)
    await drain()
    const rows = [...turns.values()]
    expect(rows.some(row => row.status === 'done' && row.answer?.trim())).toBe(true)
    expect(rows.some(row => row.question.includes('两次请求带的是同一个业务流水号'))).toBe(false)
    expect(rows.every(row => row.status !== 'pending')).toBe(true)
    expect(rows.find(row => row.question.includes('今天就聊到这里'))?.status).toBe('skipped')
  } finally {
    core.close()
    const rows = [...turns.values()]
    alignRequests(rows, events, fromMs)
    const report = { mode, model: llm.model, trace, fromMs, summary: summarize(rows), turns: rows }
    writeFileSync(`test-results/bailian-llm-${mode}.json`, JSON.stringify(report, null, 2))
    console.log(mode, llm.model, report.summary)
  }
}, 900_000)
