import { setImmediate, setTimeout as wait } from 'node:timers/promises'
import {
  DEFAULT_DASHSCOPE_ASR_MODEL,
  VOICEPRINT_PCM_BYTES_PER_MS,
  resolveDesiredAudioChannels,
  type QaStreamEvent
} from '@shared/domain'
import type { LabEvent, LabReport } from '@shared/replay-lab'
import { createApplicationCore, type ApplicationCore } from '../core/app-core'
import type { AsrProviderPort, LlmClientPort, VoiceprintMatcherPort } from '../core/ports'
import { FakeAsrProvider } from '../../../tests/fakes/fake-asr-provider'
import { FakeClock, FakeDesktopHost } from '../../../tests/fakes/fake-desktop-host'
import { FakeLlmClient } from '../../../tests/fakes/fake-llm-client'
import type { LabFixture } from './fixtures'

interface ReplayInput {
  report: LabReport
  fixture: LabFixture
  signal: AbortSignal
  voiceprintMatcher?: VoiceprintMatcherPort
  llmClient?: LlmClientPort
  asrProvider?: AsrProviderPort
  asrKey?: string
  offlineStreamMs?: number
}

function observeTranscripts(core: ApplicationCore, report: LabReport, fail: (message: string) => void, now: () => number) {
  const segments = new Map<string, LabEvent>()
  core.onTranscriptStreamEvent((event) => {
    if (event.type === 'error') return fail(event.message)
    if (event.type === 'final') {
      const { startMs, endMs, text, speaker, id } = event.segment
      const row: LabEvent = {
        kind: 'transcript', text, speaker, finalAt: now(),
        start: report.offset + startMs, end: report.offset + endMs
      }
      segments.set(id, row)
      report.events.push(row)
    }
    if (event.type === 'segmentUpdated') {
      const row = segments.get(event.segmentId)
      if (!row) return
      if (event.text) row.corrected = event.text
      if (event.speaker) row.speaker = event.speaker
    }
    if (event.type === 'segmentRemoved') {
      const row = segments.get(event.segmentId)
      if (row) report.events.splice(report.events.indexOf(row), 1)
      segments.delete(event.segmentId)
    }
  })
  return segments
}

function observeQuestions(report: LabReport, now: () => number, fail: (message: string) => void) {
  const pending = new Map<string, LabEvent>()
  function record(event: QaStreamEvent) {
    const id = event.requestId
    const time = now()
    let row = pending.get(id)
    if (!row && (event.type === 'checking' || event.type === 'start')) {
      row = { kind: 'qa', start: time, end: time, text: '判断中', trigger: '停顿自动触发' }
      report.events.push(row)
      pending.set(id, row)
    }
    if (!row) return
    row.end = time
    if (event.type === 'delta') {
      if (report.config.mode === 'ai') {
        row.firstMs ??= time - row.start
        row.answer = event.rawAnswer
      }
      return
    }
    row.status = event.type
    if (event.type === 'checking') return
    if (event.type === 'start') {
      row.text = event.questionText
      return
    }
    pending.delete(id)
    if (event.type === 'error') fail(event.message)
    if (event.type === 'done' && report.config.mode === 'ai') row.answer = event.record.rawAnswer
  }
  return { pending, record }
}

async function feedAudio(
  input: ReplayInput,
  core: ApplicationCore,
  replay: FakeAsrProvider,
  clock: FakeClock | undefined,
  origin: number,
  check: () => void
) {
  const { report, fixture, signal } = input
  const events = report.config.mode === 'asr' ? [] : fixture.events
  const channels = resolveDesiredAudioChannels(report.config.capture, true)
  let index = 0
  let time = 0
  while (time < report.duration || index < events.length) {
    check()
    const frameEnd = time < report.duration ? Math.min(time + 40, report.duration) : Infinity
    const next = Math.min(frameEnd, events[index]?.atMs ?? Infinity)
    if (!Number.isFinite(next) || next < time) throw new Error('转写事件时间无效或顺序错误')
    if (clock) clock.advanceMs(next - time)
    else await wait(origin + next - performance.now(), undefined, { signal })
    report.position = Math.min(next, report.duration)
    if (time < report.position) {
      for (const channel of channels) {
        const audio = report.config.capture === 'mic' ? fixture.mixed : fixture.tracks[channel]
        core.pushAudioPcm(channel, audio.subarray(
          time * VOICEPRINT_PCM_BYTES_PER_MS, report.position * VOICEPRINT_PCM_BYTES_PER_MS
        ))
      }
    }
    time = next
    while (events[index]?.atMs === time) {
      const { channel, event } = events[index++]
      replay.emitTranscript(channel, event)
    }
    if (clock) await core.drainVoiceprint()
    await setImmediate()
  }
  if (report.config.mode === 'asr') {
    const silence = Buffer.alloc(100 * VOICEPRINT_PCM_BYTES_PER_MS)
    for (let i = 0; i < 20; i++) {
      check()
      await wait(100, undefined, { signal })
      for (const channel of channels) core.pushAudioPcm(channel, silence)
    }
  }
}

export async function runReplay(input: ReplayInput): Promise<void> {
  const { report, fixture, signal, voiceprintMatcher } = input
  const config = report.config
  signal.throwIfAborted()
  const live = config.mode === 'asr'
  const ai = config.mode === 'ai'
  if (live && (!input.asrProvider || !input.asrKey)) throw new Error('缺少百炼语音识别配置')
  if (ai && !input.llmClient) throw new Error('缺少大模型配置')
  const replay = new FakeAsrProvider()
  const clock = config.mode === 'offline' ? new FakeClock() : undefined
  const model = ai ? input.llmClient! : new FakeLlmClient()
  let failure: Error | undefined
  const fail = (message: string) => { failure ??= new Error(message) }
  function check() {
    signal.throwIfAborted()
    if (failure) throw failure
  }
  let origin = 0
  const now = () => clock?.now().getTime() ?? performance.now()
  const time = () => report.offset + Math.round(now() - origin)
  const qa = observeQuestions(report, time, fail)
  let background = 0
  const llmClient: LlmClientPort = {
    testConnection: (config) => model.testConnection(config),
    streamChat(request, onDelta) {
      const row = qa.pending.values().next().value
      if (row && request.onReasoningDelta) {
        const prompt = request.messages.map(({ content }) => String(content)).join('\n\n')
        row.prompt = prompt
        row.text = prompt.match(/【当前核心提问[^】]*】\n([^\n]+)/)?.[1] ?? row.text
        queueMicrotask(() => {
          const final = [...report.events].reverse().find(e =>
            e.kind === 'transcript' && e.text && row.text.endsWith(e.text))
          if (final?.finalAt != null) row.waitMs = Math.max(0, row.start - final.finalAt)
        })
      }
      const response = model.streamChat(request, onDelta)
      const duration = input.offlineStreamMs
      if (!clock || !duration) return response
      return new Promise<string>(resolve => clock.setTimeout(() => resolve(response), duration))
    },
    completeChat: model.completeChat && (async (request) => {
      background++
      try {
        return await model.completeChat!(request)
      } catch (error) {
        if (!signal.aborted) {
          const at = time()
          report.events.push({
            kind: 'notice', status: 'error', start: at, end: at,
            text: request.signal?.aborted ? '转写后处理超时或取消' : '转写后处理失败',
            prompt: request.messages.map(m => String(m.content)).join('\n\n')
          })
        }
        throw error
      } finally {
        background--
      }
    })
  }
  let segments: Map<string, LabEvent>
  const core = createApplicationCore({
    dbPath: ':memory:',
    ports: {
      desktopHost: new FakeDesktopHost(), clock, llmClient,
      asrProvider: live ? input.asrProvider : replay,
      voiceprintMatcher: config.voiceprint ? voiceprintMatcher : undefined,
      onPipelineTrace: (event) => {
        const at = time()
        if (event.stage === 'voiceprint' && event.action === 'classify' && typeof event.detail?.similarity === 'number') {
          const row = segments.get(String(event.detail.segmentId))
          if (row) row.similarity = event.detail.similarity
        }
        report.events.push({
          kind: 'trace',
          start: at,
          end: at,
          text: event.text ?? `${event.stage}.${event.action}: ${event.reason}`,
          speaker: event.speaker,
          stage: event.stage,
          action: event.action,
          reason: event.reason,
          detail: event.detail
        })
      }
    }
  })
  const cancel = () => voiceprintMatcher?.reset?.()
  signal.addEventListener('abort', cancel, { once: true })
  try {
    core.updateLlmConfig({
      model: config.model || 'offline', apiKey: 'lab', baseUrl: 'https://example.invalid/v1'
    })
    core.updateAsrConfig({
      provider: 'dashscope',
      dashscope: { model: DEFAULT_DASHSCOPE_ASR_MODEL, apiKey: live ? input.asrKey : 'lab' }
    })
    core.updateSettings({
      silenceTriggerEnabled: true, silenceTimeoutMs: config.silence, transcribeMyVoice: true,
      answerMode: config.answer, fastReasoningEffort: config.effort, standardReasoningEffort: config.effort,
      singleMicAiSpeakerEnabled: ai && config.speakerAI,
      transcriptPolishLevel: ai ? config.polish : 'off'
    })
    if (config.voiceprint) {
      await core.enrollVoiceprint(fixture.enrollment)
      core.updateVoiceprintThreshold(config.threshold)
    }
    const { id } = core.createSession({ title: '测试工作台', captureMode: config.capture })
    segments = observeTranscripts(core, report, fail, time)
    core.onQaStreamEvent(qa.record)
    await core.startAudioCapture(id)
    origin = now()
    await feedAudio(input, core, replay, clock, origin, check)
    await core.drainVoiceprint()
    if (clock) clock.advanceMs(3000)
    else await wait(config.silence + (live ? 1000 : 100), undefined, { signal })
    await setImmediate()
    await core.drainVoiceprint()
    while (qa.pending.size || background) {
      check()
      if (clock) {
        clock.advanceMs(40)
        await setImmediate()
      } else await wait(40, undefined, { signal })
    }
    check()
  } finally {
    signal.removeEventListener('abort', cancel)
    core.close()
  }
}
