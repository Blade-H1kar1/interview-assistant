function applyPerceptualCurve(rms: number): number {
  if (!Number.isFinite(rms) || rms <= 0) {
    return 0
  }
  return Math.min(1, Math.sqrt(rms))
}

/**
 * Computes a normalized [0, 1] perceptual audio level from Float32 PCM samples in [-1, 1].
 * Silence returns 0, full-scale clipping returns 1, and typical speech sits around 0.2–0.7.
 */
export function computeFloat32RmsLevel(samples: Float32Array): number {
  const length = samples.length
  if (length === 0) {
    return 0
  }

  let sumSquares = 0
  for (let i = 0; i < length; i += 1) {
    const raw = samples[i]
    if (!Number.isFinite(raw)) {
      continue
    }
    const clamped = Math.max(-1, Math.min(1, raw))
    sumSquares += clamped * clamped
  }

  const rms = Math.sqrt(sumSquares / length)
  return applyPerceptualCurve(rms)
}

/**
 * Computes a normalized [0, 1] perceptual audio level from 16-bit signed little-endian PCM bytes.
 * Silence returns 0, full-scale clipping returns 1, and typical speech sits around 0.2–0.7.
 */
export function computePcm16RmsLevel(pcmBytes: Uint8Array): number {
  const sampleCount = Math.floor(pcmBytes.byteLength / 2)
  if (sampleCount === 0) {
    return 0
  }

  const view = new DataView(pcmBytes.buffer, pcmBytes.byteOffset, sampleCount * 2)
  let sumSquares = 0
  for (let i = 0; i < sampleCount; i += 1) {
    const int16 = view.getInt16(i * 2, true)
    const normalized = int16 < 0 ? int16 / 0x8000 : int16 / 0x7fff
    sumSquares += normalized * normalized
  }

  const rms = Math.sqrt(sumSquares / sampleCount)
  return applyPerceptualCurve(rms)
}
