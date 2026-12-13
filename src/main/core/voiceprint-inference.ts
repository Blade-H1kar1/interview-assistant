import { VOICEPRINT_PCM_BYTES_PER_MS } from '@shared/domain'
import { extractActiveSpeechPcm } from './pcm-vad'

interface Extractor {
  extractEmbedding(pcm: Buffer): Float32Array | null
}

export interface VoiceprintReference {
  embedding: Float32Array
  threshold: number
}

const WINDOW_DURATION_MS = 1500
const WINDOW_HOP_MS = 750
const ENROLL_MULTI_WINDOW_MIN_MS = 2250
const ENROLL_TRAILING_MIN_MS = 1000
const ENROLL_FULL_CLIP_MAX_MS = 20_000
const ENROLL_FULL_CLIP_BLEND_WEIGHT = 0.2

export const VOICEPRINT_HIGH_CONFIDENCE_MIN_SPEECH_MS = 1000
export const VOICEPRINT_HIGH_ME_MARGIN = 0.1
export const VOICEPRINT_HIGH_INTERVIEWER_MARGIN = 0.12

export type VoiceprintDecision = 'me' | 'interviewer' | 'uncertain'

export interface VoiceprintScoreResult {
  similarity: number | null
  threshold: number | null
  activeSpeechMs: number
  decision: VoiceprintDecision
}

export function pcmDurationMs(byteLength: number): number {
  if (byteLength <= 0) return 0
  return Math.floor(byteLength / VOICEPRINT_PCM_BYTES_PER_MS)
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  if (a.length === 0 || a.length !== b.length) return 0
  let dot = 0
  let normA = 0
  let normB = 0
  for (let i = 0; i < a.length; i += 1) {
    const va = a[i]
    const vb = b[i]
    dot += va * vb
    normA += va * va
    normB += vb * vb
  }
  if (normA <= 0 || normB <= 0) return 0
  return dot / (Math.sqrt(normA) * Math.sqrt(normB))
}

function l2Normalize(vec: Float32Array): Float32Array {
  let normSq = 0
  for (let i = 0; i < vec.length; i += 1) {
    normSq += vec[i] * vec[i]
  }
  if (normSq <= 0) {
    return new Float32Array(vec)
  }
  const invNorm = 1 / Math.sqrt(normSq)
  const out = new Float32Array(vec.length)
  for (let i = 0; i < vec.length; i += 1) {
    out[i] = vec[i] * invNorm
  }
  return out
}

function blendNormalized(a: Float32Array, b: Float32Array, weightB: number): Float32Array {
  const weightA = 1 - weightB
  const blended = new Float32Array(a.length)
  for (let i = 0; i < a.length; i += 1) {
    blended[i] = weightA * a[i] + weightB * b[i]
  }
  return l2Normalize(blended)
}

function averageNormalized(vectors: Float32Array[]): Float32Array {
  const dim = vectors[0].length
  const mean = new Float32Array(dim)
  for (const vec of vectors) {
    for (let i = 0; i < dim; i += 1) {
      mean[i] += vec[i]
    }
  }
  const invCount = 1 / vectors.length
  for (let i = 0; i < dim; i += 1) {
    mean[i] *= invCount
  }
  return l2Normalize(mean)
}

function sliceOverlappingWindows(
  pcm: Buffer,
  windowMs: number,
  hopMs: number,
  minTrailingMs: number
): Buffer[] {
  const windowBytes = windowMs * VOICEPRINT_PCM_BYTES_PER_MS
  const hopBytes = hopMs * VOICEPRINT_PCM_BYTES_PER_MS
  const minTrailingBytes = minTrailingMs * VOICEPRINT_PCM_BYTES_PER_MS
  const windows: Buffer[] = []
  let offset = 0
  for (; offset + windowBytes <= pcm.length; offset += hopBytes) {
    windows.push(pcm.subarray(offset, offset + windowBytes))
  }
  if (pcm.length - offset >= minTrailingBytes) {
    windows.push(pcm.subarray(offset))
  }
  return windows
}

export function enrollmentEmbedding(
  matcher: Extractor,
  activePcm: Buffer
): Float32Array | null {
  const activeMs = pcmDurationMs(activePcm.length)
  if (activeMs >= ENROLL_MULTI_WINDOW_MIN_MS) {
    const windows = sliceOverlappingWindows(
      activePcm,
      WINDOW_DURATION_MS,
      WINDOW_HOP_MS,
      ENROLL_TRAILING_MIN_MS
    )
    const embeddings: Float32Array[] = []
    let expectedDim = 0
    for (const windowPcm of windows) {
      const emb = matcher.extractEmbedding(windowPcm)
      if (!emb || emb.length === 0) continue
      if (expectedDim === 0) {
        expectedDim = emb.length
      } else if (emb.length !== expectedDim) {
        continue
      }
      embeddings.push(l2Normalize(emb))
    }

    if (embeddings.length >= 3) {
      const initialMean = averageNormalized(embeddings)
      let kept = embeddings
      if (embeddings.length >= 5) {
        const dropCount = Math.floor(embeddings.length * 0.2)
        const scored = embeddings.map((vec) => ({
          vec,
          sim: cosineSimilarity(vec, initialMean)
        }))
        scored.sort((a, b) => b.sim - a.sim)
        kept = scored.slice(0, embeddings.length - dropCount).map((entry) => entry.vec)
      }

      const windowCentroid = averageNormalized(kept)
      if (activeMs <= ENROLL_FULL_CLIP_MAX_MS) {
        const fullEmb = matcher.extractEmbedding(activePcm)
        if (fullEmb && fullEmb.length === windowCentroid.length) {
          return blendNormalized(
            windowCentroid,
            l2Normalize(fullEmb),
            ENROLL_FULL_CLIP_BLEND_WEIGHT
          )
        }
      }
      return windowCentroid
    }
  }

  const single = matcher.extractEmbedding(activePcm)
  return single && single.length > 0 ? l2Normalize(single) : null
}

export function enrollAudio(matcher: Extractor, pcm: Buffer) {
  return enrollmentEmbedding(matcher, extractActiveSpeechPcm(pcm).pcm)
}

export function verifyAudio(matcher: Extractor, pcm: Buffer, profile: VoiceprintReference) {
  const activeSpeech = extractActiveSpeechPcm(pcm)
  const durationMs = pcmDurationMs(pcm.length)
  const embedding = matcher.extractEmbedding(activeSpeech.pcm)
  if (!embedding || embedding.length === 0) {
    return {
      similarity: 0,
      matched: false,
      threshold: profile.threshold,
      durationMs
    }
  }

  const rawSimilarity = cosineSimilarity(embedding, profile.embedding)
  const similarity = Math.max(-1, Math.min(1, Number(rawSimilarity.toFixed(4))))
  return {
    similarity,
    matched: similarity >= profile.threshold,
    threshold: profile.threshold,
    durationMs
  }
}

export function scoreAudio(matcher: Extractor, pcmSlice: Buffer, profile: VoiceprintReference): VoiceprintScoreResult {
  const activeSpeech = extractActiveSpeechPcm(pcmSlice)
  const activeSpeechMs = activeSpeech.activeMs
  if (activeSpeechMs < 200) {
    return {
      similarity: null,
      threshold: profile.threshold,
      activeSpeechMs,
      decision: 'uncertain'
    }
  }

  try {
    const embedding = matcher.extractEmbedding(activeSpeech.pcm)
    if (!embedding || embedding.length !== profile.embedding.length) {
      return {
        similarity: null,
        threshold: profile.threshold,
        activeSpeechMs,
        decision: 'uncertain'
      }
    }

    const rawSim = cosineSimilarity(l2Normalize(embedding), l2Normalize(profile.embedding))
    const similarity = Math.max(-1, Math.min(1, Number(rawSim.toFixed(4))))

    if (activeSpeechMs >= VOICEPRINT_HIGH_CONFIDENCE_MIN_SPEECH_MS) {
      if (similarity >= profile.threshold + VOICEPRINT_HIGH_ME_MARGIN) {
        return {
          similarity,
          threshold: profile.threshold,
          activeSpeechMs,
          decision: 'me'
        }
      }
      if (similarity <= profile.threshold - VOICEPRINT_HIGH_INTERVIEWER_MARGIN) {
        return {
          similarity,
          threshold: profile.threshold,
          activeSpeechMs,
          decision: 'interviewer'
        }
      }
    }

    return {
      similarity,
      threshold: profile.threshold,
      activeSpeechMs,
      decision: 'uncertain'
    }
  } catch {
    return {
      similarity: null,
      threshold: profile.threshold,
      activeSpeechMs,
      decision: 'uncertain'
    }
  }
}
