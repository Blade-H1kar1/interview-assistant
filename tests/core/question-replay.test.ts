import { expect, it } from 'vitest'
import type { AudioChannel, CaptureMode, QaStreamEvent } from '@shared/domain'
import { createApplicationCore } from '../../src/main/core/app-core'
import { FakeAsrProvider } from '../fakes/fake-asr-provider'
import { FakeClock, FakeDesktopHost } from '../fakes/fake-desktop-host'
import { FakeLlmClient } from '../fakes/fake-llm-client'

const sentence = '通过事务保证一致性。'
const negative = '没用过Redis'
const queueQuestion = '消息队列怎么保证消息不丢失和顺序消费？'
const flush = () => new Promise<void>((resolve) => setImmediate(resolve))

type Sample =
  | { kind: 'short' | 'question' | 'greeting' | 'missing'; mode: CaptureMode; text: string }
  | { kind: 'speaker'; timing: 'early' | 'late' | 'failure'; interim: boolean }
  | { kind: 'negative'; first: AudioChannel }

const samples: Sample[] = []
for (const mode of ['mic', 'dual'] as const) {
  for (const text of ['为什么？', '然后呢？', '为什么', '然后呢']) {
    samples.push({ kind: 'short', mode, text })
  }
  for (const text of ['举个例子。', '高并发下的库存超卖。', '怎么保证数据一致性？']) {
    samples.push({ kind: 'question', mode, text })
  }
  samples.push({ kind: 'greeting', mode, text: '好的。' })
}
for (const timing of ['early', 'late', 'failure'] as const) {
  for (const interim of [false, true]) samples.push({ kind: 'speaker', timing, interim })
}
samples.push({ kind: 'negative', first: 'system' }, { kind: 'negative', first: 'mic' })
samples.push({ kind: 'missing', mode: 'mic', text: '如何设计缓存？' })

async function replay(sample: Sample) {
  const clock = new FakeClock()
  const origin = clock.now().getTime()
  const now = () => clock.now().getTime() - origin
  const asrProvider = new FakeAsrProvider()
  const llmClient = new FakeLlmClient()
  const core = createApplicationCore({
    dbPath: ':memory:',
    ports: { clock, asrProvider, llmClient, desktopHost: new FakeDesktopHost() }
  })
  const mode = 'mode' in sample ? sample.mode : sample.kind === 'speaker' ? 'mic' : 'dual'
  const question =
    'text' in sample ? sample.text : sample.kind === 'speaker' ? queueQuestion : '用过Redis吗'
  const speechEnd = sample.kind === 'speaker' ? 4800 : 1000
  const events: Array<{ at: number; event: QaStreamEvent }> = []
  const request = { at: 0, firstToken: 0 }
  let finalAt: number | undefined
  let triggerAt: number | undefined
  core.onTranscriptStreamEvent((event) => {
    if (event.type === 'final' && event.segment.text === question) finalAt = now()
  })
  core.onDesktopEvent((event) => {
    if (event.type === 'turnPhase' && event.phase === 'answering') triggerAt = now()
  })
  core.onQaStreamEvent((event) => events.push({ at: now(), event }))
  llmClient.nextStreamHandlers.push((stream, onDelta) => {
    request.at = now()
    stream.onReasoningDelta?.('思考中')
    return new Promise((resolve) => {
      clock.setTimeout(() => {
        request.firstToken = now()
        onDelta(sentence)
        resolve(sentence)
      }, 200)
    })
  })
  const emit = (channel: AudioChannel, text: string, startMs: number, endMs: number, isFinal = true) =>
    asrProvider.emitTranscript(channel, { text, startMs, endMs, isFinal })
  try {
    core.updateLlmConfig({ baseUrl: 'https://example.invalid/v1', model: 'fake', apiKey: 'fake' })
    core.updateAsrConfig({
      provider: 'dashscope',
      dashscope: { model: 'paraformer-realtime-v2', apiKey: 'fake' }
    })
    core.updateSettings({
      transcribeMyVoice: mode === 'dual',
      silenceTriggerEnabled: true,
      silenceTimeoutMs: 600,
      minTriggerCharCount: 6,
      singleMicAiSpeakerEnabled: sample.kind === 'speaker'
    })
    const { id } = core.createSession({ title: '回放', captureMode: mode })
    await core.startAudioCapture(id)
    if (sample.kind === 'speaker') {
      let release!: () => void
      llmClient.nextCompleteHandlers.push(
        () => new Promise((resolve, reject) => {
          release = () => sample.timing === 'failure' ? reject(new Error('模拟失败')) : resolve('ME')
        })
      )
      clock.advanceMs(2600)
      emit('mic', '用过', 2000, 2500)
      await flush()
      if (sample.timing === 'early') release()
      await flush()
      clock.advanceMs(900)
      if (sample.interim) emit('mic', '消息队列怎么', 2600, 3400, false)
      clock.advanceMs(1400)
      emit('mic', question, 2600, speechEnd)
      if (sample.timing !== 'early') release()
    } else if (sample.kind === 'negative') {
      const system = () => emit('system', question, 0, speechEnd)
      const mic = () => emit('mic', negative, 1500, 3000)
      clock.advanceMs(sample.first === 'system' ? 1100 : 3100)
      if (sample.first === 'system') system()
      else mic()
      clock.advanceMs(2000)
      await flush()
      if (sample.first === 'system') mic()
      else system()
    } else {
      clock.advanceMs(speechEnd + 100)
      if (sample.kind !== 'missing') emit(mode === 'dual' ? 'system' : 'mic', question, 0, speechEnd)
    }
    await flush()
    clock.advanceMs(5000)
    await flush()
    const { qaRecords, transcriptSegments } = core.getSessionDetail(id)!
    const captured = sample.kind !== 'greeting' && llmClient.streamRequests.some((stream) => {
      const prompt = stream.messages.at(-1)?.content
      if (typeof prompt !== 'string') return false
      const block = prompt.split('\n\n').find((part) => part.startsWith('【当前核心提问'))
      return block?.split('\n').slice(1).join('\n') === question
    })
    const start = events.find(({ event }) => event.type === 'start' && event.questionText === question)
    const visible = events.find(
      ({ event }) =>
        event.type === 'delta' &&
        event.requestId === start?.event.requestId &&
        event.rawAnswer === sentence
    )
    const records = qaRecords.filter((r) => r.questionText === question && r.rawAnswer === sentence)
    const timing = captured && visible && triggerAt !== undefined && finalAt !== undefined
      ? {
          final: finalAt - speechEnd,
          trigger: triggerAt - finalAt,
          prepare: request.at - triggerAt,
          model: request.firstToken - request.at,
          delta: visible.at - request.firstToken,
          total: visible.at - speechEnd
        }
      : null
    return {
      kind: sample.kind,
      duration: now(),
      captured,
      visible: Boolean(captured && visible),
      persisted: records.length,
      submitted: llmClient.streamRequests.length,
      invalid: llmClient.streamRequests.length - Number(captured),
      duplicates: Math.max(0, qaRecords.length - 1),
      lostReply: sample.kind === 'negative' && !transcriptSegments.some((s) => s.text === negative),
      background: llmClient.completeRequests.length,
      timing
    }
  } finally {
    core.close()
  }
}

function percentiles(ms: number[]) {
  ms.sort((a, b) => a - b)
  return [0.5, 0.95].map((p) => ms[Math.ceil(ms.length * p) - 1] ?? null)
}

it('replays annotated questions through the main model, visible stream and saved records', async () => {
  const rows = []
  for (const sample of samples) rows.push(await replay(sample))
  const questions = rows.filter((r) => r.kind !== 'greeting')
  const short = questions.filter((r) => r.kind === 'short')
  const timings = questions.flatMap((r) => r.timing ? [r.timing] : [])
  const invalid = rows.reduce((n, r) => n + r.invalid, 0)
  if (process.env.RECALL_REPORT) {
    console.info(JSON.stringify({
      captured: [questions.filter((r) => r.captured).length, questions.length],
      short: [short.filter((r) => r.captured).length, short.length],
      visible: [questions.filter((r) => r.visible).length, questions.length],
      persisted: questions.filter((r) => r.persisted).length,
      submitted: rows.reduce((n, r) => n + r.submitted, 0),
      noAnswer: rows.flatMap((r, i) => !r.visible && r.kind !== 'greeting' ? [i + 1] : []),
      missing: questions.filter((r) => r.kind === 'missing').length,
      invalid,
      invalidPerHour: invalid * 3600000 / rows.reduce((n, r) => n + r.duration, 0),
      duplicates: rows.reduce((n, r) => n + r.duplicates, 0),
      lostReplies: rows.filter((r) => r.lostReply).length,
      background: rows.reduce((n, r) => n + r.background, 0),
      maxMs: Math.max(...timings.map((t) => t.total)),
      p50p95Ms: Object.fromEntries(
        (['final', 'trigger', 'prepare', 'model', 'delta', 'total'] as const)
          .map((key) => [key, percentiles(timings.map((t) => t[key]))])
      )
    }))
  }
  for (const [i, row] of rows.entries()) {
    const expected = row.kind !== 'missing' && row.kind !== 'greeting'
    expect.soft(row, `sample ${i + 1}`).toMatchObject({
      captured: expected,
      visible: expected,
      persisted: Number(expected),
      lostReply: false,
      invalid: 0,
      duplicates: 0
    })
    expect.soft(Boolean(row.timing), `timing ${i + 1}`).toBe(expected)
  }
})
