import { VOICEPRINT_PCM_BYTES_PER_MS } from '@shared/domain'

const FRAME_DURATION_MS = 20
const FRAME_BYTES = FRAME_DURATION_MS * VOICEPRINT_PCM_BYTES_PER_MS
const SILENCE_RMS_CUTOFF = 0.006
const ADAPTIVE_PEAK_MIN_RMS = 0.02
const ADAPTIVE_P15_PEAK_RATIO = 0.4
const ADAPTIVE_NOISE_FLOOR_MULTIPLIER = 2.0
const ADAPTIVE_PEAK_GATE_RATIO = 0.25
const HANGOVER_FRAMES = 1
const MIN_FALLBACK_ACTIVE_MS = 200
const MAX_SPEECH_ZCR = 0.45

export interface ActiveSpeechExtractionResult {
  pcm: Buffer
  activeMs: number
  totalMs: number
}

interface FrameAnalysis {
  frameCount: number
  totalMs: number
  activeFlags: Uint8Array
  activeFrameCount: number
  activeMs: number
}

function computeFrameRms(pcm: Buffer, byteOffset: number, byteLength: number): number {
  const sampleCount = Math.floor(byteLength / 2)
  if (sampleCount <= 0) return 0

  let sumSq = 0
  for (let i = 0; i < sampleCount; i += 1) {
    const sample = pcm.readInt16LE(byteOffset + i * 2)
    sumSq += sample * sample
  }

  return Math.sqrt(sumSq / sampleCount) / 32768
}

function computeFrameZcr(pcm: Buffer, byteOffset: number, byteLength: number): number {
  const sampleCount = Math.floor(byteLength / 2)
  if (sampleCount <= 1) return 0

  let crossings = 0
  let prev = pcm.readInt16LE(byteOffset)
  for (let i = 1; i < sampleCount; i += 1) {
    const curr = pcm.readInt16LE(byteOffset + i * 2)
    if ((prev >= 0 && curr < 0) || (prev < 0 && curr >= 0)) {
      crossings += 1
    }
    prev = curr
  }

  return crossings / (sampleCount - 1)
}

function analyzeFrames(pcm16kMono: Buffer): FrameAnalysis {
  const totalMs = Math.floor(pcm16kMono.length / VOICEPRINT_PCM_BYTES_PER_MS)
  const frameCount = Math.floor(pcm16kMono.length / FRAME_BYTES)
  if (frameCount <= 0) {
    return {
      frameCount: 0,
      totalMs,
      activeFlags: new Uint8Array(0),
      activeFrameCount: 0,
      activeMs: 0
    }
  }

  const rmsValues = new Float64Array(frameCount)
  const zcrValues = new Float64Array(frameCount)
  let peakRms = 0
  for (let i = 0; i < frameCount; i += 1) {
    const byteOffset = i * FRAME_BYTES
    const rms = computeFrameRms(pcm16kMono, byteOffset, FRAME_BYTES)
    const zcr = computeFrameZcr(pcm16kMono, byteOffset, FRAME_BYTES)
    rmsValues[i] = rms
    zcrValues[i] = zcr
    if (zcr <= MAX_SPEECH_ZCR && rms > peakRms) {
      peakRms = rms
    }
  }

  let threshold = SILENCE_RMS_CUTOFF
  if (peakRms > ADAPTIVE_PEAK_MIN_RMS) {
    const sorted = Float64Array.from(rmsValues).sort()
    const p15Index = Math.min(frameCount - 1, Math.floor((frameCount - 1) * 0.15))
    const p15 = sorted[p15Index]
    if (p15 < peakRms * ADAPTIVE_P15_PEAK_RATIO) {
      const adaptiveGate = Math.min(
        p15 * ADAPTIVE_NOISE_FLOOR_MULTIPLIER,
        peakRms * ADAPTIVE_PEAK_GATE_RATIO
      )
      threshold = Math.max(threshold, adaptiveGate)
    }
  }

  const rawActive = new Uint8Array(frameCount)
  for (let i = 0; i < frameCount; i += 1) {
    if (rmsValues[i] >= threshold && zcrValues[i] <= MAX_SPEECH_ZCR) {
      rawActive[i] = 1
    }
  }

  const activeFlags = new Uint8Array(frameCount)
  let activeFrameCount = 0
  for (let i = 0; i < frameCount; i += 1) {
    let isActive = rawActive[i] === 1
    if (!isActive) {
      const start = Math.max(0, i - HANGOVER_FRAMES)
      const end = Math.min(frameCount - 1, i + HANGOVER_FRAMES)
      for (let j = start; j <= end; j += 1) {
        if (rawActive[j] === 1) {
          isActive = true
          break
        }
      }
    }
    if (isActive) {
      activeFlags[i] = 1
      activeFrameCount += 1
    }
  }

  return {
    frameCount,
    totalMs,
    activeFlags,
    activeFrameCount,
    activeMs: activeFrameCount * FRAME_DURATION_MS
  }
}

export function extractActiveSpeechPcm(pcm16kMono: Buffer): ActiveSpeechExtractionResult {
  const analysis = analyzeFrames(pcm16kMono)
  if (analysis.frameCount === 0 || analysis.activeMs < MIN_FALLBACK_ACTIVE_MS) {
    return {
      pcm: pcm16kMono,
      activeMs: analysis.totalMs,
      totalMs: analysis.totalMs
    }
  }

  if (analysis.activeFrameCount === analysis.frameCount) {
    return {
      pcm: pcm16kMono,
      activeMs: analysis.activeMs,
      totalMs: analysis.totalMs
    }
  }

  const output = Buffer.allocUnsafe(analysis.activeFrameCount * FRAME_BYTES)
  let writeOffset = 0
  for (let i = 0; i < analysis.frameCount; i += 1) {
    if (analysis.activeFlags[i] === 1) {
      const srcOffset = i * FRAME_BYTES
      pcm16kMono.copy(output, writeOffset, srcOffset, srcOffset + FRAME_BYTES)
      writeOffset += FRAME_BYTES
    }
  }

  return {
    pcm: output,
    activeMs: analysis.activeMs,
    totalMs: analysis.totalMs
  }
}

export function hasActiveSpeech(pcm16kMono: Buffer, minActiveMs = MIN_FALLBACK_ACTIVE_MS): boolean {
  const analysis = analyzeFrames(pcm16kMono)
  return analysis.activeMs >= minActiveMs
}

const VALLEY_WINDOW_FRAMES = 3
const VALLEY_MIN_PEAK_RMS = 0.015
const VALLEY_MAX_DIP_RATIO = 0.45

export function findEnergyValleyOffsetMs(
  pcm16kMono: Buffer,
  searchStartMs: number,
  searchEndMs: number
): number | null {
  const totalFrames = Math.floor(pcm16kMono.length / FRAME_BYTES)
  if (totalFrames < VALLEY_WINDOW_FRAMES) return null

  const startFrame = Math.max(0, Math.floor(searchStartMs / FRAME_DURATION_MS))
  const endFrame = Math.min(totalFrames, Math.ceil(searchEndMs / FRAME_DURATION_MS))
  const spanFrames = endFrame - startFrame
  if (spanFrames < VALLEY_WINDOW_FRAMES) return null

  const rmsValues = new Float64Array(spanFrames)
  let peakRms = 0
  for (let i = 0; i < spanFrames; i += 1) {
    const rms = computeFrameRms(pcm16kMono, (startFrame + i) * FRAME_BYTES, FRAME_BYTES)
    rmsValues[i] = rms
    if (rms > peakRms) {
      peakRms = rms
    }
  }

  if (peakRms <= VALLEY_MIN_PEAK_RMS) return null

  let minAvgRms = Number.POSITIVE_INFINITY
  let bestWindowStart = -1
  for (let i = 0; i <= spanFrames - VALLEY_WINDOW_FRAMES; i += 1) {
    let sum = 0
    for (let j = 0; j < VALLEY_WINDOW_FRAMES; j += 1) {
      sum += rmsValues[i + j]
    }
    const avg = sum / VALLEY_WINDOW_FRAMES
    if (avg < minAvgRms) {
      minAvgRms = avg
      bestWindowStart = i
    }
  }

  if (bestWindowStart < 0 || minAvgRms >= peakRms * VALLEY_MAX_DIP_RATIO) {
    return null
  }

  const centerFrame = startFrame + bestWindowStart + VALLEY_WINDOW_FRAMES / 2
  return Math.round(centerFrame * FRAME_DURATION_MS)
}
