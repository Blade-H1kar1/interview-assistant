import { existsSync, readFileSync } from 'node:fs'
import { setImmediate } from 'node:timers/promises'
import { expect, it } from 'vitest'
import {
  DEFAULT_DASHSCOPE_ASR_MODEL,
  VOICEPRINT_PCM_BYTES_PER_MS,
  type AudioChannel
} from '@shared/domain'
import { createApplicationCore } from '../../src/main/core/app-core'
import { computePcmRms } from '../../src/main/core/echo-gate'
import { FakeAsrProvider } from '../fakes/fake-asr-provider'
import { FakeClock, FakeDesktopHost } from '../fakes/fake-desktop-host'
import { FakeLlmClient } from '../fakes/fake-llm-client'
import { readTracks, tracePath, type TimedTranscript } from './bailian-capture'

type Tracks = Record<AudioChannel, Buffer>
const bytesPerMs = VOICEPRINT_PCM_BYTES_PER_MS

function timestamp(value: string): number {
  const [minutes, seconds, ms] = value.split(/[:.]/).map(Number)
  return minutes * 60000 + seconds * 1000 + ms
}

function scriptedEvents(tracks: Tracks): TimedTranscript[] {
  const events: TimedTranscript[] = []
  const script = readFileSync('音频/百炼/台词与时间点.txt', 'utf8')
  for (const line of script.split(/\r?\n/).filter((line) => /^\d\d:/.test(line))) {
    const [range, , role, text] = line.split('  ')
    const [startMs, endMs] = range.split('–').map(timestamp)
    expect(['男', '女']).toContain(role)
    const channel = role === '女' ? 'system' : 'mic'
    const speech = tracks[channel].subarray(startMs * bytesPerMs, endMs * bytesPerMs)
    expect(speech.length).toBe((endMs - startMs) * bytesPerMs)
    expect(computePcmRms(speech), line).toBeGreaterThan(0)
    for (const atMs of [startMs + 100, endMs - 50, endMs]) {
      const isFinal = atMs === endMs
      const prefix = text.slice(0, Math.ceil(text.length * (atMs - startMs) / (endMs - startMs)))
      events.push({ atMs, channel, event: { text: prefix, startMs, endMs: atMs, isFinal } })
    }
  }
  expect(events.filter((item) => item.event.isFinal)).toHaveLength(39)
  return events.sort((a, b) => a.atMs - b.atMs)
}

async function replay(tracks: Tracks, events: TimedTranscript[], silenceTimeoutMs: number) {
  const clock = new FakeClock()
  const asrProvider = new FakeAsrProvider()
  const core = createApplicationCore({
    dbPath: ':memory:',
    ports: { clock, asrProvider, desktopHost: new FakeDesktopHost(), llmClient: new FakeLlmClient() }
  })
  try {
    core.updateLlmConfig({ baseUrl: 'https://example.invalid/v1', model: 'fake', apiKey: 'fake' })
    core.updateAsrConfig({
      provider: 'dashscope',
      dashscope: { model: DEFAULT_DASHSCOPE_ASR_MODEL, apiKey: 'fake' }
    })
    core.updateSettings({ transcribeMyVoice: true, silenceTriggerEnabled: true, silenceTimeoutMs })
    const { id } = core.createSession({ title: '百炼双路回放', captureMode: 'dual' })
    await core.startAudioCapture(id)
    const origin = clock.now().getTime()
    const starts: number[] = []
    core.onQaStreamEvent((event) => {
      if (event.type === 'start') {
        starts.push(clock.now().getTime() - origin)
      }
    })
    let now = 0
    let cursor = 0
    const duration = Math.ceil(tracks.system.length / bytesPerMs)
    while (now < duration || cursor < events.length) {
      const nextFrame = now < duration ? Math.min(now + 40, duration) : Infinity
      const next = Math.min(nextFrame, events[cursor]?.atMs ?? Infinity)
      if (!Number.isSafeInteger(next) || next < now) throw new Error('转写事件时间无效或顺序错误')
      clock.advanceMs(next - now)
      if (now < duration && now < next) {
        for (const channel of ['system', 'mic'] as const) {
          core.pushAudioPcm(channel, tracks[channel].subarray(now * bytesPerMs, next * bytesPerMs))
        }
      }
      now = next
      while (events[cursor]?.atMs === now) {
        const { channel, event } = events[cursor++]
        asrProvider.emitTranscript(channel, event)
      }
      await setImmediate()
    }
    clock.advanceMs(3000)
    await setImmediate()
    for (const channel of ['system', 'mic'] as const) {
      const chunks = asrProvider.getActiveStream(channel)!.receivedChunks
      expect(chunks.reduce((sum, chunk) => sum + chunk.length, 0)).toBe(tracks[channel].length)
    }
    const { transcriptSegments, qaRecords } = core.getSessionDetail(id)!
    const questions = qaRecords.map((record) => record.questionText)
    const gaps = timeline.flatMap(({ channel, event }, index) => {
      const next = timeline[index + 1]
      if (channel !== 'system' || next?.channel !== 'system') return []
      const inGap = starts.some((atMs) => atMs >= event.endMs && atMs < next.event.startMs)
      return inGap ? [next.event.startMs - event.endMs] : []
    })
    console.log(
      `${silenceTimeoutMs} ms，触发 ${starts.length} 次，面试官两句之间触发的间隔（ms）${gaps.join('、') || '无'}`
    )
    return { transcriptSegments, gaps, questions }
  } finally {
    core.close()
  }
}

const tracks = existsSync('音频/百炼') ? readTracks() : undefined
const script = tracks ? scriptedEvents(tracks) : []
const timeline = script.filter(({ event }) => event.isFinal)
const trace = tracks && tracePath(tracks)
const thresholds = [200, 500, 1000]

it.skipIf(!tracks).each(thresholds)(
  '百炼 Java 面试双路 PCM + 模拟转写，停顿 %i ms',
  async (silenceTimeoutMs) => {
    const { transcriptSegments, questions, gaps } = await replay(tracks!, script, silenceTimeoutMs)
    expect(gaps.includes(250)).toBe(silenceTimeoutMs === 200)
    expect(gaps.includes(800)).toBe(silenceTimeoutMs < 800)
    expect(gaps).toContain(1500)
    expect(transcriptSegments).toHaveLength(39)
    expect(new Set(questions).size).toBe(questions.length)
    expect(questions).toEqual(
      expect.arrayContaining([
        '那你是怎么定位慢查询的？',
        '如果订单刚提交，服务就重启了，这条通知会不会丢？',
        'volatile 能保证计数器自增是原子操作吗？'
      ])
    )
    for (const { channel, event } of timeline) {
      if (channel === 'mic') expect(questions.join('\n')).not.toContain(event.text)
    }
  }
)

it.skipIf(!trace || !existsSync(trace)).each(thresholds)(
  '百炼 Java 面试双路 PCM + 实际转写回放，停顿 %i ms',
  async (silenceTimeoutMs) => {
    const events: TimedTranscript[] = JSON.parse(readFileSync(trace!, 'utf8'))
    const { questions, transcriptSegments } = await replay(tracks!, events, silenceTimeoutMs)
    const finals = events.filter(({ event }) => event.isFinal && event.text)
    const me = finals.filter(({ channel }) => channel === 'mic')
    expect(me.some(({ event }) => event.text.includes('流水号'))).toBe(true)
    expect(transcriptSegments.some((segment) => segment.text.includes('流水号'))).toBe(true)
    const asked = questions.join('\n')
    expect(asked).toContain('慢查询')
    expect(asked).toContain('索引')
    expect(asked).toContain('服务就重启')
    expect(asked).toContain('自增')
    expect(asked).not.toContain('流水号')
    for (const { event } of me) {
      expect(questions).not.toContain(event.text)
    }
  }
)
