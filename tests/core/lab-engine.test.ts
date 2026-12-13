import { existsSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { VOICEPRINT_PCM_BYTES_PER_MS } from '@shared/domain'
import type { LabReport } from '@shared/replay-lab'
import { runReplay } from '../../src/main/lab/engine'
import { meteredClient } from '../../src/main/lab/providers'
import { SherpaOnnxVoiceprintMatcher } from '../../src/main/adapters/sherpa-voiceprint-matcher'
import { audioPath, loadScene } from '../../src/main/lab/fixtures'
import { FakeAsrProvider } from '../fakes/fake-asr-provider'
import { FakeLlmClient } from '../fakes/fake-llm-client'
import { FakeVoiceprintMatcher } from '../fakes/fake-voiceprint-matcher'

function scenario() {
  const report: LabReport = {
    id: 'test',
    date: '2026-12-13',
    source: '模拟转写',
    duration: 4000,
    offset: 5500,
    position: 0,
    status: 'running',
    events: [],
    metrics: { tokens: 0, unknownUsage: 0 },
    config: {
      capture: 'dual', mode: 'offline', scene: 1, silence: 500,
      voiceprint: false, threshold: 0.55, speakerAI: false, polish: 'off',
      model: '', budget: 1000, answer: 'standard', effort: 'low'
    }
  }
  const speech = Buffer.alloc(report.duration * VOICEPRINT_PCM_BYTES_PER_MS, Buffer.from([208, 7]))
  const fixture = {
    tracks: { system: speech, mic: Buffer.alloc(speech.length) },
    mixed: speech,
    enrollment: speech,
    events: [{
      atMs: 2000,
      channel: 'system' as 'system' | 'mic',
      event: { text: '如何避免重复下单？', startMs: 100, endMs: 2000, isFinal: true }
    }]
  }
  return { report, fixture, signal: new AbortController().signal }
}

it('已知用量按服务商结算，缺失用量释放多余预留，预算不足时不发请求', async () => {
  const { report } = scenario()
  report.config.model = 'qwen-test'
  const fetch = vi.fn(async () => new Response(
    'data: {"choices":[{"delta":{"content":"回答"}}]}\n\n' +
    (fetch.mock.calls.length === 1 ? 'data: {"choices":[],"usage":{"total_tokens":90}}\n\n' : '') +
    'data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } }
  ))
  vi.stubGlobal('fetch', fetch)
  try {
    const control = new AbortController()
    const budget = { remaining: 1000 }
    const client = meteredClient('test-only', budget, report, control)
    const ask = () => client.streamChat({
      model: 'qwen-test', apiKey: 'test-only', baseUrl: '', messages: [{ role: 'user', content: '问' }]
    }, () => {})
    expect(await ask()).toBe('回答')
    expect(budget.remaining).toBe(910)
    expect(await ask()).toBe('回答')
    expect(report.metrics).toMatchObject({ tokens: 90, unknownUsage: 1 })
    expect(budget.remaining).toBeGreaterThan(700)
    expect(report.metrics.estimatedTokens).toBe(910 - budget.remaining)
    budget.remaining = 1
    await expect(ask()).rejects.toThrow(/预算/)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(control.signal.aborted).toBe(true)
  } finally {
    vi.unstubAllGlobals()
  }
})

it('三万预算能连续处理多次缺少用量的中文短回答，不按 4096 个输出 Token 扣满', async () => {
  const { report } = scenario()
  report.config.model = 'qwen-test'
  const budget = { remaining: 30000 }
  const fetch = vi.fn(async () => new Response(
    'data: {"choices":[{"delta":{"content":"~"}}]}\n\ndata: [DONE]\n\n',
    { headers: { 'Content-Type': 'text/event-stream' } }
  ))
  vi.stubGlobal('fetch', fetch)
  try {
    const client = meteredClient('test-only', budget, report, new AbortController())
    for (let i = 0; i < 10; i++) {
      await client.streamChat({
        model: 'qwen-test', apiKey: 'test-only', baseUrl: '',
        messages: [{ role: 'user', content: '测试'.repeat(1000) }]
      }, () => {})
    }
    expect(fetch).toHaveBeenCalledTimes(10)
    expect(report.metrics.unknownUsage).toBe(10)
    expect(budget.remaining).toBeGreaterThan(0)
  } finally {
    vi.unstubAllGlobals()
  }
})

it('离线回放按完整音频时间记录提问和触发，无虚构的模型回答或延迟', async () => {
  const input = scenario()
  await runReplay(input)
  const { report } = input
  expect(report.position).toBe(report.duration)
  expect(report.events).toContainEqual(expect.objectContaining({
    kind: 'transcript', speaker: 'interviewer', text: '如何避免重复下单？', start: 5600, end: 7500
  }))
  const turn = report.events.find(event => event.kind === 'qa')
  expect(turn).toMatchObject({ status: 'done', text: '如何避免重复下单？' })
  expect(turn?.prompt).toContain('如何避免重复下单？')
  expect(turn?.waitMs).toBe(500)
  expect(turn?.firstMs).toBeUndefined()
  expect(turn?.answer).toBeUndefined()
  expect(report.events).toContainEqual(expect.objectContaining({
    kind: 'trace', stage: 'trigger', action: 'dispatch', reason: 'silence_timeout'
  }))
})

it.runIf(!!process.env.LAB_VOICEPRINT_DIR)('隔离录入合成男声，使用本机模型对单麦音频评分', async () => {
  const { report, signal } = scenario()
  const { fixture, offset, duration } = loadScene(2, 'mic')
  report.config.capture = 'mic'
  report.config.voiceprint = true
  report.offset = offset
  report.duration = duration
  const voiceprintMatcher = new SherpaOnnxVoiceprintMatcher({ modelsDir: process.env.LAB_VOICEPRINT_DIR! })
  await runReplay({ report, signal, fixture, voiceprintMatcher })
  const scores = report.events.filter(e => e.kind === 'transcript' && e.similarity != null)
  expect(scores.some(e => e.speaker === 'me')).toBe(true)
  expect(scores.some(e => e.speaker === 'interviewer')).toBe(true)
}, 30000)

it.skipIf(!existsSync(audioPath)).each(['dual', 'mic'] as const)(
  '从百炼场景回放 %s，不调用注入的收费服务',
  async (capture) => {
    const { fixture, offset, duration } = loadScene(2, capture)
    const { report, signal } = scenario()
    report.config.capture = capture
    report.offset = offset
    report.duration = duration
    const asrProvider = new FakeAsrProvider()
    const llmClient = new FakeLlmClient()
    await runReplay({ report, signal, fixture, asrProvider, llmClient })
    const transcripts = report.events.filter(event => event.kind === 'transcript')
    expect(transcripts.some(event => event.text.includes('索引'))).toBe(true)
    expect(transcripts.every(event => event.start >= offset)).toBe(true)
    if (capture === 'dual') {
      const qa = report.events.filter(event => event.kind === 'qa')
      expect(qa.length).toBeGreaterThan(0)
      expect(qa.every(event => event.waitMs != null)).toBe(true)
    }
    expect(asrProvider.openedStreams).toHaveLength(0)
    expect(llmClient.streamRequests).toHaveLength(0)
    expect(llmClient.completeRequests).toHaveLength(0)
  }
)

it('实时识别给服务端发送尾部静音，在停止后关闭分轨', async () => {
  const input = scenario()
  const provider = new FakeAsrProvider()
  input.report.config.mode = 'asr'
  input.report.duration = 40
  input.report.config.silence = 0
  await runReplay({ ...input, asrProvider: provider, asrKey: 'fake' })
  expect(provider.openedStreams).toHaveLength(2)
  for (const stream of provider.openedStreams) {
    const sent = Buffer.concat(stream.receivedChunks)
    expect(sent.length).toBeGreaterThanOrEqual(1840 * VOICEPRINT_PCM_BYTES_PER_MS)
    expect(sent.subarray(40 * VOICEPRINT_PCM_BYTES_PER_MS).some(byte => byte !== 0)).toBe(false)
    expect(stream.stopped).toBe(true)
  }
})

it('实时回放停止后不再调用 AI', async () => {
  const input = scenario()
  const controller = new AbortController()
  const llmClient = new FakeLlmClient()
  input.report.config.mode = 'ai'
  const running = runReplay({ ...input, signal: controller.signal, llmClient })
  setTimeout(() => controller.abort(), 60)
  await expect(running).rejects.toMatchObject({ name: 'AbortError' })
  expect(llmClient.streamRequests).toHaveLength(0)
  expect(input.report.position).toBeLessThan(input.report.duration)
})

it('单麦灰区合并说话人判别与文本精修，实时回答不等待后台返回', async () => {
  const input = scenario()
  const { report, fixture } = input
  Object.assign(report.config, {
    capture: 'mic', mode: 'ai', voiceprint: true, speakerAI: true, polish: 'standard'
  })
  report.duration = 2000
  fixture.events[0].channel = 'mic'
  fixture.mixed = Buffer.alloc(fixture.mixed.length, Buffer.from([244, 1])) // PCM 500，声纹相似度 0.6
  const llmClient = new FakeLlmClient()
  let finishPolish: ((result: string) => void) | undefined
  llmClient.nextCompleteHandlers.push(() => new Promise(resolve => { finishPolish = resolve }))
  llmClient.nextStreamHandlers.push(async (_, onDelta) => {
    onDelta('使用幂等键。')
    finishPolish?.('speaker: INTERVIEWER\ntext: 如何防止重复下单？')
    return '使用幂等键。'
  })
  await runReplay({ ...input, llmClient, voiceprintMatcher: new FakeVoiceprintMatcher() })
  expect(llmClient.completeRequests).toHaveLength(1)
  expect(report.events).toContainEqual(expect.objectContaining({
    kind: 'trace', stage: 'voiceprint', reason: 'uncertain',
    detail: expect.objectContaining({ needsSpeaker: true, similarity: expect.closeTo(0.6) })
  }))
  expect(report.events).toContainEqual(expect.objectContaining({
    kind: 'transcript', speaker: 'interviewer', text: '如何避免重复下单？', corrected: '如何防止重复下单？'
  }))
  expect(report.events).toContainEqual(expect.objectContaining({
    kind: 'qa', status: 'done', text: '如何避免重复下单？', answer: '使用幂等键。'
  }))
}, 10000)

it('单麦模式使用本轮声纹模板过滤我的发言', async () => {
  const input = scenario()
  input.report.config.capture = 'mic'
  input.report.config.voiceprint = true
  input.fixture.events[0].channel = 'mic'
  const voiceprintMatcher = new FakeVoiceprintMatcher()
  await runReplay({ ...input, voiceprintMatcher })
  expect(voiceprintMatcher.extractedBuffers.filter(buffer => buffer.length === 1900 * VOICEPRINT_PCM_BYTES_PER_MS))
    .toHaveLength(1)
  expect(input.report.events).toContainEqual(expect.objectContaining({
    kind: 'transcript', speaker: 'me', similarity: 1
  }))
  expect(input.report.events).toContainEqual(expect.objectContaining({
    kind: 'trace', stage: 'voiceprint', action: 'classify', reason: 'me'
  }))
  expect(input.report.events).toContainEqual(expect.objectContaining({
    kind: 'trace', stage: 'trigger', action: 'suppressed', reason: 'speaker_me'
  }))
  expect(input.report.events.some(event => event.kind === 'qa')).toBe(false)
})

it.each([
  { tailMs: 1200, value: -2000, expected: true },
  { tailMs: 1200, value: 2000, expected: false },
  { tailMs: 700, value: -2000, expected: true },
  { tailMs: 700, value: 2000, expected: false },
  { tailMs: 700, value: -2000, expected: false, prefix: '查询性能已经优化。' },
  { tailMs: 700, value: -2000, expected: false, question: '这个机制很稳定。' },
  { tailMs: 1200, value: -2000, expected: true, prefix: '我先做了查询优化', gap: 0 }
])('单麦长句只把换人追问送入触发链路 %j', async ({ tailMs, value, expected, prefix = '我先做了查询优化。', question = '那你怎么建索引？', gap = 150 }) => {
  const { report, fixture, signal } = scenario()
  Object.assign(report.config, { capture: 'mic', voiceprint: true })
  const split = 5000
  report.duration = split + tailMs
  const tail = Buffer.alloc(tailMs * 32)
  for (let i = 0; i < tail.length; i += 2) tail.writeInt16LE(value, i)
  const event = {
    text: prefix + question, isFinal: true, startMs: 0, endMs: report.duration,
    words: [
      { text: prefix, startMs: 0, endMs: split - gap },
      { text: question, startMs: split, endMs: report.duration }
    ]
  }
  const mixed = Buffer.concat([fixture.enrollment, fixture.enrollment.subarray(0, 1000 * 32), tail])
  await runReplay({
    report, signal, voiceprintMatcher: new FakeVoiceprintMatcher(),
    fixture: { ...fixture, mixed, events: [{ atMs: report.duration, channel: 'mic', event }] }
  })
  expect(report.events.filter(e => e.kind === 'transcript')).toEqual([
    expect.objectContaining({ text: event.text, speaker: 'me' })
  ])
  const questions = report.events.filter(e => e.kind === 'qa')
  expect(questions.map(q => q.text)).toEqual(expected ? [question] : [])
  if (expected && tailMs < 1000) expect(questions[0].prompt).toContain('静默停顿门控')
})
