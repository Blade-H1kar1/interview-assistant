import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { VOICEPRINT_PCM_BYTES_PER_MS as stride, type AudioChannel, type CaptureMode } from '@shared/domain'
import type { LabEvent } from '@shared/replay-lab'
import { readPcm, readTracks, tracePath, type TimedTranscript } from '../../../tests/core/bailian-capture'

export const LabScenarioEntrySchema = z.discriminatedUnion('kind', [
  z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    kind: z.literal('bailian'),
    scene: z.number().int().min(0).max(6)
  }),
  z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    kind: z.literal('custom'),
    audioMixPath: z.string().min(1),
    audioSystemPath: z.string().min(1).optional(),
    audioMicPath: z.string().min(1).optional(),
    enrollmentPath: z.string().min(1).optional(),
    asrCachePath: z.string().min(1).optional(),
    reference: z.array(
      z.object({
        start: z.number().min(0),
        end: z.number().min(0),
        speaker: z.enum(['interviewer', 'me']),
        text: z.string()
      })
    )
  })
])

export const LabScenarioManifestSchema = z.object({
  scenarios: z.array(LabScenarioEntrySchema).min(1)
})

export type LabScenarioEntry = z.infer<typeof LabScenarioEntrySchema>
export type LabScenarioManifest = z.infer<typeof LabScenarioManifestSchema>

export interface LabFixture {
  tracks: Record<AudioChannel, Buffer>
  mixed: Buffer
  enrollment: Buffer
  events: TimedTranscript[]
}

const mixName = '00 Java开发模拟面试完整版.wav'
export const audioPath = join('音频', '百炼', mixName)
const textPath = join('音频', '百炼', '台词与时间点.txt')

export function sceneNames() {
  if (!existsSync(textPath)) return []
  return ['Java 开发模拟面试', ...Array.from(readFileSync(textPath, 'utf8').matchAll(/^0[1-6] (.+)$/gm), m => m[1])]
}

function ms(timestamp: string) {
  const [min, sec, fraction] = timestamp.split(/[:.]/).map(Number)
  return min * 60000 + sec * 1000 + fraction
}

function scripted(reference: LabEvent[], capture: CaptureMode, offset: number): TimedTranscript[] {
  return reference.flatMap(({ start, end, speaker, text }) => {
    const channel: AudioChannel = capture === 'dual' && speaker === 'interviewer' ? 'system' : 'mic'
    return [start + 100, end - 50, end].map(time => ({
      atMs: time - offset,
      channel,
      event: {
        text: text.slice(0, Math.ceil(text.length * (time - start) / (end - start))),
        startMs: start - offset,
        endMs: time - offset,
        isFinal: time === end
      }
    }))
  }).sort((a, b) => a.atMs - b.atMs)
}

function sliceTrace(events: TimedTranscript[], offset: number, until: number) {
  return events.filter(({ event }) => event.startMs >= offset && event.startMs < until)
    .map(({ atMs, channel, event }) => ({
      atMs: atMs - offset,
      channel,
      event: {
        ...event,
        startMs: event.startMs - offset,
        endMs: event.endMs - offset,
        words: event.words?.map(w => ({ ...w, startMs: w.startMs - offset, endMs: w.endMs - offset }))
      }
    }))
}

function cachePath(capture: CaptureMode, mixed: Buffer, tracks: Record<AudioChannel, Buffer>) {
  const hash = createHash('sha256')
  if (capture === 'dual') hash.update(tracks.system).update(tracks.mic)
  else hash.update(mixed)
  return join('test-results', 'lab', `asr-${capture}-${hash.digest('hex')}.json`)
}

export function loadScene(scene: number, capture: CaptureMode) {
  const tracks = readTracks()
  const mix = readPcm(mixName)
  const all: (LabEvent & { scene: number })[] = []
  let section = 0
  for (const line of readFileSync(textPath, 'utf8').split(/\r?\n/)) {
    if (/^0[1-6] /.test(line)) section = Number(line.slice(0, 2))
    if (!/^\d\d:/.test(line)) continue
    const [range, , role, text] = line.split('  ')
    const [start, end] = range.split('–').map(ms)
    all.push({ scene: section, kind: 'reference', start, end, text, speaker: role === '女' ? 'interviewer' : 'me' })
  }
  const reference = all.filter(row => !scene || row.scene === scene)
  if (!reference.length || mix.length !== tracks.mic.length) throw new Error('请检查百炼音频和台词是否完整')
  const offset = scene ? reference[0].start - 350 : 0
  const until = scene ? reference.at(-1)!.end + 350 : mix.length / stride
  const clip = (pcm: Buffer) => pcm.subarray(offset * stride, until * stride)
  const mixed = clip(mix)
  const sliced = { system: clip(tracks.system), mic: clip(tracks.mic) }
  const cache = cachePath(capture, mixed, sliced)
  const full = scene ? cachePath(capture, mix, tracks) : cache
  const paths = capture === 'dual' ? [cache, full, tracePath(tracks)] : [cache, full]
  const saved = paths.find(path => existsSync(path))
  let events: TimedTranscript[]
  if (saved) {
    events = JSON.parse(readFileSync(saved, 'utf8'))
    if (saved !== cache && scene) events = sliceTrace(events, offset, until)
  } else {
    events = scripted(reference, capture, offset)
  }
  const sample = all.find(row => row.speaker === 'me' && row.scene !== scene && row.end - row.start > 8000)
  if (!sample) throw new Error('缺少声纹测试样本，请检查百炼台词')
  const enrollment = tracks.mic.subarray(sample.start * stride, sample.end * stride)
  const fixture: LabFixture = { tracks: sliced, mixed, events, enrollment }
  return { fixture, reference, offset, duration: until - offset, cached: !!saved, cache }
}

function stripWavHeaderIfPresent(raw: Buffer): Buffer {
  if (raw.length > 44 && raw.toString('ascii', 0, 4) === 'RIFF') {
    const dataOffset = raw.indexOf('data')
    if (dataOffset >= 0 && dataOffset + 8 <= raw.length) {
      return raw.subarray(dataOffset + 8)
    }
    return raw.subarray(44)
  }
  return raw
}

export function defaultBailianManifest(): LabScenarioManifest {
  const names = sceneNames()
  return {
    scenarios: names.map((name, index) => ({
      id: `bailian-${index}`,
      name,
      kind: 'bailian' as const,
      scene: index
    }))
  }
}

export function loadScenarioEntry(entry: LabScenarioEntry, capture: CaptureMode) {
  if (entry.kind === 'bailian') {
    return loadScene(entry.scene, capture)
  }
  const mixed = stripWavHeaderIfPresent(readFileSync(entry.audioMixPath))
  const system = entry.audioSystemPath
    ? stripWavHeaderIfPresent(readFileSync(entry.audioSystemPath))
    : mixed
  const mic = entry.audioMicPath
    ? stripWavHeaderIfPresent(readFileSync(entry.audioMicPath))
    : mixed
  const enrollment = entry.enrollmentPath
    ? stripWavHeaderIfPresent(readFileSync(entry.enrollmentPath))
    : mic.subarray(0, Math.min(mic.length, 8_000 * stride))
  const reference: LabEvent[] = entry.reference.map((row) => ({
    kind: 'reference',
    start: row.start,
    end: row.end,
    speaker: row.speaker,
    text: row.text
  }))
  const duration = Math.floor(mixed.length / stride)
  const cached = Boolean(entry.asrCachePath && existsSync(entry.asrCachePath))
  const events: TimedTranscript[] = cached
    ? (JSON.parse(readFileSync(entry.asrCachePath!, 'utf8')) as TimedTranscript[])
    : scripted(reference, capture, 0)
  const fixture: LabFixture = {
    tracks: { system, mic },
    mixed,
    enrollment,
    events
  }
  return {
    fixture,
    reference,
    offset: 0,
    duration,
    cached,
    cache: entry.asrCachePath ?? cachePath(capture, mixed, { system, mic })
  }
}
