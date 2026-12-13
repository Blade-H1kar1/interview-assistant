import { parentPort, workerData } from 'node:worker_threads'
import { VOICEPRINT_SAMPLE_RATE } from '@shared/domain'
import { enrollAudio, scoreAudio, verifyAudio } from '../core/voiceprint-inference'
import type { WorkerRequest } from './sherpa-voiceprint-matcher'

import { conditionRealAudioSamples } from './voiceprint-conditioning'

interface SherpaOnlineStream {
  acceptWaveform(obj: { samples: Float32Array; sampleRate: number }): void
  inputFinished(): void
}

interface SherpaSpeakerEmbeddingExtractor {
  readonly dim: number
  createStream(): SherpaOnlineStream
  isReady(stream: SherpaOnlineStream): boolean
  compute(stream: SherpaOnlineStream, enableExternalBuffer?: boolean): Float32Array
}

interface SherpaOnnxModule {
  SpeakerEmbeddingExtractor: new (config: {
    model: string
    numThreads?: number
    debug?: number
    provider?: string
  }) => SherpaSpeakerEmbeddingExtractor
}

function pcm16LeToFloat32(pcm: Buffer): Float32Array {
  const sampleCount = Math.floor(pcm.length / 2)
  const samples = new Float32Array(sampleCount)
  for (let i = 0; i < sampleCount; i += 1) {
    samples[i] = pcm.readInt16LE(i * 2) / 32768
  }
  return samples
}

const sherpa = require('sherpa-onnx-node') as SherpaOnnxModule
const extractor = new sherpa.SpeakerEmbeddingExtractor({
  model: workerData.modelPath, numThreads: workerData.numThreads, debug: 0, provider: 'cpu'
})
if (!(extractor.dim > 0)) throw new Error('模型维度无效')

const matcher = {
  extractEmbedding(pcm16kMono: Buffer): Float32Array | null {
    if (pcm16kMono.length < 2) return null


    const samples = conditionRealAudioSamples(pcm16LeToFloat32(pcm16kMono))
    const stream = extractor.createStream()
    stream.acceptWaveform({ samples, sampleRate: VOICEPRINT_SAMPLE_RATE })
    stream.inputFinished()

    if (!extractor.isReady(stream)) {
      return null
    }

    const vector = extractor.compute(stream, false)
    return vector && vector.length > 0 ? new Float32Array(vector) : null
  }
}

function execute(request: WorkerRequest) {
  if (request.kind === 'warmup') return extractor.dim
  const pcm = Buffer.from(request.pcm.buffer, request.pcm.byteOffset, request.pcm.byteLength)
  switch (request.kind) {
    case 'enroll': return enrollAudio(matcher, pcm)
    case 'verify': return verifyAudio(matcher, pcm, request.reference)
    case 'score': return scoreAudio(matcher, pcm, request.reference)
  }
}

parentPort!.on('message', (request: WorkerRequest) => {
  try {
    parentPort!.postMessage({ id: request.id, result: execute(request) })
  } catch (error) {
    parentPort!.postMessage({ id: request.id, error: String(error) })
  }
})
