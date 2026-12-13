import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AudioChannel } from '@shared/domain'
import type { AsrTranscriptCallbackEvent } from '../../src/main/core/ports'

export interface TimedTranscript {
  atMs: number
  channel: AudioChannel
  event: AsrTranscriptCallbackEvent
}

export function tracePath(tracks: Record<AudioChannel, Buffer>): string {
  const hash = createHash('sha256').update(tracks.system).update(tracks.mic).digest('hex')
  return join('test-results', `bailian-${hash}.json`)
}

export function readTracks(): Record<AudioChannel, Buffer> {
  const system = readPcm('分轨 A 面试官女声.wav')
  const mic = readPcm('分轨 B 候选人男声.wav')
  if (system.length !== mic.length) throw new Error('百炼双路音频长度不一致')
  return { system, mic }
}

export function readPcm(filename: string): Buffer {
  const wav = readFileSync(join('音频', '百炼', filename))
  if (
    wav.toString('ascii', 0, 4) !== 'RIFF' ||
    wav.toString('ascii', 8, 16) !== 'WAVEfmt ' ||
    wav.readUInt32LE(16) !== 16 ||
    wav.readUInt16LE(20) !== 1 ||
    wav.readUInt16LE(22) !== 1 ||
    wav.readUInt32LE(24) !== 16000 ||
    wav.readUInt16LE(34) !== 16 ||
    wav.toString('ascii', 36, 40) !== 'data' ||
    wav.readUInt32LE(40) !== wav.length - 44 ||
    wav.length <= 44 ||
    wav.length % 2 !== 0
  ) {
    throw new Error(`${filename} 应为标准 16 kHz 单声道 PCM16 WAV`)
  }
  return wav.subarray(44)
}
