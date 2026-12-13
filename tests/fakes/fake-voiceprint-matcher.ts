import { enrollAudio, verifyAudio, scoreAudio, type VoiceprintReference } from '../../src/main/core/voiceprint-inference'
import type { VoiceprintDownloadProgress } from '@shared/domain'
import type { VoiceprintMatcherPort, VoiceprintModelStatusInfo } from '../../src/main/core/ports'

/**
 * Deterministic test double for VoiceprintMatcherPort.
 * Derives a 4D unit-like embedding from the mean Int16 sample value of the PCM buffer:
 * - sampleValue ~ +1000..+3000 -> "me" voice vector [1, 0, 0, 0]
 * - sampleValue ~ -3000..-1000 -> "interviewer" voice vector [0, 1, 0, 0]
 * - sampleValue ~ +500 -> blended vector [0.6, 0.8, 0, 0] (cosine ~ 0.6 with "me")
 * Custom extractors can also be injected for edge cases (null return, throw, etc.).
 */
export class FakeVoiceprintMatcher implements VoiceprintMatcherPort {
  public modelStatus: VoiceprintModelStatusInfo = {
    status: 'ready',
    modelPath: '/fake/models/3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx',
    sizeBytes: 28_000_000
  }

  public extractedBuffers: Buffer[] = []
  public customExtractor?: (pcm: Buffer) => Float32Array | null

  getModelStatus(): VoiceprintModelStatusInfo {
    return { ...this.modelStatus }
  }

  async enroll(pcm: Buffer) { return enrollAudio(this, pcm) }
  async verify(pcm: Buffer, ref: VoiceprintReference) { return verifyAudio(this, pcm, ref) }
  async score(pcm: Buffer, ref: VoiceprintReference) { return scoreAudio(this, pcm, ref) }

  extractEmbedding(pcm16kMono: Buffer): Float32Array | null {
    this.extractedBuffers.push(Buffer.from(pcm16kMono))
    if (this.modelStatus.status !== 'ready') {
      return null
    }
    if (this.customExtractor) {
      return this.customExtractor(pcm16kMono)
    }
    if (pcm16kMono.length < 2) {
      return null
    }

    const sampleCount = Math.floor(pcm16kMono.length / 2)
    let sum = 0
    for (let i = 0; i < sampleCount; i += 1) {
      sum += pcm16kMono.readInt16LE(i * 2)
    }
    const mean = sum / sampleCount

    if (mean >= 1000) {
      return new Float32Array([1, 0, 0, 0])
    }
    if (mean <= -1000) {
      return new Float32Array([0, 1, 0, 0])
    }
    if (mean >= 400 && mean < 1000) {
      return new Float32Array([0.6, 0.8, 0, 0])
    }
    return new Float32Array([0.2, 0.98, 0, 0])
  }

  async importModelFile(sourceFilePath: string): Promise<VoiceprintModelStatusInfo> {
    this.modelStatus = {
      status: 'ready',
      modelPath: sourceFilePath,
      sizeBytes: 28_000_000
    }
    return this.getModelStatus()
  }

  async downloadModel(
    onProgress?: (progress: VoiceprintDownloadProgress) => void
  ): Promise<VoiceprintModelStatusInfo> {
    onProgress?.({ status: 'downloading', receivedBytes: 14_000_000, totalBytes: 28_000_000, percent: 50 })
    onProgress?.({ status: 'validating', receivedBytes: 28_000_000, totalBytes: 28_000_000, percent: 100 })
    this.modelStatus = {
      status: 'ready',
      modelPath: '/fake/models/3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx',
      sizeBytes: 28_000_000
    }
    onProgress?.({ status: 'done', receivedBytes: 28_000_000, totalBytes: 28_000_000, percent: 100 })
    return this.getModelStatus()
  }

  deleteModel(): VoiceprintModelStatusInfo {
    this.modelStatus = {
      status: 'missing',
      modelPath: '/fake/models/3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx',
      sizeBytes: null
    }
    return this.getModelStatus()
  }
}
