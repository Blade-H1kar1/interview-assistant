import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { VOICEPRINT_PCM_BYTES_PER_MS as stride, type AudioChannel, type CaptureMode } from '@shared/domain'
import type { LabEvent } from '@shared/replay-lab'
import { readPcm, readTracks, tracePath, type TimedTranscript } from '../../../tests/core/bailian-capture'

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
