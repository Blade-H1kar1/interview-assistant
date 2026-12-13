import { mkdirSync, writeFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { expect, it } from 'vitest'
import {
  DEFAULT_DASHSCOPE_ASR_MODEL,
  VOICEPRINT_PCM_BYTES_PER_MS,
  type AudioChannel
} from '@shared/domain'
import { DashscopeAsrAdapter } from '../../src/main/adapters/dashscope-asr-adapter'
import type { AsrStreamSession } from '../../src/main/core/ports'
import { readTracks, tracePath, type TimedTranscript } from './bailian-capture'

it.runIf(process.env.BAILIAN_RECORD === '1')('录制百炼双路实时转写事件', async () => {
  const apiKey = process.env.DASHSCOPE_API_KEY
  if (!apiKey) throw new Error('需要 DASHSCOPE_API_KEY')
  const tracks = readTracks()
  const events: TimedTranscript[] = []
  const sessions = new Map<AudioChannel, AsrStreamSession>()
  const adapter = new DashscopeAsrAdapter({ keepaliveIntervalMs: 0 })
  let failure: string | undefined
  let start = 0
  try {
    for (const channel of ['system', 'mic'] as const) {
      const session = await adapter.openStream(
        {
          provider: 'dashscope',
          dashscope: { apiKey, model: DEFAULT_DASHSCOPE_ASR_MODEL, vocabularyId: '' },
          tencent: { appId: '', secretId: '', secretKey: '', engineModelType: '' },
          hotwords: []
        },
        channel,
        {
          onTranscript(event) {
            events.push({ atMs: Math.round(performance.now() - start), channel, event })
          },
          onError(message) {
            failure = message
          },
          onClose(reason) {
            failure = reason || '连接提前关闭'
          }
        }
      )
      sessions.set(channel, session)
    }
    start = performance.now()
    const frameBytes = 100 * VOICEPRINT_PCM_BYTES_PER_MS
    for (let offset = 0; offset < tracks.system.length; offset += frameBytes) {
      await wait(start + offset / VOICEPRINT_PCM_BYTES_PER_MS - performance.now())
      if (failure) throw new Error(failure)
      for (const [channel, session] of sessions) {
        session.sendPcm(tracks[channel].subarray(offset, offset + frameBytes))
      }
    }
    await wait(2000)
    if (failure) throw new Error(failure)
  } finally {
    await Promise.all([...sessions.values()].map((session) => session.stop()))
  }
  for (const channel of sessions.keys()) {
    const finals = events.filter((e) => e.channel === channel && e.event.isFinal && e.event.text)
    expect(finals.length).toBeGreaterThan(0)
    console.log(channel, finals.length, '条定稿')
  }
  mkdirSync('test-results', { recursive: true })
  writeFileSync(tracePath(tracks), JSON.stringify(events))
}, 260_000)
